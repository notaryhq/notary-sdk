// SPDX-License-Identifier: Apache-2.0

export type Category =
  | "apparel" | "footwear" | "consumer_electronics" | "gift_card" | "grocery"
  | "beauty" | "home" | "digital_goods" | "travel" | "other";

export type SourceProtocol =
  | "notary" | "ap2" | "mc_vi" | "stripe_spt" | "stripe_acp" | "visa_ic"
  | "shopify_ucp" | "x402" | "mpp" | "none";

export interface Merchant {
  id?: string;
  domain: string;
}

export interface MerchantList {
  merchant_ids: string[];
  domains: string[];
}

export interface Quantity {
  sku?: string;
  exact?: number;
  min?: number;
  max?: number;
}

export type Constraint<Currency extends string = "USD"> = { constraint_id: string } & (
  | { type: "budget"; params: {
      max_total_minor: number;
      currency: Currency;
      includes: ("shipping" | "tax")[];
      tolerance_minor?: number;
      tolerance_bps?: number;
    } }
  | { type: "returnability"; params: { required: "free_return" | "any_return" } }
  | { type: "quantity"; params: Quantity }
  | { type: "merchant_allowlist" | "merchant_blocklist"; params: MerchantList }
  | { type: "item_attributes"; params: { sku?: string; attributes: { name: string; value: string }[] } }
  | { type: "category_exclusion"; params: { categories: Category[] } }
  | { type: "delivery_by" | "expiry"; params: { not_after: string } }
);

export interface LineItem {
  title: string;
  quantity: number;
  unit_price_minor: number;
  sku?: string;
  category?: Category;
  expected_delivery_at?: string;
  return_policy?: "free_return" | "paid_return" | "final_sale" | "unknown";
  attributes?: Record<string, string>;
}

interface MandateTerms<Currency extends string = "USD"> {
  mandate_id: string;
  authorization_id: string;
  max_orders?: number;
  destination_ref?: string;
  items?: LineItem[];
  merchant?: Merchant;
  currency: Currency;
  total_minor?: number;
  quoted_total?: number;
  prior_quote_minor?: number;
  tax_minor?: number;
  fees_minor?: number;
  shipping_minor?: number;
  constraints: Constraint<Currency>[];
  expires_at?: string;
  source_protocol: SourceProtocol;
  source_artifact_hash?: string;
}

export interface IntentMandate extends MandateTerms {
  stage: "intent";
  source_protocol: "notary";
  max_orders?: 1;
}

export interface CartMandate extends MandateTerms {
  stage: "cart";
  items: LineItem[];
  merchant: Merchant;
  total_minor: number;
  quoted_total: number;
}

export interface ReceiptIntent extends MandateTerms<string> {
  stage: "intent";
}

export interface OpenNoticeSessionRequest {
  principal_id: string;
}

export interface NoticeSession {
  session_id: string;
  notice_version: string;
}

export interface UserTurn {
  text: string;
  claimed_at: string;
}

export interface CreateMandateRequest {
  principal: { id: string; type?: "person" | "organization" };
  delegate: { id: string; model_id?: string; model_version?: string };
  intent_mandate: IntentMandate;
  derivation: {
    mandate_id: string;
    model_id: string;
    model_version: string;
    prompt_config_hash: string;
    extracted_at: string;
    extractor: "agent";
  };
  user_turns?: UserTurn[];
  notice_ack_id?: string;
}

export interface CheckRequest {
  receipt_id: string;
  attempt_id: string;
  cart_mandate: CartMandate;
  slot_or_trigger_ref?: string;
  advisory_fallback?: true;
}

interface ShadowDecision {
  attempt_id: string;
  cart_hash: string;
  latency_ms: number;
  check_status: "evaluated";
  mode: "shadow";
  policy_version: string;
  decision: "allow";
  fail_open: false;
  reasons: [];
  coverage: [];
}

export interface RecordedCheck extends ShadowDecision {
  receipt_id: string;
  recorded: true;
}

export interface AdvisoryCheck extends ShadowDecision {
  recorded: false;
  not_recorded: true;
}

export interface FailOpenCheck {
  decision: "allow";
  check_status: "unavailable";
  fail_open: true;
  recorded: false;
  policy_version: null;
  mode: null;
  attempt_id: string;
  cart_hash: string;
  reasons: [];
  coverage: [];
  latency_ms: number;
}

