// SPDX-License-Identifier: Apache-2.0

export type JsonObject = Record<string, unknown>;

export function record(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : undefined;
}

export function hasKeys(value: JsonObject, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function quote(text: string): string {
  if (/[\uD800-\uDFFF]/u.test(text)) throw new TypeError("Invalid Unicode in JSON");
  return JSON.stringify(text);
}

/** RFC 8785 with the evidence format's safe-integer rule for minor units. */
export function canonicalJson(value: unknown): string {
  const stack = new Set<object>();

  function serialize(value: unknown): string {
    if (value === null || typeof value === "boolean") return JSON.stringify(value);
    if (typeof value === "string") return quote(value);
    if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
    if (typeof value !== "object" || stack.has(value)) throw new TypeError("Expected JSON data");

    stack.add(value);
    const prototype = Object.getPrototypeOf(value);
    const fields = Object.getOwnPropertyDescriptors(value);
    const names = Reflect.ownKeys(fields);
    if (names.some((name) => typeof name === "symbol")) throw new TypeError("Invalid JSON property");

    function serializeField(name: string): string {
      const field = fields[name];
      if (!field?.enumerable || !("value" in field)) throw new TypeError("Invalid JSON property");
      if (name.endsWith("_minor") && !Number.isSafeInteger(field.value)) {
        throw new TypeError("Invalid minor units");
      }
      return serialize(field.value);
    }

    let text: string;
    if (Array.isArray(value)) {
      if (prototype !== Array.prototype || names.length !== value.length + 1) {
        throw new TypeError("Expected a dense JSON array");
      }
      const entries = Array.from({ length: value.length }, (_, index) => serializeField(String(index)));
      text = `[${entries.join(",")}]`;
    } else {
      if (prototype !== null && prototype !== Object.prototype) throw new TypeError("Expected a JSON object");
      const entries = Object.keys(fields).sort().map((name) => `${quote(name)}:${serializeField(name)}`);
      text = `{${entries.join(",")}}`;
    }
    stack.delete(value);
    return text;
  }

  return serialize(value);
}

export function snapshot(value: unknown): unknown {
  return JSON.parse(canonicalJson(value));
}
