// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";

function rejectDuplicateMembers(text) {
  const objects = [];
  for (let position = 0; position < text.length; position++) {
    const character = text[position];
    if (character === "{") {
      objects.push(new Set());
    } else if (character === "}") {
      objects.pop();
    } else if (character === '"') {
      const start = position++;
      while (text[position] !== '"') position += text[position] === "\\" ? 2 : 1;

      // In valid JSON, only a member name can be followed by a colon.
      let next = position + 1;
      while (text[next] && " \t\r\n".includes(text[next])) next++;
      if (text[next] !== ":") continue;

      const name = JSON.parse(text.slice(start, position + 1));
      const names = objects.at(-1);
      if (names.has(name)) throw new SyntaxError("Duplicate JSON member name");
      names.add(name);
    }
  }
}

export async function readJson(path) {
  const data = await readFile(path);
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  // Validate the grammar before scanning the original spelling of member names.
  const value = JSON.parse(text);
  rejectDuplicateMembers(text);
  return value;
}