export type CheckDecision = RecordedCheck | AdvisoryCheck | FailOpenCheck;

export interface FailOpenEvent {
  attempt_id: string;
  cart_hash: string;
  receipt_id: string;
  idempotency_key: string;
  at: string;
}

export interface FailOpenQueue {
  entries: ReadonlyArray<Readonly<FailOpenEvent>>;
  dropped: number;
}

export interface Integrity {
  genesis_hash: string;
  sequence_no: number;
}

export interface MandateCreation {
  receipt_id: string;
  assurance: { level: "L0" | "L1" };
  no_turns_captured: boolean;
  integrity: Integrity;
}

type Scalar = string | number | boolean | null;
export type Comparison = Scalar | Scalar[] | Merchant | MerchantList | Quantity;
export type Reason = { rule_id: string; message: string; expected?: Comparison; actual?: Comparison };
export type Coverage = { constraint_id: string; result: "pass" | "mismatch" | "unknown" };

export type ReceiptDecision = {
  attempt_id: string;
  cart_hash: string;
  latency_ms: number;
  recorded: true;
  missing_check_detected?: boolean;
  warnings?: { code: "constraint_unverifiable"; constraint: string; message: string }[];
} & (
  | Omit<ShadowDecision, "attempt_id" | "cart_hash" | "latency_ms">
  | {
      check_status: "evaluated";
      mode: "enforce";
      policy_version: string;
      decision: "allow" | "confirm" | "block";
      fail_open: false;
      reasons: Reason[];
      coverage: Coverage[];
    }
  | Omit<FailOpenCheck, "attempt_id" | "cart_hash" | "latency_ms" | "recorded">
) & ({ standing_mandate_version: number; slot_or_trigger_ref: string }
  | { standing_mandate_version?: never; slot_or_trigger_ref?: never });

export interface ReceiptAttempt {
  attempt_id: string;
  authorization_id: string;
  standing_mandate_version?: number;
  slot_or_trigger_ref?: string;
  cart_hash: string;
  currency: string;
  amount_minor: number;
  state: "reserved" | "uncertain" | "committed" | "released";
  order_ref?: string;
  counters: { limit_id: string; reserved: number; spent: number; remaining: number }[];
  occurred_at: string;
}

export interface Receipt {
  receipt_id: string;
  created_at: string;
  assurance: { level: "L0" | "L1" | "L2" | "L3" | "L4"; scope?: "M" | "C" };
  assurance_flags: ("l1_under_floor" | "l2_over_cap" | "step_up_required" | "out_of_bounds" | "mandate_changed")[];
  no_turns_captured: boolean;
  intent_mandate: ReceiptIntent | null;
  decision: ReceiptDecision | null;
  attempts: ReceiptAttempt[];
  integrity: Integrity & { head_event_hash: string };
}

export interface RequestConfirmationRequest {
  receipt_id: string;
  attempt_id: string;
  cart_mandate: CartMandate;
  card_surface: "mcp_ui" | "sdk_component" | "hosted_link";
}

export type ConfirmationAction = "approve" | "approve_anyway" | "buy_once" | "fix" | "edit" | "cancel";

export interface ConfirmationSession {
  confirmation_id: string;
  canonical_payload_hash: string;
  displayed_text_hash: string;
  locale: string;
  expires_at: string;
  actions: ConfirmationAction[];
}

export interface WriteOptions {
  idempotencyKey?: string;
}

export interface ClientOptions {
  apiKey: string;
  baseUrl: string;
  checkTimeoutMs?: number;
  onFailOpen?: (event: Readonly<FailOpenEvent>) => void | Promise<void>;
}

export interface NotaryClient {
  openNoticeSession(input: OpenNoticeSessionRequest, options?: WriteOptions): Promise<NoticeSession>;
  createMandate(input: CreateMandateRequest, options?: WriteOptions): Promise<MandateCreation>;
  getReceipt(receiptId: string): Promise<Receipt>;
  check(input: CheckRequest, options?: WriteOptions): Promise<CheckDecision>;
  requestConfirmation(input: RequestConfirmationRequest, options?: WriteOptions): Promise<ConfirmationSession>;
  getFailOpenQueue(): FailOpenQueue;
}
