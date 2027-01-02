// SPDX-License-Identifier: Apache-2.0

import { NotaryError } from "./error.js";

// RFC 8785 sorts object member names by UTF-16 code units and retains array order.
// The caller gives us the parsed JSON snapshot of the bytes sent to the API.
function canonicalJson(value: unknown): string {
  if (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value)) {
    throw new NotaryError(0, "invalid_request");
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const members = value as Record<string, unknown>;
  return "{" + Object.keys(members).sort().map(
    (key) => canonicalJson(key) + ":" + canonicalJson(members[key]),
  ).join(",") + "}";
}

export async function cartHash(cart: object): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(cart)));
  return "sha256:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
