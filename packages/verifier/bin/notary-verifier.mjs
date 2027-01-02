#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { verifyEvidence } from "../dist/index.js";

const usage = `Usage: notary-verifier <evidence.json> --keys <keys.json> --recipient-id <id>
  --role <owner|merchant|issuer> [--case-id <id>] [--head-event-hash <hash>]
  [--checkpoint-proof <proof.json>] [--json]

Checkpoint verification requires both --case-id and --head-event-hash.`;

async function readJson(path) {
  const data = await readFile(path);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data));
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
    console.log(result.verdict + (result.shape ? ` (${result.shape})` : ""));
    for (const [name, status] of Object.entries(result.checks)) console.log(`${name}: ${status}`);
  }
  return result.verdict === "verified" ? 0 : 1;
}

process.exitCode = await run();
