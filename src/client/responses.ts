// SPDX-License-Identifier: Apache-2.0

import { NotaryError } from "./error.js";
import type {
  AdvisoryCheck, ConfirmationSession, MandateCreation, NoticeSession, Receipt, RecordedCheck,
} from "./types.js";

type Decoder<T = unknown> = (value: unknown) => T;
type Fields = Record<string, Decoder>;
type Decoded<S extends Fields> = { [K in keyof S]: ReturnType<S[K]> };

function invalid(): never {
  throw new NotaryError(0, "invalid_response");
}

export const receiptPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
export const attemptPattern = /^(?!.*nt_(?:test|live)_)[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
export const uuidV4Pattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$(?![\s\S])/i;
const id = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : invalid();
}

function object<R extends Fields, O extends Fields = Record<never, never>>(
  required: R, optional?: O,
): Decoder<Decoded<R> & Partial<Decoded<O>>> {
  return (value) => {
    const input = record(value);
    const selected = Object.entries(required).map(([key, decode]) => [key, decode(input[key])]);
    for (const [key, decode] of Object.entries(optional ?? {})) {
      if (Object.hasOwn(input, key)) selected.push([key, decode(input[key])]);
    }
    return Object.fromEntries(selected) as Decoded<R> & Partial<Decoded<O>>;
  };
}

function oneOf<const T extends string | boolean | null>(...choices: T[]): Decoder<T> {
  return (value) => choices.includes(value as T) ? value as T : invalid();
}

function text(pattern?: RegExp): Decoder<string> {
  return (value) => typeof value === "string" && (!pattern || pattern.test(value)) ? value : invalid();
}

function list<T>(decode: Decoder<T>): Decoder<T[]> {
  return (value) => Array.isArray(value) ? value.map(decode) : invalid();
}

function empty(value: unknown): [] {
  return Array.isArray(value) && value.length === 0 ? [] : invalid();
}

function bool(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid();
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : invalid();
}

function integer(value: unknown): number {
  const integer = finite(value);
  return Number.isSafeInteger(integer) ? integer : invalid();
}

function natural(value: unknown): number {
  const number = integer(value);
  return number >= 0 ? number : invalid();
}

function positive(value: unknown): number {
  const number = integer(value);
  return number >= 1 ? number : invalid();
}

function elapsed(value: unknown): number {
  const number = finite(value);
  return number >= 0 ? number : invalid();
}

const receiptId = text(receiptPattern);
const opaque = text(/\S/);
const hash = text(/^sha256:[a-f0-9]{64}$/);
const instant = text(dateTime);
const currency = text(/^[A-Z]{3}$/);
const category = oneOf(
  "apparel", "footwear", "consumer_electronics", "gift_card", "grocery",
  "beauty", "home", "digital_goods", "travel", "other",
);
const sourceProtocol = oneOf(
  "notary", "ap2", "mc_vi", "stripe_spt", "stripe_acp", "visa_ic",
  "shopify_ucp", "x402", "mpp", "none",
);

const integrity = { genesis_hash: hash, sequence_no: positive };
export const noticeSession: Decoder<NoticeSession> = object({
  session_id: text(uuidV4Pattern),
  notice_version: opaque,
});
export const mandateCreation: Decoder<MandateCreation> = object({
  receipt_id: receiptId,
  assurance: object({ level: oneOf("L0", "L1") }),
  no_turns_captured: bool,
  integrity: object(integrity),
});

const actions = list(oneOf("approve", "approve_anyway", "buy_once", "fix", "edit", "cancel"));
export const confirmationSession: Decoder<ConfirmationSession> = object({
  confirmation_id: text(uuidV4Pattern),
  canonical_payload_hash: hash,
  displayed_text_hash: hash,
  locale: text(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/),
  expires_at: instant,
  actions: (value) => {
    const decoded = actions(value);
    return decoded.length > 0 && new Set(decoded).size === decoded.length ? decoded : invalid();
  },
});

const shadowFields = {
  decision: oneOf("allow"),
  check_status: oneOf("evaluated"),
  mode: oneOf("shadow"),
  policy_version: opaque,
  fail_open: oneOf(false),
  reasons: empty,
  coverage: empty,
};
const checkFields = {
  ...shadowFields,
  attempt_id: text(attemptPattern),
  cart_hash: hash,
  latency_ms: natural,
  policy_version: text(id),
};
const recorded = object({ ...checkFields, receipt_id: receiptId, recorded: oneOf(true) });
const advisory = object({ ...checkFields, recorded: oneOf(false), not_recorded: oneOf(true) });

export function checkResponse(
  value: unknown,
  sent: { attempt_id: string; receipt_id: string; cart_hash: string; advisory_fallback?: true },
): RecordedCheck | AdvisoryCheck {
  const data = record(value);
  if (data.attempt_id !== sent.attempt_id || data.cart_hash !== sent.cart_hash) return invalid();
  if (data.recorded === true && data.receipt_id === sent.receipt_id && !Object.hasOwn(data, "not_recorded")) {
    return recorded(data);
  }
  if (sent.advisory_fallback === true && !Object.hasOwn(data, "receipt_id")) return advisory(data);
  return invalid();
}

