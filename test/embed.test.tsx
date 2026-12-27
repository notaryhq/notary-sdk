// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:4173"}
import { act, type ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FRAME, HOST, NotaryCard, VERSION, safeAppearance } from "../src/host.js";

const first = "https://frame.example";
const second = "https://other.example:8443";
const action = { version: VERSION, type: "action", name: "approve" };
const resize = { version: VERSION, type: "resize", height: 325 };
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(node: ReactNode) {
  act(() => root.render(node));
  return container.querySelector("iframe")!;
}
function send(source: Window, origin: string, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { source, origin, data }));
  });
}

test("hydrates on loopback with fixed permissions and no prop passthrough", () => {
  expect(window.origin).toBe(HOST);
  const injected = {
    hostOrigin: "https://unexpected.example",
    allow: "publickey-credentials-get *",
    sandbox: "allow-popups",
    src: "https://unexpected.example",
    srcDoc: "injected",
    children: "injected",
    style: { display: "none" },
    onLoad: vi.fn(),
    onClick: vi.fn(),
  };
  const appearance = { radius: 0, css: "injected", title: "injected", border: "#ffffff" };
  const card = <NotaryCard id="sample_1" appearance={appearance} {...injected} />;
  act(() => root.unmount());
  container.innerHTML = renderToString(card);
  expect(container.querySelector("iframe")).toBeNull();
  act(() => {
    root = hydrateRoot(container, card);
  });
  const frame = container.querySelector("iframe")!;
  expect(frame.src).toBe(FRAME + "/frame.html");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
  expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(frame.hasAttribute("allow")).toBe(false);
  expect(frame.style.display).toBe("block");
  expect(frame.outerHTML).not.toMatch(/sample_1|unexpected|injected|srcdoc|publickey/i);
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  frame.dispatchEvent(new Event("load"));
  frame.click();
  expect(injected.onLoad).not.toHaveBeenCalled();
  expect(injected.onClick).not.toHaveBeenCalled();
  expect(post.mock.calls).toEqual([
    [
      {
        version: VERSION,
        type: "init",
        confirmationId: "sample_1",
        appearance: safeAppearance({ radius: 0 }),
      },
      FRAME,
    ],
  ]);
});

test.each([
  ["null", first],
  ["http://shop.example", first],
  [HOST, HOST],
  [first, first],
  [first, undefined],
  [first, FRAME],
  [first, "https://localhost:4444"],
  [first, "https://127.0.0.2"],
  [first, "https://[::1]"],
  [first, "https://[::ffff:7f00:1]"],
])("refuses host %s with frame %s before creating an iframe", (host, frameOrigin) => {
  vi.stubGlobal("origin", host);
  const create = vi.spyOn(document, "createElement");
  expect(() =>
    render(<NotaryCard id="a" frameOrigin={frameOrigin} {...{ hostOrigin: HOST }} />),
  ).toThrow(/origin pair/);
  expect(create.mock.calls.some(([tag]) => tag === "iframe")).toBe(false);
});

test("routes replies independently by exact origin and window, including sibling frames", () => {
  vi.stubGlobal("origin", "https://shop.example");
  const events = vi.fn();
  container.addEventListener("notary-action", events);
  render(
    <>
      <NotaryCard id="a" frameOrigin={first} />
      <NotaryCard id="b" frameOrigin={second} />
      <NotaryCard id="c" frameOrigin={first} />
    </>,
  );
  const [a, b, c] = container.querySelectorAll("iframe");
  expect(a.src).toBe(first + "/frame.html");
  expect(b.src).toBe(second + "/frame.html");
  send(a.contentWindow!, second, action);
  send(b.contentWindow!, first, action);
  send(window, first, action);
  send(b.contentWindow!, second, { ...action, extra: true });
  send(b.contentWindow!, second, { ...action, name: "unknown" });
  send(c.contentWindow!, first, { ...resize, version: "v2" });
  expect(events).not.toHaveBeenCalled();
  send(a.contentWindow!, first, resize);
  expect([a, b, c].map((frame) => frame.style.height)).toEqual(["325px", "160px", "160px"]);
  send(b.contentWindow!, second, action);
  expect(events).toHaveBeenCalledTimes(1);
  const event = events.mock.calls[0][0];
  expect(event.target).toBe(b);
  expect(event.detail).toBe("approve");
});

test("reuses a window only for appearance changes and ignores retired windows", () => {
  const events = vi.fn();
  container.addEventListener("notary-action", events);
  const a = render(<NotaryCard id="a" frameOrigin={first} />);
  const original = a.contentWindow!;
  const post = vi.spyOn(original, "postMessage").mockImplementation(() => {});
  render(<NotaryCard id="a" frameOrigin={first} appearance={{ radius: 5 }} />);
  expect(post).not.toHaveBeenCalled();
  a.dispatchEvent(new Event("load"));
  expect(post).toHaveBeenCalledWith(
    {
      version: VERSION,
      type: "init",
      confirmationId: "a",
      appearance: safeAppearance({ radius: 5 }),
    },
    first,
  );
  post.mockClear();
  send(original, first, resize);
  const appearance = { theme: "dark" as const, css: "injected", radius: 99 };
  expect(render(<NotaryCard id="a" frameOrigin={first} appearance={appearance} />)).toBe(a);
  expect(post.mock.calls).toEqual([
    [
      {
        version: VERSION,
        type: "init",
        confirmationId: "a",
        appearance: safeAppearance({ theme: "dark" }),
      },
      first,
    ],
  ]);
  expect(a.style.height).toBe("325px");
  const b = render(<NotaryCard id="b" frameOrigin={first} />);
  const previous = b.contentWindow!;
  expect(previous).not.toBe(original);
  send(original, first, action);
  send(original, first, resize);
  expect(b.style.height).toBe("160px");
  send(previous, first, resize);
  expect(b.style.height).toBe("325px");
  const c = render(<NotaryCard id="b" frameOrigin={second} />);
  expect(c.contentWindow).not.toBe(previous);
  expect(c.src).toBe(second + "/frame.html");
  const currentPost = vi.spyOn(c.contentWindow!, "postMessage").mockImplementation(() => {});
  c.dispatchEvent(new Event("load"));
  expect(currentPost).toHaveBeenCalledWith(
    { version: VERSION, type: "init", confirmationId: "b", appearance: safeAppearance({}) },
    second,
  );
  expect(post).toHaveBeenCalledTimes(1);
  send(previous, first, action);
  send(previous, second, action);
  send(c.contentWindow!, first, action);
  expect(events).not.toHaveBeenCalled();
  expect(c.style.height).toBe("160px");
  send(c.contentWindow!, second, action);
  expect(events).toHaveBeenCalledTimes(1);
  const remove = vi.spyOn(window, "removeEventListener");
  render(null);
  expect(remove).toHaveBeenCalledWith("message", expect.any(Function));
});
