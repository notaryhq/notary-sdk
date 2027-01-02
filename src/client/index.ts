// SPDX-License-Identifier: Apache-2.0

import { cartHash } from "./cart-hash.js";
import { parseCheckJson } from "./check-json.js";
import { httpError, NotaryError } from "./error.js";
import { redactTurns } from "./redact.js";
import {
  attemptPattern, checkResponse, confirmationSession, mandateCreation, noticeSession, receipt, receiptPattern,
  uuidV4Pattern,
} from "./responses.js";
import type { ClientOptions, FailOpenCheck, FailOpenEvent, NotaryClient, WriteOptions } from "./types.js";

export { NotaryError, type NotaryErrorCode } from "./error.js";
export type * from "./types.js";

const idempotencyPattern =
  /^(?:[0-7][0-9A-HJKMNP-TV-Z]{25}|[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[1-8][a-fA-F0-9]{3}-[89aAbB][a-fA-F0-9]{3}-[a-fA-F0-9]{12})$/;
const requestTimeout = 10_000;
const checkTimeout = 300;
const queueLimit = 1_000;
const maxBodyBytes = 65_536;

function invalidRequest(): never {
  throw new NotaryError(0, "invalid_request");
}

function encode(build: () => object): string {
  try {
    const body = JSON.stringify(build());
    if (new TextEncoder().encode(body).length <= maxBodyBytes) return body;
  } catch {
    // Neither caller properties nor a serializer's error text can leak.
  }
  return invalidRequest();
}

function origin(value: string): string {
  const url = new URL(value);
  const local = url.hostname === "localhost" || url.hostname === "[::1]" || url.hostname.startsWith("127.")
    && /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash
  ) throw new NotaryError(0, "invalid_configuration");
  return url.origin;
}

type TransportResult =
  | { kind: "response"; status: number; value: unknown }
  | { kind: "timeout" | "network_error" | "redirect_refused"; status?: number };

interface Write {
  key: string;
  body: string;
}

