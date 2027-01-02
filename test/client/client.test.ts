// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { cartHash } from "../../src/client/cart-hash.js";
import { createClient, NotaryError, type NotaryErrorCode } from "../../src/client/index.js";
import { at, attemptId, cart, checkInput, creation, hash, idem, mandate, receiptId } from "./fixtures.js";

const baseUrl = "http://127.0.0.1:19876";
const apiKey = "nt_test_" + randomBytes(20).toString("base64url");
const sentHash = await cartHash(cart);
const signed = {
  receipt_id: receiptId,
  attempt_id: attemptId,
  cart_hash: sentHash,
  decision: "allow",
  check_status: "evaluated",
  fail_open: false,
  recorded: true,
  policy_version: "policy-sample",
  mode: "shadow",
  reasons: [],
  coverage: [],
  latency_ms: 8,
};
const { receipt_id: _, ...rest } = signed;
const advisory = { ...rest, recorded: false, not_recorded: true };
const fallback = {
  decision: "allow",
  check_status: "unavailable",
  fail_open: true,
  recorded: false,
  policy_version: null,
  mode: null,
  attempt_id: attemptId,
  cart_hash: sentHash,
  reasons: [],
  coverage: [],
};

function fakeFetch(response: () => Promise<Response>) {
  const fetch = vi.fn((_input: string, _init: RequestInit) => response());
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const json = (body: unknown, status = 200) => Response.json(body, { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("passes only the five API requests, with scoped write keys and projected responses", async () => {
  const outputs = [
    json({ session_id: idem, notice_version: "notice-1", token: "discard" }, 201),
    json({ ...creation, assurance: { level: "L0", instruction: "discard" } }, 201),
    json(signed),
    json({
      receipt_id: receiptId, created_at: at, assurance: { level: "L0" }, assurance_flags: [],
      no_turns_captured: true, intent_mandate: mandate.intent_mandate, decision: signed,
      attempts: [], integrity: { ...creation.integrity, head_event_hash: hash }, user_turns: ["discard"],
    }),
    json({
      confirmation_id: idem, canonical_payload_hash: hash, displayed_text_hash: hash,
      locale: "en", expires_at: at, actions: ["approve", "fix"], token: "discard",
    }, 201),
  ];
  const fetch = fakeFetch(async () => outputs.shift()!);
  const client = createClient({ apiKey, baseUrl });
  const keys = { idempotencyKey: idem };
  const confirmationInput = { ...checkInput, card_surface: "sdk_component" as const };
  const notice = await client.openNoticeSession({ principal_id: mandate.principal.id }, keys);
  expect(notice).toEqual({ session_id: idem, notice_version: "notice-1" });
  expect(await client.createMandate(mandate, keys)).toEqual(creation);
  expect(await client.check(checkInput, keys)).toEqual(signed);
  const receipt = await client.getReceipt(receiptId);
  expect(receipt).not.toHaveProperty("user_turns");
  expect(receipt.decision).not.toHaveProperty("receipt_id");
  const confirmation = await client.requestConfirmation(confirmationInput, keys);
  expect(confirmation.actions).toEqual(["approve", "fix"]);
  expect(confirmation).not.toHaveProperty("token");
  expect(fetch.mock.calls.map(([url]) => url.slice(baseUrl.length))).toEqual([
    "/v1/notices/session", "/v1/mandates", "/v1/checks", "/v1/receipts/" + receiptId, "/v1/confirmations",
  ]);
  expect(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key")))
    .toEqual([idem, idem, idem, null, idem]);
  expect(JSON.parse(fetch.mock.calls[2][1].body as string)).not.toHaveProperty("advisory_fallback");
});

test("drops turns without acknowledgment and redacts turns before sending with one", async () => {
  const fetch = fakeFetch(async () => json(creation, 201));
  const client = createClient({ apiKey, baseUrl });
  const text = "Synthetic contact alpha@example.test";
  const read = vi.fn(() => [{ claimed_at: at, text }]);
  await client.createMandate({ ...mandate, get user_turns() { return read(); } });
  expect(read).toHaveBeenCalledTimes(0);
  const [, first] = fetch.mock.calls[0];
  expect(JSON.parse(first.body as string)).toMatchObject({ user_turns: [] });
  await client.createMandate({ ...mandate, notice_ack_id: idem, user_turns: read() });
  const [, second] = fetch.mock.calls[1];
  expect(second.body).not.toContain(text);
  expect(JSON.parse(second.body as string)).toMatchObject({
    notice_ack_id: idem, user_turns: [{ text: "Synthetic contact [EMAIL]", claimed_at: at }],
  });
  expect(new Headers(first.headers).get("Idempotency-Key")).not.toBe(new Headers(second.headers).get("Idempotency-Key"));
});

test.each(["", " \t", "pending", idem + "\n", idem.replace("-4", "-1")])(
  "does not read or transmit turns for an invalid acknowledgment %#",
  async (notice_ack_id) => {
    const fetch = fakeFetch(async () => json(creation, 201));
    const client = createClient({ apiKey, baseUrl });
    const read = vi.fn(() => [{ claimed_at: at, text: "Synthetic contact alpha@example.test" }]);
    await client.createMandate({ ...mandate, notice_ack_id, get user_turns() { return read(); } });
    expect(read).toHaveBeenCalledTimes(0);
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.user_turns).toEqual([]);
    expect(body).not.toHaveProperty("notice_ack_id");
  },
);

test("redacts a US country code with dotted phone separators in the transmitted body", async () => {
  const fetch = fakeFetch(async () => json(creation, 201));
  const client = createClient({ apiKey, baseUrl });
  await client.createMandate({
    ...mandate,
    notice_ack_id: idem,
    user_turns: [{ claimed_at: at, text: "Call +1.212.555.0102 or 212.555.0102." }],
  });
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({
    user_turns: [{ claimed_at: at, text: "Call [PHONE] or [PHONE]." }],
  });
});

test.each([
  ["+1 212.555.0102", "[PHONE]"],
  ["+1-212.555.0102", "[PHONE]"],
  ["+1212.555.0102", "[PHONE]"],
  ["+1 (212) 555.0102", "[PHONE]"],
  ["+1.212.555.0102", "[PHONE]"],
  ["+12125550102123", "[PHONE]"],
  ["+1 212 555 0102 (34)", "[PHONE]"],
  ["+1212555010212345", "+1212555010212345"],
])("handles complete phone candidates on the wire %#", async (phone, expected) => {
  const fetch = fakeFetch(async () => json(creation, 201));
  const client = createClient({ apiKey, baseUrl });
  await client.createMandate({
    ...mandate,
    notice_ack_id: idem,
    user_turns: [{ claimed_at: at, text: "Call " + phone + "." }],
  });
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({
    user_turns: [{ claimed_at: at, text: "Call " + expected + "." }],
  });
});

test("uses one attempt and returns the local fail-open shape at 300 ms while ignoring a late 200", async () => {
  vi.useFakeTimers();
  let started!: () => void;
  const listening = new Promise<void>((resolve) => { started = resolve; });
  const fetch = fakeFetch(() => {
    started();
    return new Promise((resolve) => setTimeout(() => resolve(json(signed)), 500));
  });
  const callback = vi.fn();
  const client = createClient({ apiKey, baseUrl, onFailOpen: callback });
  const check = client.check(checkInput);
  await listening;
  await vi.advanceTimersByTimeAsync(300);
  const result = await check;
  expect(result).toEqual({ ...fallback, latency_ms: 300 });
  expect(fetch.mock.calls.length).toBe(1);
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(result).toEqual({ ...fallback, latency_ms: 300 });
  const queue = client.getFailOpenQueue();
  expect(queue.entries).toEqual([{
    receipt_id: receiptId, attempt_id: attemptId, cart_hash: sentHash,
    idempotency_key: new Headers(fetch.mock.calls[0][1].headers).get("Idempotency-Key"),
    at: expect.any(String),
  }]);
  expect(callback).toHaveBeenCalledExactlyOnceWith(queue.entries[0]);
  expect(queue.dropped).toBe(0);
});

test.each([
  [400, "invalid_request"], [401, "unauthorized"], [403, "forbidden"],
  [404, "not_found"], [409, "idempotency_conflict"], [503, "kms_unavailable"],
] satisfies [number, NotaryErrorCode][])("throws %s %s and queues nothing", async (status, code) => {
  const fetch = fakeFetch(async () => json({ error: code }, status));
  const client = createClient({ apiKey, baseUrl });
  await expect(client.check(checkInput)).rejects.toMatchObject({ status, code });
  expect(fetch.mock.calls.length).toBe(1);
  expect(client.getFailOpenQueue()).toEqual({ entries: [], dropped: 0 });
});

test.each([429, 500, 502, 503, 599])("fails open once on HTTP %s", async (status) => {
  const fetch = fakeFetch(async () => json({ error: "unavailable" }, status));
  const client = createClient({ apiKey, baseUrl });
  expect(await client.check(checkInput)).toMatchObject(fallback);
  expect(fetch.mock.calls.length).toBe(1);
  expect(client.getFailOpenQueue().entries).toHaveLength(1);
});

test.each([
  {}, { ...signed, recorded: undefined }, { ...signed, fail_open: true }, { ...signed, not_recorded: true },
  { ...signed, attempt_id: "another-attempt" }, { ...signed, cart_hash: hash },
  { ...signed, latency_ms: -1 }, { ...signed, coverage: [{}] }, advisory,
])("rejects malformed or unrequested successful decisions %#", async (body) => {
  fakeFetch(async () => json(body));
  const client = createClient({ apiKey, baseUrl });
  await expect(client.check(checkInput)).rejects.toMatchObject({ status: 200, code: "invalid_response" });
  expect(client.getFailOpenQueue().entries).toEqual([]);
});

test.each([
  '{"recorded":false,' + JSON.stringify(signed).slice(1),
  '{"\\u0064ecision":"block",' + JSON.stringify(signed).slice(1),
  '{"unknown":[{"binding":{"cart":0,"\\u0063art":1}}],' + JSON.stringify(signed).slice(1),
])("rejects duplicate JSON members in raw successful check responses %#", async (body) => {
  fakeFetch(async () => new Response(body, { headers: { "Content-Type": "application/json" } }));
  const client = createClient({ apiKey, baseUrl });
  await expect(client.check(checkInput)).rejects.toMatchObject({ status: 200, code: "invalid_response" });
  expect(client.getFailOpenQueue()).toEqual({ entries: [], dropped: 0 });
});

test("rejects invalid UTF-8 even inside an unknown successful check member", async () => {
  const body = Buffer.concat([
    Buffer.from('{"unknown":"'), Buffer.from([0xc0, 0x80]), Buffer.from('",' + JSON.stringify(signed).slice(1)),
  ]);
  fakeFetch(async () => new Response(new Uint8Array(body), { headers: { "Content-Type": "application/json" } }));
  const client = createClient({ apiKey, baseUrl });
  await expect(client.check(checkInput)).rejects.toMatchObject({ status: 200, code: "invalid_response" });
  expect(client.getFailOpenQueue()).toEqual({ entries: [], dropped: 0 });
});

test("ignores structurally valid unknown members with JSON punctuation in strings", async () => {
  fakeFetch(async () => json({ ...signed, extra: [{ "same": '"[{}]:"' }, { "same": 2 }] }));
  const client = createClient({ apiKey, baseUrl });
  expect(await client.check(checkInput)).toEqual(signed);
});

test("accepts a valid advisory only for an explicit opt-in", async () => {
  const fetch = fakeFetch(async () => json({ ...advisory, unknown: "ignored" }));
  const client = createClient({ apiKey, baseUrl });
  expect(await client.check({ ...checkInput, advisory_fallback: true })).toEqual(advisory);
  expect(JSON.parse(fetch.mock.calls[0][1].body as string).advisory_fallback).toBe(true);
  expect(client.getFailOpenQueue().entries).toEqual([]);
});

test("refuses redirects and protects credentials on network and HTTP errors", async () => {
  const fetch = fakeFetch(async () => new Response(null, {
    status: 307, headers: { Location: "https://example.invalid/" },
  }));
  const client = createClient({ apiKey, baseUrl });
  await expect(client.check(checkInput)).rejects.toMatchObject({ code: "redirect_refused" });
  expect(fetch.mock.calls[0][1].redirect).toBe("manual");
  expect(client.getFailOpenQueue().entries).toEqual([]);
  fetch.mockRejectedValueOnce(new Error(apiKey));
  expect(await client.check(checkInput)).toMatchObject(fallback);
  fetch.mockRejectedValueOnce(new Error(apiKey));
  const networkError = await client.getReceipt(receiptId).catch((error: unknown) => error);
  expect(networkError instanceof NotaryError && networkError.code === "network_error").toBe(true);
  expect(JSON.stringify(networkError)?.includes(apiKey)).toBe(false);
  expect(String(networkError).includes(apiKey)).toBe(false);
  fetch.mockResolvedValueOnce(json({ error: apiKey }, 401));
  const httpError = await client.getReceipt(receiptId).catch((error: unknown) => error);
  expect(httpError instanceof NotaryError && httpError.code === "unauthorized").toBe(true);
  expect(JSON.stringify(httpError)?.includes(apiKey)).toBe(false);
  expect(JSON.stringify(client).includes(apiKey)).toBe(false);
  expect(JSON.stringify(client.getFailOpenQueue()).includes(apiKey)).toBe(false);
  expect(() => createClient({ apiKey, baseUrl: "http://127.example.test" })).toThrow("invalid_configuration");
});

test("keeps only the newest 1,000 fail-open events and absorbs observer failures", async () => {
  vi.useFakeTimers();
  fakeFetch(async () => { throw Error("offline"); });
  const callback = vi.fn().mockRejectedValue(new Error(apiKey));
  const client = createClient({ apiKey, baseUrl, onFailOpen: callback });
  for (let at = 0; at < 1_002; at++) await client.check({ ...checkInput, attempt_id: "sample-" + at });
  const result = client.getFailOpenQueue();
  expect(result.entries).toHaveLength(1_000);
  expect(result.entries[0].attempt_id).toBe("sample-2");
  expect(result.entries[999].attempt_id).toBe("sample-1001");
  expect(result.dropped).toBe(2);
  await vi.runAllTimersAsync();
  expect(callback).toHaveBeenCalledTimes(1_002);
});

test("bounds other calls at ten seconds and lets a caller retry with the same key", async () => {
  vi.useFakeTimers();
  const fetch = fakeFetch(() => new Promise(() => {}));
  const client = createClient({ apiKey, baseUrl });
  const input = { principal_id: mandate.principal.id };
  const options = { idempotencyKey: idem };
  const first = client.openNoticeSession(input, options).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await first).toMatchObject({ status: 0, code: "timeout" });
  expect(fetch.mock.calls.length).toBe(1);
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
  fetch.mockResolvedValueOnce(json({ session_id: idem, notice_version: "notice-1" }, 201));
  expect(await client.openNoticeSession(input, options)).toEqual({ session_id: idem, notice_version: "notice-1" });
  expect(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key"))).toEqual([idem, idem]);
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
});
