// SPDX-License-Identifier: Apache-2.0

import type { CartMandate, CreateMandateRequest } from "../../src/client/index.js";

export const receiptId = "01JGFJJZ00Y000000000000000";
export const attemptId = "sample-attempt";
export const hash = "sha256:" + "a".repeat(64);
export const at = "2027-01-02T12:00:00Z";
export const idem = "56482a7d-ce4c-4d59-8321-9170ca252224";
export const cart: CartMandate = {
  stage: "cart",
  mandate_id: "cart-sample",
  authorization_id: "authority-sample",
  merchant: { domain: "example.test" },
  items: [{ title: "Sample notebook", quantity: 2, unit_price_minor: 400 }],
  total_minor: 800,
  quoted_total: 800,
  currency: "USD",
  source_protocol: "notary",
  constraints: [],
};
export const mandate: CreateMandateRequest = {
  principal: { id: "principal-sample" },
  delegate: { id: "delegate-sample" },
  intent_mandate: {
    stage: "intent",
    mandate_id: "intent-sample",
    authorization_id: cart.authorization_id,
    currency: "USD",
    source_protocol: "notary",
    constraints: [],
  },
  derivation: {
    mandate_id: "intent-sample",
    model_id: "model-sample",
    model_version: "test",
    prompt_config_hash: hash,
    extracted_at: at,
    extractor: "agent",
  },
};
export const checkInput = { receipt_id: receiptId, attempt_id: attemptId, cart_mandate: cart };
export const creation = {
  receipt_id: receiptId,
  assurance: { level: "L0" },
  no_turns_captured: true,
  integrity: { genesis_hash: hash, sequence_no: 1 },
};
