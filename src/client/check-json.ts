// SPDX-License-Identifier: Apache-2.0

export function parseCheckJson(bytes: unknown): unknown {
  if (!(bytes instanceof ArrayBuffer)) throw new SyntaxError("Missing check body");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value: unknown = JSON.parse(text);

  // JSON.parse checks the grammar, but silently keeps the final value for
  // repeated keys. Scan the validated tokens with a set for each open object.
  const objects: Set<string>[] = [];
  let previousString = "";
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}:]/g)) {
    if (token === "{") {
      objects.push(new Set());
    } else if (token === "}") {
      objects.pop();
    } else if (token === ":") {
      const key: string = JSON.parse(previousString);
      const keys = objects[objects.length - 1];
      if (keys.has(key)) throw new SyntaxError("Duplicate check response key");
      keys.add(key);
    } else {
      previousString = token;
    }
  }
  return value;
}
