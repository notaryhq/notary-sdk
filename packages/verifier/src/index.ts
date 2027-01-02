// SPDX-License-Identifier: Apache-2.0

import { verifyCheckpointProof, type CheckpointProof } from "./checkpoint.js";
import { indexKeys, isHash, sha256, signedInstant, utf8, verifySignature } from "./crypto.js";
import { canonicalJson, hasKeys, record, snapshot } from "./json.js";

export type { CheckpointProof } from "./checkpoint.js";
export type { KeyHistory, PublicKey } from "./crypto.js";

export type EvidenceRole = "owner" | "merchant" | "issuer";
export type EvidenceRecipient = { recipient_id: string; role: EvidenceRole };
export type VerificationOptions = {
  case_id?: string;
  head_event_hash?: string;
  checkpoint_proof?: CheckpointProof;
};

export type CheckStatus = "ok" | "failed" | "not_checked";
export type EvidenceShape = "current" | "legacy";

export type VerificationResult = {
  verdict: "verified" | "failed";
  shape: EvidenceShape | null;
  evidence_id: string | null;
  evidence_hash: string | null;
  checks: Record<
    "shape" | "canonical_hash" | "signature" | "recipient_binding" | "case_binding" | "head_binding" |
    "checkpoint_inclusion" | "hash_chain" | "approval_cart_binding",
    CheckStatus
  >;
};

const versions = {
  current: { id: "evidence_id", hash: "evidence_hash" },
  legacy: { id: "pack_id", hash: "pack_hash" },
} as const;

const envelopeFields = [
  "domain", "customer_id", "receipt_id", "case_id", "recipient_id", "role", "head_event_hash",
  "mapping_version", "issued_at", "content",
];

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length !== 0;
}

function isRole(role: unknown): role is EvidenceRole {
  return role === "owner" || role === "merchant" || role === "issuer";
}

function issuedInstant(value: unknown): number | undefined {
  const instant = signedInstant(value);
  if (instant === undefined || typeof value !== "string") return undefined;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const endOfMonth = new Date(0);
  endOfMonth.setUTCFullYear(year, month, 0);
  return day >= 1 && day <= endOfMonth.getUTCDate() ? instant : undefined;
}

function readEvidence(input: unknown) {
  const value = record(snapshot(input));
  const envelope = record(value?.envelope);
  if (!value || !envelope) return undefined;
  const shape = (Object.keys(versions) as EvidenceShape[]).find((name) => {
    const { id, hash } = versions[name];
    return hasKeys(value, ["envelope", hash, "signature_jws"]) && hasKeys(envelope, [...envelopeFields, id]);
  });
  if (!shape) return undefined;

  const evidenceId = envelope[versions[shape].id];
  const evidenceHash = value[versions[shape].hash];
  const signature = value.signature_jws;
  const instant = issuedInstant(envelope.issued_at);
  const content = record(envelope.content);
  const context = record(content?.context);
  const { recipient_id, role, case_id, head_event_hash } = envelope;
  if (envelope.domain !== "notary.v1.evidence" || envelope.mapping_version !== "map-v1" ||
    !nonempty(evidenceId) || !nonempty(envelope.customer_id) || !nonempty(envelope.receipt_id) ||
    !nonempty(case_id) || !nonempty(recipient_id) || !isRole(role) || !isHash(head_event_hash) ||
    instant === undefined || content?.mapping_version !== envelope.mapping_version ||
    context?.recipient !== role || context.case_id !== case_id || !nonempty(context.reason_code)) return undefined;

  return { shape, envelope, evidenceId, evidenceHash, signature, instant, recipient_id, role, case_id, head_event_hash };
}

function check(passes: boolean): "ok" | "failed" {
  return passes ? "ok" : "failed";
}

/** Verify signed evidence with the recipient's independently supplied records. */
export async function verifyEvidence(
  input: unknown,
  recipient: EvidenceRecipient,
  keys: unknown,
  options: VerificationOptions = {},
): Promise<VerificationResult> {
  const checks: VerificationResult["checks"] = {
    shape: "failed",
    canonical_hash: "not_checked",
    signature: "not_checked",
    recipient_binding: "not_checked",
    case_binding: "not_checked",
    head_binding: "not_checked",
    checkpoint_inclusion: "not_checked",
    hash_chain: "not_checked",
    approval_cart_binding: "not_checked",
  };
  const result: VerificationResult = { verdict: "failed", shape: null, evidence_id: null, evidence_hash: null, checks };

  try {
    const { case_id, head_event_hash, checkpoint_proof } = options;
    if (checkpoint_proof !== undefined && (case_id === undefined || head_event_hash === undefined)) {
      checks.checkpoint_inclusion = "failed";
    }
    const signed = readEvidence(input);
    if (!signed) return result;
    checks.shape = "ok";
    result.shape = signed.shape;
    result.evidence_id = signed.evidenceId;
    result.evidence_hash = isHash(signed.evidenceHash) ? signed.evidenceHash : null;

    const expected = record(recipient);
    checks.recipient_binding = check(expected?.recipient_id === signed.recipient_id && expected.role === signed.role);
    if (case_id !== undefined) checks.case_binding = check(nonempty(case_id) && case_id === signed.case_id);
    if (head_event_hash !== undefined) {
      checks.head_binding = check(isHash(head_event_hash) && head_event_hash === signed.head_event_hash);
    }

    // Capture all caller inputs before awaiting cryptographic operations.
    const publicKeys = indexKeys(keys);
    let proof: unknown;
    if (checkpoint_proof !== undefined) {
      checks.checkpoint_inclusion = "failed";
      if (checks.case_binding === "ok" && checks.head_binding === "ok") {
        try { proof = snapshot(checkpoint_proof); } catch { /* A supplied malformed proof fails. */ }
      }
    }

    const canonicalDigest = await sha256(utf8(canonicalJson(signed.envelope)));
    checks.canonical_hash = check(canonicalDigest === result.evidence_hash);
    checks.signature = check(result.evidence_hash !== null && typeof signed.signature === "string" &&
      await verifySignature(result.evidence_hash, signed.signature, publicKeys, signed.instant, true));
    if (proof !== undefined) {
      checks.checkpoint_inclusion = check(await verifyCheckpointProof(proof, signed.head_event_hash, publicKeys));
    }

    if (!Object.values(checks).includes("failed")) result.verdict = "verified";
  } catch {
    // Unserializable input or a runtime failure leaves the overall verdict failed.
  }
  return result;
}