const merchant = object({ domain: opaque }, { id: opaque });
const merchants = object({ merchant_ids: list(opaque), domains: list(opaque) });
const quantity = object({}, { sku: opaque, exact: natural, min: natural, max: natural });
const dateLimit = object({ not_after: instant });
const parameters = {
  budget: object({
    max_total_minor: natural,
    currency,
    includes: list(oneOf("shipping", "tax")),
  }, { tolerance_minor: natural, tolerance_bps: natural }),
  returnability: object({ required: oneOf("free_return", "any_return") }),
  quantity,
  merchant_allowlist: merchants,
  merchant_blocklist: merchants,
  item_attributes: object({ attributes: list(object({ name: opaque, value: text() })) }, { sku: opaque }),
  category_exclusion: object({ categories: list(category) }),
  delivery_by: dateLimit,
  expiry: dateLimit,
};
const constraint = (value: unknown) => {
  const item = record(value);
  if (typeof item.type !== "string" || !Object.hasOwn(parameters, item.type)) return invalid();
  const type = item.type as keyof typeof parameters;
  return { constraint_id: opaque(item.constraint_id), type, params: parameters[type](item.params) };
};
const item = object({
  title: opaque, quantity: positive, unit_price_minor: natural,
}, {
  sku: opaque,
  category,
  expected_delivery_at: instant,
  return_policy: oneOf("free_return", "paid_return", "final_sale", "unknown"),
  attributes: (value: unknown) => Object.fromEntries(
    Object.entries(record(value)).map(([key, val]) => [opaque(key), text()(val)]),
  ),
});
const intent = object({
  stage: oneOf("intent"),
  mandate_id: opaque,
  authorization_id: opaque,
  currency,
  source_protocol: sourceProtocol,
  constraints: list(constraint),
}, {
  max_orders: positive,
  destination_ref: opaque,
  items: list(item),
  merchant,
  total_minor: natural,
  quoted_total: natural,
  prior_quote_minor: natural,
  tax_minor: natural,
  fees_minor: natural,
  shipping_minor: natural,
  expires_at: instant,
  source_artifact_hash: hash,
});

function scalar(value: unknown): string | boolean | number | null {
  if (typeof value === "string" || typeof value === "boolean" || value === null) return value;
  return finite(value);
}
function comparison(value: unknown) {
  if (Array.isArray(value)) return list(scalar)(value);
  if (value === null || typeof value !== "object") return scalar(value);
  const entry = record(value);
  if (Object.hasOwn(entry, "domain")) return merchant(entry);
  if (Object.hasOwn(entry, "merchant_ids") || Object.hasOwn(entry, "domains")) return merchants(entry);
  const counts = quantity(entry);
  return Object.keys(counts).length > 0 ? counts : invalid();
}
const reason = object({ rule_id: opaque, message: opaque }, { expected: comparison, actual: comparison });
const coverage = object({ constraint_id: opaque, result: oneOf("pass", "mismatch", "unknown") });
const commonDecision = {
  attempt_id: opaque,
  cart_hash: hash,
  latency_ms: elapsed,
  recorded: oneOf(true),
};
const binding = { standing_mandate_version: positive, slot_or_trigger_ref: opaque };
const optionalDecision = {
  missing_check_detected: bool,
  warnings: list(object({ code: oneOf("constraint_unverifiable"), constraint: opaque, message: opaque })),
};
const receiptShadow = object({ ...commonDecision, ...shadowFields }, { ...optionalDecision, ...binding });
const receiptEnforce = object({
  ...commonDecision,
  decision: oneOf("allow", "confirm", "block"),
  check_status: oneOf("evaluated"),
  mode: oneOf("enforce"),
  policy_version: opaque,
  fail_open: oneOf(false),
  reasons: list(reason),
  coverage: list(coverage),
}, { ...optionalDecision, ...binding });
const receiptUnavailable = object({
  ...commonDecision,
  decision: oneOf("allow"),
  check_status: oneOf("unavailable"),
  mode: oneOf(null),
  policy_version: oneOf(null),
  fail_open: oneOf(true),
  reasons: empty,
  coverage: empty,
}, optionalDecision);

function decision(value: unknown) {
  const entry = record(value);
  const hasSlot = Object.hasOwn(entry, "slot_or_trigger_ref");
  const hasVersion = Object.hasOwn(entry, "standing_mandate_version");
  if (hasSlot !== hasVersion || Object.hasOwn(entry, "not_recorded")) return invalid();
  if (entry.mode === "shadow") return receiptShadow(entry);
  if (entry.mode === "enforce") return receiptEnforce(entry);
  return hasSlot ? invalid() : receiptUnavailable(entry);
}

const attempt = object({
  attempt_id: opaque,
  authorization_id: opaque,
  cart_hash: hash,
  currency,
  amount_minor: natural,
  state: oneOf("reserved", "uncertain", "committed", "released"),
  counters: list(object({ limit_id: opaque, reserved: integer, spent: integer, remaining: integer })),
  occurred_at: instant,
}, { ...binding, order_ref: opaque });

const read = object({
  receipt_id: receiptId,
  created_at: instant,
  assurance: object({ level: oneOf("L0", "L1", "L2", "L3", "L4") }, { scope: oneOf("M", "C") }),
  assurance_flags: list(oneOf(
    "l1_under_floor", "l2_over_cap", "step_up_required", "out_of_bounds", "mandate_changed",
  )),
  no_turns_captured: bool,
  intent_mandate: (value) => value === null ? null : intent(value),
  decision: (value) => value === null ? null : decision(value),
  attempts: list(attempt),
  integrity: object({ ...integrity, head_event_hash: hash }),
});

export function receipt(value: unknown, requested: string): Receipt {
  const decoded = read(value);
  if (decoded.receipt_id !== requested) return invalid();
  // The dispatcher binds each constraint tag to its own parameter decoder and
  // only admits both slot members together. The exported types preserve those unions.
  return decoded as Receipt;
}
