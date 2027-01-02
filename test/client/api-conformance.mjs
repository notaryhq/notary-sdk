// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@notary/sdk/client";
import { BootstrapError } from "../../examples/quickstart/bootstrap.mjs";
import { openApiDocument, withLoopbackApi } from "../../examples/quickstart/local-api.mjs";
import { cart, structuredFlow } from "../../examples/quickstart/sample.mjs";

const checkout = process.argv[2];
const expectedOpenApi = "5294ead8907c889ad318beaf9b1b1f303d5d6d5aa3ba6a1289c756adce3eba06";
const caller = {
  "POST /v1/notices/session": "openNoticeSession",
  "POST /v1/mandates": "createMandate",
  "GET /v1/receipts/{id}": "getReceipt",
  "POST /v1/checks": "check",
  "POST /v1/confirmations": "requestConfirmation",
};
const card = new Set([
  "POST /v1/notices/acknowledge",
  "POST /v1/confirmations/{id}/approve",
  "POST /v1/confirmations/{id}/choices",
]);
const vectors = JSON.parse(readFileSync(new URL("./cart-vectors.json", import.meta.url), "utf8"));

try {
  const document = openApiDocument(checkout);
  const schema = JSON.parse(document);
  const operations = Object.entries(schema.paths).flatMap(([path, methods]) =>
    Object.keys(methods).filter((method) => /^(get|post|put|patch|delete)$/i.test(method))
      .map((method) => method.toUpperCase() + " " + path),
  );
  assert.deepEqual(new Set(operations), new Set([...Object.keys(caller), ...card]));
  const fingerprint = createHash("sha256").update(document).digest("hex");
  console.log("OpenAPI SHA-256 " + fingerprint);
  if (fingerprint !== expectedOpenApi) throw new Error("OpenAPI differs from the reviewed contract");

  await withLoopbackApi(checkout, async ({ baseUrl, apiKey }) => {
    const client = createClient({ baseUrl, apiKey });
    for (const name of Object.values(caller)) assert.equal(typeof client[name], "function");
    const { created } = await structuredFlow(client);
    const confirmation = await client.requestConfirmation({
      receipt_id: created.receipt_id,
      attempt_id: "attempt-demo",
      cart_mandate: cart,
      card_surface: "sdk_component",
    });
    assert.ok(confirmation.actions.length > 0);
    assert.equal(Object.hasOwn(confirmation, "token"), false);
    for (const [index, vector] of vectors.entries()) {
      const decision = await client.check({
        receipt_id: created.receipt_id,
        attempt_id: "cart-vector-" + index,
        cart_mandate: vector.cart,
      });
      assert.equal(decision.recorded, true);
      assert.equal(decision.cart_hash, vector.cart_hash);
    }
  });
  console.log("Core round-trips 5/5, shared cart hashes " + vectors.length + "/" + vectors.length);
  console.log("Standing-mandate routes absent; 3 card-only operations excluded.");
} catch (error) {
  console.error(error instanceof BootstrapError ? error.message : "Core conformance failed.");
  process.exitCode = 1;
}
