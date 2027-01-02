// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { verifyEvidence } from "@notary/verifier";
import { canonicalJson } from "../dist/json.js";
import { cases, readVector, syntheticProof, vectorDirectory } from "./fixtures.mjs";

test("every copied vector matches the SHA-256 recorded in SOURCES.md", () => {
  const files = ["recipient-evidence.json", "recipient-evidence-packs.json", "jcs.json"];
  assert.deepEqual(readdirSync(vectorDirectory).sort(), ["SOURCES.md", ...files].sort());
  const sources = readFileSync(new URL("SOURCES.md", vectorDirectory), "utf8");
  const rows = [...sources.matchAll(/^\| `([^`]+)` \| `([^`]+)` \| `([a-f0-9]{64})` \|$/gm)];
  assert.deepEqual(rows.map(([, file]) => file), files);
  for (const [, file, source, sha256] of rows) {
    assert.equal(source.split("/").pop(), file);
    const bytes = readFileSync(new URL(file, vectorDirectory));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, file);
  }
});

test("canonical JSON matches frozen binary64 and member-order examples", () => {
  const { numbers, sortedKeys } = readVector("jcs.json");
  for (const [bits, expected] of numbers) assert.equal(canonicalJson(Buffer.from(bits, "hex").readDoubleBE()), expected);
  const entries = sortedKeys.map((key, index) => [key, index]);
  const object = Object.fromEntries(entries.toReversed());
  const members = entries.map(([key, index]) => `${JSON.stringify(key)}:${index}`);
  assert.equal(canonicalJson({ nested: object }), `{"nested":{${members.join(",")}}}`);
});

const vectors = [...cases()];
const sample = vectors[0];

for (const testCase of vectors) {
  const { shape, name, role, evidence, recipient, keys, options, expected, expectedRelyingParty } = testCase;
  test(`${shape} ${role} ${name} matches both reference verdicts`, async () => {
    const result = await verifyEvidence(evidence, recipient, keys);
    assert.equal(result.verdict, expected ? "verified" : "failed");
    assert.equal(result.checks.case_binding, "not_checked");
    assert.equal(result.checks.head_binding, "not_checked");

    const bound = await verifyEvidence(evidence, recipient, keys, options);
    assert.equal(bound.verdict, expectedRelyingParty ? "verified" : "failed");
    assert.equal(bound.checks.hash_chain, "not_checked");
    assert.equal(bound.checks.approval_cart_binding, "not_checked");
    assert.equal(bound.checks.checkpoint_inclusion, "not_checked");
    if (name === "positive") {
      assert.equal(bound.shape, shape);
      assert.equal(bound.evidence_id, evidence.envelope.evidence_id ?? evidence.envelope.pack_id);
      assert.equal(bound.evidence_hash, evidence.evidence_hash ?? evidence.pack_hash);
      for (const field of ["shape", "canonical_hash", "signature", "recipient_binding", "case_binding", "head_binding"]) {
        assert.equal(bound.checks[field], "ok");
      }
    } else if (name === "wrong_recipient") {
      assert.equal(bound.checks.recipient_binding, "failed");
      assert.equal(bound.checks.signature, "ok");
    } else if (name === "tampered_content") {
      assert.equal(bound.checks.canonical_hash, "failed");
      assert.equal(bound.checks.signature, "ok");
    } else {
      assert.equal(bound.checks.shape, "failed");
      assert.equal(bound.shape, null);
      assert.equal(bound.evidence_id, null);
      assert.equal(bound.evidence_hash, null);
      assert.equal(bound.checks.signature, "not_checked");
    }
  });
}

test("valid optional bindings are independent and malformed expectations fail closed", async () => {
  const { evidence, keys, options, recipient } = sample;
  for (const [field, status, other] of [["case_id", "case_binding", "head_binding"],
    ["head_event_hash", "head_binding", "case_binding"]]) {
    const matching = await verifyEvidence(evidence, recipient, keys, { [field]: options[field] });
    assert.equal(matching.verdict, "verified");
    assert.equal(matching.checks[status], "ok");
    assert.equal(matching.checks[other], "not_checked");
    const wrong = await verifyEvidence(evidence, recipient, keys, { [field]: "unknown" });
    assert.equal(wrong.verdict, "failed");
    assert.equal(wrong.checks[status], "failed");
  }
});

test("key history uses the issued instant and fails closed on invalid trust records", async () => {
  const { evidence, keys: { keys: [jwk] }, recipient } = sample;
  const issued = evidence.envelope.issued_at;
  const verify = (keys) => verifyEvidence(evidence, recipient, { keys });
  assert.equal((await verify([{ ...jwk, status: "retired", valid_from: issued }])).verdict, "verified");
  for (const keys of [[], [jwk, jwk], [jwk, { ...jwk, kid: "dev-other" }],
    [{ ...jwk, status: "revoked" }], [{ ...jwk, role: "agent" }],
    [{ ...jwk, revoked_at: issued }], [{ ...jwk, valid_until: issued }], [{ ...jwk, valid_from: "invalid" }]]) {
    const result = await verify(keys);
    assert.equal(result.verdict, "failed");
    assert.equal(result.checks.canonical_hash, "ok");
    assert.equal(result.checks.signature, "failed");
  }
});

test("non-JSON and non-evidence input fails closed", async () => {
  const { keys, recipient } = sample;
  const circular = {};
  circular.self = circular;
  const getter = { get envelope() { throw new Error("Expected data property"); } };
  for (const value of [null, [], {}, "\uD800", { amount_minor: 2.5 }, circular, getter]) {
    assert.equal((await verifyEvidence(value, recipient, keys)).checks.shape, "failed");
  }
});

test("a supplied proof verifies its signed chain and inclusion at the expected head", async () => {
  const { evidence, keys, options, proof, recipient } = syntheticProof();
  const verify = (proof, bindings = options, trustedKeys = keys) =>
    verifyEvidence(evidence, recipient, trustedKeys, { ...bindings, checkpoint_proof: proof });
  const verified = await verify(proof);
  assert.equal(verified.verdict, "verified");
  assert.equal(verified.checks.checkpoint_inclusion, "ok");
  assert.equal(verified.checks.hash_chain, "not_checked");

  for (const invalidProof of [null, { checkpoints: [] },
    { ...proof, checkpoints: proof.checkpoints.slice(1) },
    { ...proof, inclusion: { ...proof.inclusion, path: [] } },
    { ...proof, inclusion: { ...proof.inclusion, leaf_index: 0 } },
    { ...proof, checkpoints: [proof.checkpoints[0], { ...proof.checkpoints[1], tree_size: 4 }] }]) {
    const result = await verify(invalidProof);
    assert.equal(result.verdict, "failed");
    assert.equal(result.checks.checkpoint_inclusion, "failed");
  }
  for (const result of [await verify(proof, {}), await verify(proof, { ...options, case_id: "other-case" }),
    await verify(proof, options, sample.keys)]) {
    assert.equal(result.verdict, "failed");
    assert.equal(result.checks.checkpoint_inclusion, "failed");
  }
});