export function createClient(options: ClientOptions): NotaryClient {
  let apiKey: string;
  let base: string;
  let checkTimeoutMs: number;
  let onFailOpen: ClientOptions["onFailOpen"];
  try {
    ({ apiKey, checkTimeoutMs = checkTimeout, onFailOpen } = options);
    base = origin(options.baseUrl);
    if (
      typeof apiKey !== "string" || !/^nt_test_[a-zA-Z0-9_-]{16,128}$(?![\s\S])/.test(apiKey)
      || !Number.isSafeInteger(checkTimeoutMs) || checkTimeoutMs <= 0 || checkTimeoutMs > 2_147_483_647
      || (onFailOpen !== undefined && typeof onFailOpen !== "function")
    ) throw new NotaryError(0, "invalid_configuration");
  } catch {
    throw new NotaryError(0, "invalid_configuration");
  }

  const queue: Readonly<FailOpenEvent>[] = [];
  let dropped = 0;

  function write(body: string, writeOptions: WriteOptions | undefined): Write {
    let key: string;
    try {
      key = writeOptions?.idempotencyKey ?? crypto.randomUUID();
    } catch {
      return invalidRequest();
    }
    if (typeof key !== "string" || key !== key.trim() || !idempotencyPattern.test(key) || body.includes(apiKey)) {
      return invalidRequest();
    }
    return { body, key };
  }

  async function request(path: string, timeoutMs: number, write?: Write, rawSuccess = false): Promise<TransportResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let status: number | undefined;
    const deadline = new Promise<TransportResult>((resolve) => {
      timer = setTimeout(() => {
        resolve({ kind: "timeout", status });
        controller.abort();
      }, timeoutMs);
    });
    const response = async (): Promise<TransportResult> => {
      const headers: Record<string, string> = {
        Accept: "application/json",
        Authorization: "Bearer " + apiKey,
      };
      if (write) {
        headers["Content-Type"] = "application/json";
        headers["Idempotency-Key"] = write.key;
      }
      try {
        const reply = await fetch(base + path, {
          method: write ? "POST" : "GET",
          headers,
          body: write?.body,
          signal: controller.signal,
          redirect: "manual",
          credentials: "omit",
        });
        if ((reply.status >= 300 && reply.status < 400) || reply.type === "opaqueredirect" || reply.redirected) {
          void reply.body?.cancel().catch(() => {});
          return { kind: "redirect_refused" };
        }
        status = reply.status;
        try {
          const value = rawSuccess && status === 200 ? await reply.arrayBuffer() : await reply.json();
          return { kind: "response", status, value };
        } catch (error) {
          return error instanceof TypeError
            ? { kind: "network_error", status }
            : { kind: "response", status, value: undefined };
        }
      } catch {
        return { kind: "network_error" };
      }
    };
    try {
      return await Promise.race([deadline, response()]);
    } finally {
      clearTimeout(timer);
    }
  }

  function verified<T>(status: number, decode: () => T): T {
    try {
      const data = decode();
      if (!JSON.stringify(data).includes(apiKey)) return data;
    } catch {
      // The wire payload and any lower-level exception remain private.
    }
    throw new NotaryError(status, "invalid_response");
  }

  async function call<T>(
    path: string, success: number, decode: (body: unknown) => T, data?: Write,
  ): Promise<T> {
    const response = await request(path, requestTimeout, data);
    if (response.kind !== "response") throw new NotaryError(response.status ?? 0, response.kind);
    if (response.status !== success) throw httpError(response.status, response.value);
    return verified(success, () => decode(response.value));
  }

  function failOpen(sent: { attempt_id: string; cart_hash: string; receipt_id: string }, key: string, started: number): FailOpenCheck {
    const event = Object.freeze({
      attempt_id: sent.attempt_id,
      cart_hash: sent.cart_hash,
      receipt_id: sent.receipt_id,
      idempotency_key: key,
      at: new Date().toISOString(),
    });
    if (queue.length === queueLimit) {
      queue.shift();
      dropped++;
    }
    queue.push(event);
    if (onFailOpen) {
      const callback = onFailOpen;
      setTimeout(() => {
        Promise.resolve().then(() => callback(event)).catch(() => {});
      }, 0);
    }
    return {
      decision: "allow",
      check_status: "unavailable",
      fail_open: true,
      recorded: false,
      policy_version: null,
      mode: null,
      attempt_id: event.attempt_id,
      cart_hash: event.cart_hash,
      reasons: [],
      coverage: [],
      latency_ms: Math.max(0, Date.now() - started),
    };
  }

  return {
    async openNoticeSession(input, writeOptions) {
      const body = encode(() => ({ principal_id: input.principal_id }));
      return call("/v1/notices/session", 201, noticeSession, write(body, writeOptions));
    },

    async createMandate(input, writeOptions) {
      const body = encode(() => {
        const { principal, delegate, intent_mandate, derivation, notice_ack_id } = input;
        if (notice_ack_id !== undefined && typeof notice_ack_id !== "string") return invalidRequest();
        const ack = typeof notice_ack_id === "string" && uuidV4Pattern.test(notice_ack_id)
          ? notice_ack_id
          : undefined;
        return {
          principal, delegate, intent_mandate, derivation,
          notice_ack_id: ack,
          user_turns: ack ? redactTurns(input.user_turns ?? []) : [],
        };
      });
      return call("/v1/mandates", 201, mandateCreation, write(body, writeOptions));
    },

    async getReceipt(receiptId) {
      if (typeof receiptId !== "string" || !receiptPattern.test(receiptId)) return invalidRequest();
      return call("/v1/receipts/" + receiptId, 200, (body) => receipt(body, receiptId));
    },

    async check(input, writeOptions) {
      const started = Date.now();
      const body = encode(() => {
        const { receipt_id, attempt_id, cart_mandate, slot_or_trigger_ref, advisory_fallback } = input;
        if (
          typeof receipt_id !== "string" || !receiptPattern.test(receipt_id)
          || typeof attempt_id !== "string" || !attemptPattern.test(attempt_id)
          || !cart_mandate || typeof cart_mandate !== "object" || Array.isArray(cart_mandate)
          || (advisory_fallback !== undefined && advisory_fallback !== true)
        ) return invalidRequest();
        return { receipt_id, attempt_id, cart_mandate, slot_or_trigger_ref, advisory_fallback };
      });
      const data = write(body, writeOptions);
      const snapshot: typeof input = JSON.parse(body);
      let digest: string;
      try {
        if (!snapshot.cart_mandate || typeof snapshot.cart_mandate !== "object" || Array.isArray(snapshot.cart_mandate)) {
          return invalidRequest();
        }
        digest = await cartHash(snapshot.cart_mandate);
      } catch {
        return invalidRequest();
      }
      const sent = {
        attempt_id: snapshot.attempt_id,
        receipt_id: snapshot.receipt_id,
        cart_hash: digest,
        advisory_fallback: snapshot.advisory_fallback,
      };
      const remaining = checkTimeoutMs - Math.max(0, Date.now() - started);
      if (remaining <= 0) return failOpen(sent, data.key, started);
      const response = await request("/v1/checks", remaining, data, true);
      if (response.kind !== "response") {
        const status = response.status ?? 0;
        if (status >= 400 && status < 500 && status !== 429) throw httpError(status, undefined);
        if (response.kind === "timeout" || response.kind === "network_error") return failOpen(sent, data.key, started);
        throw new NotaryError(status, response.kind);
      }
      if (response.status === 200) return verified(200, () => checkResponse(parseCheckJson(response.value), sent));
      if (
        response.status >= 500 && response.value && typeof response.value === "object"
        && "error" in response.value && response.value.error === "kms_unavailable"
      ) throw new NotaryError(response.status, "kms_unavailable");
      if (response.status === 429 || response.status >= 500 && response.status <= 599) {
        return failOpen(sent, data.key, started);
      }
      throw httpError(response.status, response.value);
    },

    async requestConfirmation(input, writeOptions) {
      const body = encode(() => {
        const { receipt_id, attempt_id, cart_mandate, card_surface } = input;
        return { receipt_id, attempt_id, cart_mandate, card_surface };
      });
      return call("/v1/confirmations", 201, confirmationSession, write(body, writeOptions));
    },

    getFailOpenQueue() {
      return { entries: [...queue], dropped };
    },
  };
}
