// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyEvidence } from "@notary/verifier";
import { cases, syntheticProof } from "./fixtures.mjs";

const cli = fileURLToPath(new URL("../bin/notary-verifier.mjs", import.meta.url));
const networkGuard = new URL("deny-network.mjs", import.meta.url);
const vectors = [...cases()];

function scratch(t) {
  const path = mkdtempSync(join(tmpdir(), "notary-verifier-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return (name, value) => {
    const file = join(path, name);
    writeFileSync(file, JSON.stringify(value));
    return file;
  };
}

function run(...args) {
  const result = spawnSync(process.execPath, ["--import", networkGuard.href, cli, ...args], {
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

function command(t, vector) {
  const write = scratch(t);
  const { evidence, recipient, keys } = vector;
  const evidenceFile = write("evidence.json", evidence);
  const keysFile = write("keys.json", keys);
  const argv = [evidenceFile, "--keys", keysFile, "--recipient-id", recipient.recipient_id, "--role", recipient.role];
  return { argv, write };
}

test("CLI verifies current and legacy evidence with network APIs blocked and JSON matching the library", async (t) => {
  for (const vector of vectors.filter(({ name, role }) => name === "positive" && role === "merchant")) {
    const { argv } = command(t, vector);
    const { evidence, recipient, keys, options } = vector;
    const result = run(...argv, "--case-id", options.case_id, "--head-event-hash", options.head_event_hash, "--json");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), await verifyEvidence(evidence, recipient, keys, options));
  }
});

test("CLI exits one for readable evidence that fails verification", async (t) => {
  const vector = vectors.find(({ name }) => name === "tampered_content");
  const { argv } = command(t, vector);
  const result = run(...argv, "--json");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), await verifyEvidence(vector.evidence, vector.recipient, vector.keys));
});

test("CLI verifies a local checkpoint proof with the same result as the library", async (t) => {
  const { evidence, keys, options, proof, recipient } = syntheticProof();
  const { argv, write } = command(t, { evidence, keys, recipient });
  const result = run(...argv, "--case-id", options.case_id, "--head-event-hash", options.head_event_hash,
    "--checkpoint-proof", write("proof.json", proof), "--json");
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.checks.checkpoint_inclusion, "ok");
  assert.deepEqual(parsed, await verifyEvidence(evidence, recipient, keys, { ...options, checkpoint_proof: proof }));
});

test("CLI exits two for usage errors and unreadable JSON with no raw input in diagnostics", (t) => {
  const { argv, write } = command(t, vectors[0]);
  const missing = `${argv[0]}.missing`;
  const malformed = write("malformed.json", null);
  const proof = write("proof.json", {});
  writeFileSync(malformed, '{"sensitive-input":');
  for (const args of [[], [...argv, "--unknown"], [...argv, "--keys", missing],
    [missing, ...argv.slice(1)], [malformed, ...argv.slice(1)], [...argv, "--checkpoint-proof", proof]]) {
    const result = run(...args, "--json");
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.length > 0);
    assert.doesNotMatch(result.stderr, /sensitive-input|evidence\.json\.missing/);
  }
});

test("network guard fails on a network API call even if the caller catches the exception", () => {
  const result = spawnSync(process.execPath, ["--import", networkGuard.href, "--eval",
    "try { fetch('http://127.0.0.1'); } catch {}"], { encoding: "utf8", timeout: 10_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 99, result.stderr);
});
