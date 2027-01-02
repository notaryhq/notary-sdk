// SPDX-License-Identifier: Apache-2.0

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";

export const vectorDirectory = new URL("../../../vectors/", import.meta.url);

export function readVector(name) {
  return JSON.parse(readFileSync(new URL(name, vectorDirectory), "utf8"));
}

const current = readVector("recipient-evidence.json");
const legacy = readVector("recipient-evidence-packs.json");

export function* cases() {
  for (const [shape, entries, keys] of [
    ["current", current.recipients, current.evidenceKeys],
    ["legacy", legacy.packs, legacy.packKeys],
  ]) {
    for (const entry of entries) {
      const { authorization: { recipient_id, role, case_id }, negatives } = entry;
      const evidence = entry.evidence ?? entry.pack;
      const recipient = { recipient_id, role };
      const options = { case_id, head_event_hash: evidence.envelope.head_event_hash };
      const context = { shape, evidence, recipient, keys, options, role };
      yield { ...context, name: "positive", expected: entry.verifies,
        expectedRelyingParty: entry.relying_party_verifies ?? entry.verifies };

      for (const [name, negative] of Object.entries(negatives)) {
        const negativeCase = { ...context, name, expected: negative.verifies,
          expectedRelyingParty: negative.relying_party_verifies ?? negative.verifies };
        if (name === "wrong_recipient") {
          yield { ...negativeCase, recipient: negative.expected };
        } else if (name === "tampered_content") {
          const tampered = structuredClone(evidence);
          tampered.envelope.content.context.reason_code = negative.reason_code;
          yield { ...negativeCase, evidence: tampered };
        } else {
          const { evidence_id, ...common } = evidence.envelope;
          yield {
            ...negativeCase,
            evidence: {
              envelope: { ...common, ...negative.envelope_fields },
              ...negative.outer_fields,
              signature_jws: negative.signature_jws,
            },
          };
        }
      }
    }
  }
}

const hash = (...parts) => `sha256:${createHash("sha256").update(Buffer.concat(parts)).digest("hex")}`;
const raw = (hash) => Buffer.from(hash.slice(7), "hex");

export function syntheticProof() {
  const { evidence, recipient, options, keys } = cases().next().value;
  const signer = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = { ...signer.publicKey.export({ format: "jwk" }), kid: "dev-local-checkpoint", alg: "ES256" };
  const header = Buffer.from(JSON.stringify({ alg: key.alg, kid: key.kid })).toString("base64url");
  const signed = (digest) => {
    const input = `${header}.${raw(digest).toString("base64url")}`;
    const signature = sign("SHA256", Buffer.from(input), { key: signer.privateKey, dsaEncoding: "ieee-p1363" });
    return `${input}.${signature.toString("base64url")}`;
  };
  const link = (prior, root, size) => {
    const checkpoint_hash = hash(Buffer.from("notary.v1.checkpoint\0"), raw(prior), Buffer.of(0), raw(root));
    const metadata = { checkpoint_hash, checkpoint_id: `cp_${checkpoint_hash.slice(7)}`,
      published_at: evidence.envelope.issued_at, tree_size: size };
    return { ...metadata, root_hash: root, prev_checkpoint_hash: prior, signature_jws: signed(checkpoint_hash),
      metadata_signature_jws: signed(hash(Buffer.from(JSON.stringify(metadata)))) };
  };
  const other = (name) => hash(Buffer.of(0), raw(hash(Buffer.from(name))));
  const left = other("earlier event one");
  const middle = other("earlier event two");
  const right = hash(Buffer.of(0), raw(options.head_event_hash));
  const first = link(`sha256:${"0".repeat(64)}`, left, 1);
  const sibling = hash(Buffer.of(1), raw(left), raw(middle));
  const second = link(first.checkpoint_hash, hash(Buffer.of(1), raw(sibling), raw(right)), 3);
  const proof = {
    checkpoints: [first, second],
    inclusion: { checkpoint_hash: second.checkpoint_hash, leaf_index: 2, path: [sibling] },
  };
  return { evidence, recipient, options, keys: { keys: [...keys.keys, key] }, proof };
}
