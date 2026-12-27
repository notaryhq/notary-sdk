import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import {
  FRAME,
  HOST,
  NotaryCard,
  palettes,
  receiveInit,
  receiveReply,
  safeAppearance,
  VERSION,
} from "../src/host.js";

const peer = {} as Window;
const init = {
  version: VERSION,
  type: "init",
  confirmationId: "sample_1",
  appearance: { theme: "paper" },
};
const resize = { version: VERSION, type: "resize", height: 390 };
const action = { version: VERSION, type: "action", name: "fix" };
function message(origin: string, data: unknown): MessageEvent {
  return { origin, source: peer, data } as MessageEvent;
}
test("accepts only exact envelopes from the designated origin and window", () => {
  for (const [read, origin, data] of [
    [receiveInit, HOST, init],
    [receiveReply, FRAME, resize],
    [receiveReply, FRAME, action],
  ] as const) {
    const event = message(origin, data);
    expect(read(event, peer)).toMatchObject(data);
    expect(read(event, {} as Window)).toBeUndefined();
    for (const bad of ["null", origin + ".example.org", origin.replace("127.0.0.1", "localhost")])
      expect(read(message(bad, data), peer)).toBeUndefined();
    for (const invalid of [
      null,
      [],
      {},
      { ...data, version: "v2" },
      { ...data, type: "other" },
      { ...data, extra: 1 },
    ])
      expect(read(message(origin, invalid), peer)).toBeUndefined();
  }
  for (const invalid of [
    { ...action, name: "other" },
    { ...action, name: ["fix"] },
    ...[0, 4097, NaN, 1.2, "66"].map((height) => ({ ...resize, height })),
  ])
    expect(receiveReply(message(FRAME, invalid), peer)).toBeUndefined();
});
test("discards unsafe tokens but rejects invalid ids at both boundaries", () => {
  for (const appearance of [
    null,
    [],
    { css: "display:none" },
    { theme: "constructor" },
    { theme: "light", fontFamily: "url(x)" },
    { radius: 17 },
    { radius: -1 },
    { radius: NaN },
    { radius: 1.5 },
    { surface: "#000000" },
    { border: "#ffffff" },
    Object.create({ theme: "paper" }),
  ]) {
    expect(safeAppearance(appearance)).toMatchObject({
      theme: "light",
      radius: 12,
      fontFamily: "system-ui",
      ...{ surface: "#ffffff", border: "#757e89" },
    });
    expect(receiveInit(message(HOST, { ...init, appearance }), peer)?.appearance).toEqual(
      appearance === null ||
        Array.isArray(appearance) ||
        Object.getPrototypeOf(appearance) !== Object.prototype
        ? undefined
        : safeAppearance({}),
    );
    expect(() =>
      renderToStaticMarkup(<NotaryCard id="test" appearance={appearance} />),
    ).not.toThrow();
  }
  for (const id of ["", "abc?token", "a".repeat(101)]) {
    expect(() => renderToStaticMarkup(<NotaryCard id={id} />)).toThrow();
    expect(receiveInit(message(HOST, { ...init, confirmationId: id }), peer)).toBeUndefined();
  }
});
test("renders an isolated frame without leaking props into its URL or DOM", () => {
  for (const [theme, colors] of Object.entries(palettes))
    expect(safeAppearance({ theme, ...colors, fontFamily: "Georgia", radius: 16 })).toMatchObject({
      theme,
      surface: colors.surface,
      border: colors.border,
      fontFamily: "Georgia",
      radius: 16,
    });
  const html = renderToStaticMarkup(
    <NotaryCard id="sample_1" {...{ children: "injected", style: { display: "none" } }} />,
  );
  expect(html).toContain(FRAME + "/frame.html");
  expect(html).toContain('sandbox="allow-scripts allow-same-origin"');
  expect(html).not.toMatch(/sample_1|injected|display:none/);
});
test("keeps independent safe fields, including contrast-tested color variations", () => {
  for (const [theme, surface, border] of [
    ["paper", "#faf5ef", "#593615"],
    ["light", "#f0f5fa", "#163452"],
    ["dark", "#141519", "#bbcadd"],
  ]) {
    const appearance = {
      theme,
      surface,
      border,
      radius: 6,
      fontFamily: "url(unsafe)",
      css: "display:none",
    };
    const safe = { theme, surface, border, radius: 6, fontFamily: "system-ui" };
    expect(safeAppearance(appearance)).toEqual(safe);
    expect(receiveInit(message(HOST, { ...init, appearance }), peer)?.appearance).toEqual(safe);
    expect(safeAppearance({ ...appearance, border: surface }).border).not.toBe(surface);
  }
});
