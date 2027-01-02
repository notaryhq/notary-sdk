// SPDX-License-Identifier: Apache-2.0

export const cart = {
  stage: "cart",
  mandate_id: "cart-demo",
  authorization_id: "authorization-demo",
  merchant: { id: "merchant-demo", domain: "shop.example.test" },
  items: [{ title: "Demo notebook", quantity: 2, unit_price_minor: 400 }],
  total_minor: 850,
  quoted_total: 850,
  shipping_minor: 50,
  currency: "USD",
  source_protocol: "notary",
  constraints: [],
};

export function mandate(extractedAt = new Date().toISOString()) {
  return {
    principal: { id: "principal-demo" },
    delegate: { id: "delegate-demo" },
    intent_mandate: {
      stage: "intent",
      mandate_id: "intent-demo",
      authorization_id: cart.authorization_id,
      currency: "USD",
      source_protocol: "notary",
      constraints: [],
    },
    derivation: {
      mandate_id: "intent-demo",
      model_id: "model-demo",
      model_version: "demo",
      prompt_config_hash: "sha256:" + "a".repeat(64),
      extracted_at: extractedAt,
      extractor: "agent",
    },
  };
}

export async function structuredFlow(client) {
  const request = mandate();
  const notice = await client.openNoticeSession({ principal_id: request.principal.id });
  if (!notice.session_id) throw new Error("Notice session is missing");
  const created = await client.createMandate(request);
  const check = await client.check({
    receipt_id: created.receipt_id,
    attempt_id: "attempt-demo",
    cart_mandate: cart,
  });
  const receipt = await client.getReceipt(created.receipt_id);
  if (
    !created.no_turns_captured || !check.recorded || check.mode !== "shadow"
    || !receipt.decision?.recorded || receipt.decision.cart_hash !== check.cart_hash
  ) throw new Error("Expected verified structured-only receipt and shadow check");
  return { created, check, receipt };
}
