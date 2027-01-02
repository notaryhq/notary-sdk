// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { redactTurns } from "../../src/client/redact.js";
import { at } from "./fixtures.js";

const data = readFileSync(new URL("./redact-fixtures/fixtures.txt", import.meta.url));
const expectedHash = "21dd1c80c2f5147b2ee30c8819f496196f7aeeacf033533daa1edcc254735182";
const groups = [...data.toString("utf8").matchAll(
  /^  ([A-Z]+): \{\n    positives: \[\n([\s\S]*?)^    \],\n    nearMisses: \[\n([\s\S]*?)^    \],/gm,
)];
const strings = (rows: string) => rows.trim().split(/\n/).map((row) => JSON.parse(row.trim().slice(0, -1)) as string);
const single = (text: string) => redactTurns([{ text, claimed_at: at }])[0].text;

test("verifies the copied fixture bytes and enumerates the complete data", () => {
  expect(createHash("sha256").update(data).digest("hex")).toBe(expectedHash);
  expect(groups.map(([, kind]) => kind)).toEqual(["CARD", "SSN", "EMAIL", "PHONE", "ADDRESS"]);
});

for (const [, kind, positives, nearMisses] of groups) {
  test.each(strings(positives))("fully replaces " + kind + " fixture %s", (marked) => {
    const input = marked.replaceAll("~", "");
    const expected = marked.replace(/~[^~]+~/g, "[" + kind + "]");
    expect(single(input)).toBe(expected);
  });
  test.each(strings(nearMisses))("preserves " + kind + " near miss %s", (input) => {
    expect(single(input)).toBe(input);
  });
}

const shopping = /^export const requiredNearMisses = \[\n([\s\S]*?)^\];/m.exec(data.toString("utf8"));
test.each(shopping ? strings(shopping[1]) : [])("preserves shopping control %s", (input) => {
  expect(single(input)).toBe(input);
});

test("normalizes and redacts mixed turns idempotently", () => {
  const input = "Email alpha＠example.test, CVV: ０００. Ship to １０１\u00A0Sample Street. Phone +44 7700 900123.";
  const text = "Email [EMAIL], CVV: [CARD]. Ship to [ADDRESS]. Phone [PHONE].";
  expect(redactTurns([{ text: input, claimed_at: at }])).toEqual([{ text, claimed_at: at }]);
  expect(single(text)).toBe(text);
});

test("rejects unexpected roles and overflow without retaining the original turn", () => {
  const toolTurn = { text: "tool-canary", claimed_at: at, role: "tool" };
  expect(() => redactTurns([toolTurn])).toThrow("invalid_request");
  expect(() => redactTurns([{ ...toolTurn, text: "a".repeat(4001), role: "user" }])).toThrow("invalid_request");
  expect(() => redactTurns(Array.from({ length: 51 }, () => toolTurn))).toThrow("invalid_request");
  const adversarial = ("1 234 5 6789990. ".repeat(251)).slice(0, 4000);
  expect(() => single(adversarial)).not.toThrow();
});
