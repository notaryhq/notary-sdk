import { useLayoutEffect, useRef, useState } from "react";

export const HOST = "http://127.0.0.1:4173";
export const FRAME = "http://127.0.0.1:4174";
export const VERSION = "notary.elements.v1";
export const palettes = {
  light: {
    surface: "#ffffff",
    border: "#757e89",
    ink: "#182433",
    muted: "#536173",
    failure: "#b22234",
  },
  paper: {
    surface: "#fffdf7",
    border: "#847969",
    ink: "#28241f",
    muted: "#675e53",
    failure: "#aa2430",
  },
  dark: {
    surface: "#1c1e22",
    border: "#818895",
    ink: "#f4f5fa",
    muted: "#aeb6c1",
    failure: "#ff8a91",
  },
} as const;
const fonts = ["system-ui", "Arial", "Georgia"] as const;
export type Appearance = {
  theme?: keyof typeof palettes;
  fontFamily?: (typeof fonts)[number];
  radius?: number;
  surface?: string;
  border?: string;
};
export type NotaryCardProps = { id: string; appearance?: Appearance };
const names = [
  "approve",
  "approve_anyway",
  "edit",
  "cancel",
  "fix",
  "retry",
  "new_limits",
  "passkey",
  "export",
] as const;
export type Action = (typeof names)[number];
type Init = {
  version: typeof VERSION;
  type: "init";
  confirmationId: string;
  appearance: Appearance;
};
type Reply = { version: typeof VERSION } & (
  | { type: "resize"; height: number }
  | { type: "action"; name: Action }
);

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}
function exact(value: Record<string, unknown>, keys: string[]) {
  return (
    Reflect.ownKeys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}
function validId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}

function luminance(color: string) {
  const channel = (offset: number) => {
    const v = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
export function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function hex(token: unknown): token is string {
  return typeof token === "string" && /^#[a-fA-F0-9]{6}$/.test(token);
}
export function safeAppearance(input: unknown): Required<Appearance> {
  // Read only own data properties. Never forward unknown keys, accessors or CSS.
  function token(key: keyof Appearance): unknown {
    try {
      return input && typeof input === "object"
        ? Object.getOwnPropertyDescriptor(input, key)?.value
        : undefined;
    } catch {
      return undefined;
    }
  }
  const t = token("theme");
  const theme = t === "paper" || t === "dark" ? t : "light";
  const p = palettes[theme];
  const s = token("surface"),
    b = token("border"),
    r = token("radius"),
    f = token("fontFamily");
  const surface =
    hex(s) &&
    [p.ink, p.muted, p.failure].every((c) => contrast(c, s) >= 4.5) &&
    contrast(s, p.border) >= 3
      ? s
      : p.surface;
  return {
    theme,
    surface,
    border: hex(b) && contrast(b, surface) >= 3 ? b : p.border,
    fontFamily: fonts.find((font) => font === f) ?? "system-ui",
    radius: typeof r === "number" && Number.isInteger(r) && r >= 0 && r <= 16 ? r : 12,
  };
}
export function receiveInit(event: MessageEvent, parent: Window): Init | undefined {
  if (event.origin !== HOST || event.source !== parent) return;
  const d: unknown = event.data;
  if (
    record(d) &&
    exact(d, ["version", "type", "confirmationId", "appearance"]) &&
    d.version === VERSION &&
    d.type === "init" &&
    validId(d.confirmationId) &&
    record(d.appearance)
  )
    return {
      version: VERSION,
      type: "init",
      confirmationId: d.confirmationId,
      appearance: safeAppearance(d.appearance),
    };
}
export function receiveReply(event: MessageEvent, frame: Window | null): Reply | undefined {
  if (!frame || event.origin !== FRAME || event.source !== frame) return;
  const d: unknown = event.data;
  if (!record(d) || d.version !== VERSION) return;
  if (
    d.type === "resize" &&
    exact(d, ["version", "type", "height"]) &&
    typeof d.height === "number" &&
    Number.isInteger(d.height) &&
    d.height >= 44 &&
    d.height <= 4096
  )
    return d as Reply;
  if (
    d.type === "action" &&
    exact(d, ["version", "type", "name"]) &&
    names.some((name) => name === d.name)
  )
    return d as Reply;
}

export function NotaryCard({ id, appearance = {} }: NotaryCardProps) {
  if (!validId(id)) throw new TypeError("Invalid NotaryCard options");
  return <Embed key={id} id={id} appearance={safeAppearance(appearance)} />;
}
function Embed({ id, appearance }: Required<NotaryCardProps>) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);
  const init = () => {
    if (window.location.origin !== HOST) return;
    frame.current?.contentWindow?.postMessage(
      { version: VERSION, type: "init", confirmationId: id, appearance } satisfies Init,
      FRAME,
    );
  };
  useLayoutEffect(() => {
    const listener = (event: MessageEvent) => {
      if (window.location.origin !== HOST) return;
      const reply = receiveReply(event, frame.current?.contentWindow ?? null);
      if (reply?.type === "resize") setHeight(reply.height);
      if (reply?.type === "action")
        frame.current?.dispatchEvent(
          new CustomEvent("notary-action", { bubbles: true, detail: reply.name }),
        );
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);
  useLayoutEffect(init, [id, appearance]);
  return (
    <iframe
      ref={frame}
      onLoad={init}
      title="Notary"
      sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer"
      src={FRAME + "/frame.html"}
      style={{ display: "block", width: "100%", maxWidth: 520, border: 0, height }}
    />
  );
}
