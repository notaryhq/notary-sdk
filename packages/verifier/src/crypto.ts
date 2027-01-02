// SPDX-License-Identifier: Apache-2.0

import { canonicalJson, record } from "./json.js";

export type PublicKey = {
  kid: string;
  kty: "OKP" | "EC";
  crv: "Ed25519" | "P-256";
  x: string;
  y?: string;
  alg?: string;
  use?: string;
  key_ops?: string[];
  ext?: boolean;
  role?: "notary" | "agent";
  status?: "active" | "retired" | "rotated" | "revoked";
  customer_id?: string;
  agent_id?: string;
  scheme?: string;
  revoked_at?: string;
  rotated_from?: string;
  valid_from?: string;
  valid_until?: string;
};

export type KeyHistory = { keys: readonly PublicKey[] };
export type KeyIndex = ReadonlyMap<string, PublicKey>;

type Algorithm = "EdDSA" | "ES256";
const parameters = {
  EdDSA: { name: "Ed25519" },
  ES256: { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" },
} as const;

export const utf8 = (text: string) => new TextEncoder().encode(text);

export function isHash(value: unknown): value is string {
  return typeof value === "string" && value.length === 71 && /^sha256:[a-f0-9]{64}$/.test(value);
}

export function digestBytes(hash: string): Uint8Array<ArrayBuffer> {
  if (!isHash(hash)) throw new TypeError("Invalid SHA-256 digest");
  const hex = hash.slice(7);
  return Uint8Array.from({ length: 32 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

export async function sha256(...parts: Uint8Array[]): Promise<string> {
  const data = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let position = 0;
  for (const part of parts) {
    data.set(part, position);
    position += part.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function encodeBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (encodeBase64Url(bytes) !== text) throw new TypeError("Invalid base64url");
  return bytes;
}

export function indexKeys(value: unknown): KeyIndex | undefined {
  try {
    const keys = structuredClone(record(value)?.keys);
    if (!Array.isArray(keys)) return undefined;
    const index = new Map<string, PublicKey>();
    const identities = new Set<string>();
    for (const entry of keys) {
      const key = record(entry);
      if (typeof key?.kid !== "string" || key.kid.length === 0 || key.d !== undefined || index.has(key.kid)) {
        return undefined;
      }
      const identity = canonicalJson([key.crv, key.x, key.y ?? null]);
      if (identities.has(identity)) return undefined;
      identities.add(identity);
      index.set(key.kid, key as PublicKey);
    }
    return index;
  } catch {
    return undefined;
  }
}

export function signedInstant(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    return undefined;
  }
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : undefined;
}

function keyApplies(key: PublicKey, alg: Algorithm, instant: number): boolean {
  const expectedType = alg === "EdDSA" ? ["OKP", "Ed25519"] : ["EC", "P-256"];
  return key.revoked_at === undefined && (key.role ?? "notary") === "notary" &&
    ["active", "retired", "rotated"].includes(key.status ?? "active") &&
    (key.alg === undefined || key.alg === alg) && (key.use === undefined || key.use === "sig") &&
    key.kty === expectedType[0] && key.crv === expectedType[1] &&
    (key.valid_from === undefined || Date.parse(key.valid_from) <= instant) &&
    (key.valid_until === undefined || instant < Date.parse(key.valid_until));
}

export async function verifySignature(
  hash: string,
  compact: string,
  keys: KeyIndex | undefined,
  instant: number,
  evidence: boolean,
): Promise<boolean> {
  if (!keys || !isHash(hash)) return false;
  try {
    const segments = compact.split(".");
    if (segments.length !== 3) return false;
    const [header, payload, signature] = segments;
    if (payload !== encodeBase64Url(digestBytes(hash)) || signature.length !== 86) return false;
    const headerJson = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(decodeBase64Url(header));
    const { alg, kid } = record(JSON.parse(headerJson)) ?? {};
    if ((alg !== "EdDSA" && alg !== "ES256") || typeof kid !== "string" || !kid ||
      headerJson !== canonicalJson({ alg, kid }) || (evidence && (alg !== "EdDSA" || !kid.startsWith("dev-")))) {
      return false;
    }
    const key = keys.get(kid);
    if (!key || !keyApplies(key, alg, instant)) return false;
    const signatureBytes = decodeBase64Url(signature);
    const params = parameters[alg];
    const imported = await crypto.subtle.importKey("jwk", key, params, false, ["verify"]);
    return await crypto.subtle.verify(params, imported, signatureBytes, utf8(`${header}.${payload}`));
  } catch {
    return false;
  }
}
