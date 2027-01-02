// SPDX-License-Identifier: Apache-2.0

import { NotaryError } from "./error.js";
import type { UserTurn } from "./types.js";

const digit = /\d/;
const word = /[\p{L}\p{N}_]/u;

function replaceMatches(
  text: string,
  candidates: RegExp,
  marker: string,
  accepts: (match: string, start: number, end: number) => boolean,
): string {
  return text.replace(candidates, (value: string, offset: number) =>
    accepts(value, offset, offset + value.length) ? marker : value,
  );
}

function adjacentNumber(text: string, start: number, end: number) {
  const previous = text[start - 1] ?? "";
  const next = text[end] ?? "";
  return word.test(previous) || word.test(next)
    || (/[., -]/.test(previous) && digit.test(text[start - 2] ?? ""))
    || (/[., -]/.test(next) && digit.test(text[end + 1] ?? ""));
}

function luhn(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let position = digits.length - 1; position >= 0; position--) {
    let number = Number(digits[position]);
    if ((digits.length - position) % 2 === 0) number *= 2;
    sum += number > 9 ? number - 9 : number;
  }
  return sum % 10 === 0;
}

function cards(text: string) {
  const numbers = replaceMatches(text, /\d+(?:[ -]\d+){0,18}/g, "[CARD]", (value, start, end) =>
    text[start - 1] !== "$" && !adjacentNumber(text, start, end) && luhn(value),
  );
  return numbers.replace(
    /(?<![\p{L}\p{N}_])((?:cvv|cvc|security code)(?:[ \t]{1,8}is\b)?[ \t]{0,8}[:=]?[ \t]{0,8})\d{3,4}(?![\p{L}\p{N}_])/giu,
    "$1[CARD]",
  );
}

function socialSecurity(text: string) {
  const formatted = replaceMatches(text, /\d{3}-\d{2}-\d{4}|\d{3} \d{2} \d{4}/g, "[SSN]", (_, start, end) =>
    !adjacentNumber(text, start, end),
  );
  return formatted.replace(
    /(?<![\p{L}\p{N}_])((?:ssn|social security(?: number)?)(?:[ \t]{1,8}is\b)?[ \t]{0,8}[:=]?[ \t]{0,8})\d{9}(?![\p{L}\p{N}_])/giu,
    "$1[SSN]",
  );
}

function email(text: string) {
  return replaceMatches(
    text,
    /(?<![\p{L}\p{N}_.+%@-])[\p{L}\p{N}_.+%-]{1,64}@[\p{L}\p{N}.-]{1,253}(?<!\.)(?![\p{L}\p{N}_@-]|\.[\p{L}\p{N}.-])/gu,
    "[EMAIL]",
    (address) => {
      const [local, domain] = address.split("@");
      const labels = domain.split(".");
      return /^[a-z\d_+%-]+(?:\.[a-z\d_+%-]+)*$/i.test(local)
        && labels.length > 1
        && /^[a-z]{2,63}$/i.test(labels[labels.length - 1])
        && labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label));
    },
  );
}

function phone(text: string) {
  const subscriber = /(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)\d{3}[ .-]?\d{4}/;
  // Prefer the full US form over a shorter international match, but let the
  // international arm consume a longer number when another digit group follows.
  const prefixedUs = String.raw`\+1[ .-]?${subscriber.source}(?![ .-]?\d|[ -]?\(\d)`;
  const international = /\+\d{1,15}(?:[ -]?(?:\(\d{1,6}\)|\d{1,15})){0,7}/;
  const candidates = new RegExp([prefixedUs, international.source, subscriber.source].join("|"), "g");
  return replaceMatches(text, candidates, "[PHONE]", (value, start, end) => {
    const length = value.replace(/\D/g, "").length;
    if (adjacentNumber(text, start, end) || /[+(]/.test(text[start - 1] ?? "")) return false;
    if (/^-\p{L}/u.test(text.slice(end, end + 3))) return false;
    if (/\+\d{1,3} {1,8}$/.test(text.slice(Math.max(0, start - 12), start))) return false;
    return value.startsWith("+") ? length >= 8 && length <= 15 : length === 10;
  });
}

const suffix = "(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl|terrace|ter|circle|cir|highway|hwy|parkway|pkwy|trail|trl|square|sq)";
const streetWord = "[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}'’-]{0,31}\\.?";
const separator = ",?[ \\t]{1,3}";
const unit = "(?:(?:apt|suite|ste|unit)\\.?[ \\t]{1,3}|#[ \\t]{0,3})[a-z\\d-]{1,10}";
const state = "(?:[A-Z]{2}[ \\t]{1,3})?\\d{5}(?:-\\d{4})?";
const delivery = String.raw`(?:${separator}${unit})?(?:${separator}(?:[\p{L}][\p{L}\p{M}'’-]{0,31}(?:[ \t][\p{L}][\p{L}\p{M}'’-]{0,31}){0,3},[ \t]{1,3})?${state})?`;
const house = String.raw`\d{1,6}[ \t]{1,3}(?!(?:pairs?|bottles?|bags?|boxes?|packs?|sets?)\b)(?:${streetWord}[ \t]{1,3}){1,6}${suffix}`;
const box = String.raw`(?:P\.?[ \t]{0,2}O\.?|post[ \t]office)[ \t]{1,3}box[ \t]{1,3}\d{1,8}`;
const addressPattern = new RegExp(
  String.raw`(?<![\p{L}\p{N}_]|\d[.,])(?:${house}|${box})(?![\p{L}\p{N}_])(?:\.${delivery}|${delivery})`,
  "giu",
);

function address(text: string) {
  return text.replace(addressPattern, (value) => value.endsWith(".") ? "[ADDRESS]." : "[ADDRESS]");
}

function redact(text: string) {
  return address(phone(email(socialSecurity(cards(text.normalize("NFKC"))))));
}

export function redactTurns(turns: UserTurn[]): UserTurn[] {
  if (!Array.isArray(turns) || turns.length > 50) throw new NotaryError(0, "invalid_request");
  return turns.map((turn) => {
    const { text, claimed_at } = turn;
    if (
      ("role" in turn && turn.role !== "user")
      || typeof text !== "string" || text.length > 8_000 || Array.from(text).length > 4_000
      || !/[\S]/u.test(text) || typeof claimed_at !== "string"
    ) throw new NotaryError(0, "invalid_request");
    return { text: redact(text), claimed_at };
  });
}
