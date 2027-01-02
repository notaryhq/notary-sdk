#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

import { parseArgs } from "node:util";
import { verifyEvidence } from "../dist/index.js";
import { readJson } from "./read-json.mjs";

const usage = `Usage: notary-verifier <evidence.json> --keys <keys.json> --recipient-id <id>
  --role <owner|merchant|issuer> [--case-id <id>] [--head-event-hash <hash>]
  [--checkpoint-proof <proof.json>] [--json]

Checkpoint verification requires both --case-id and --head-event-hash.`;

function terminalJson(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

async function run() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        keys: { type: "string" },
        "recipient-id": { type: "string" },
        role: { type: "string" },
        "case-id": { type: "string" },
        "head-event-hash": { type: "string" },
        "checkpoint-proof": { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      tokens: true,
    });
    const names = args.tokens.filter((token) => token.kind === "option").map((token) => token.name);
    if (new Set(names).size !== names.length) throw new Error("Repeated option");
  } catch {
    console.error(usage);
    return 2;
  }

  const { values, positionals } = args;
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const { keys: keysPath, "recipient-id": recipient_id, role, "case-id": case_id,
    "head-event-hash": head_event_hash, "checkpoint-proof": proofPath } = values;
  if (positionals.length !== 1 || !keysPath || !recipient_id?.trim() ||
    !["owner", "merchant", "issuer"].includes(role) ||
    (proofPath !== undefined && (!proofPath || case_id === undefined || head_event_hash === undefined))) {
    console.error(usage);
    return 2;
  }

  let evidence, keys, proof;
  try {
    [evidence, keys, proof] = await Promise.all([
      readJson(positionals[0]),
      readJson(keysPath),
      proofPath === undefined ? undefined : readJson(proofPath),
    ]);
  } catch {
    console.error("Could not read or parse a local JSON input.");
    return 2;
  }

  const result = await verifyEvidence(evidence, { recipient_id, role }, keys, {
    case_id, head_event_hash, checkpoint_proof: proof,
  });
  if (values.json) {
    console.log(JSON.stringify(result));
  } else {
    const shape = result.shape ? ` (${result.shape})` : "";
    const trust = result.verdict === "failed" ? " [untrusted]" : "";
    console.log(`${result.verdict}${shape}${trust}`);
    console.log(`evidence_id: ${terminalJson(result.evidence_id)}`);
    console.log(`evidence_hash: ${terminalJson(result.evidence_hash)}`);
    for (const [name, status] of Object.entries(result.checks)) console.log(`${name}: ${status}`);
  }
  return result.verdict === "verified" ? 0 : 1;
}

process.exitCode = await run();
