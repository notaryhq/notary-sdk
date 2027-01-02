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

test("CLI text normalizes evidence identifiers for both signed shapes", (t) => {
  for (const vector of vectors.filter(({ name, role }) => name === "positive" && role === "merchant")) {
    const { argv } = command(t, vector);
    const { evidence, shape } = vector;
    const result = run(...argv);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.split("\n");
    assert.equal(lines[0], `verified (${shape})`);
    assert.ok(lines.includes(`evidence_id: ${JSON.stringify(evidence.envelope.evidence_id ?? evidence.envelope.pack_id)}`));
    assert.ok(lines.includes(`evidence_hash: ${JSON.stringify(evidence.evidence_hash ?? evidence.pack_hash)}`));
    assert.doesNotMatch(result.stdout, /pack_(id|hash)|untrusted/);
  }
});

test("CLI text escapes untrusted evidence identifiers and prints unavailable identifiers", (t) => {
  const vector = structuredClone(vectors[0]);
  vector.evidence.envelope.evidence_id = 'synthetic-"\\\n\u001b\u009b\u2028\u202e';
  const { argv } = command(t, vector);
  const result = run(...argv);
  assert.equal(result.status, 1, result.stderr);
  const lines = result.stdout.split("\n");
  assert.match(lines[0], /failed.*untrusted/);
  assert.ok(lines.includes(String.raw`evidence_id: "synthetic-\"\\\n\u001b\u009b\u2028\u202e"`));
  assert.ok(lines.includes(`evidence_hash: ${JSON.stringify(vector.evidence.evidence_hash)}`));
  assert.doesNotMatch(result.stdout, /[\u001b\u009b\u2028\u202e]/u);

  writeFileSync(argv[0], "{}");
  const invalid = run(...argv);
  assert.equal(invalid.status, 1, invalid.stderr);
  const invalidLines = invalid.stdout.split("\n");
  assert.match(invalidLines[0], /failed.*untrusted/);
  assert.ok(invalidLines.includes("evidence_id: null"));
  assert.ok(invalidLines.includes("evidence_hash: null"));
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

test("CLI rejects duplicate JSON member names in each input, including escaped aliases", (t) => {
  const { evidence, keys, options, proof, recipient } = syntheticProof();
  const { argv, write } = command(t, { evidence, keys, recipient });
  const proofFile = write("proof.json", proof);
  const args = [...argv, "--case-id", options.case_id, "--head-event-hash", options.head_event_hash,
    "--checkpoint-proof", proofFile, "--json"];
  const replacements = [
    [argv[0], evidence, '"envelope":', '"envelope":"sensitive-input",'],
    [argv[0], evidence, '"reason_code":', String.raw`"reason\u005fcode":"sensitive-input",`],
    [argv[2], keys, '"kid":', String.raw`"k\u0069d":"sensitive-input",`],
    [proofFile, proof, '"leaf_index":', String.raw`"leaf_\u0069ndex":"sensitive-input",`],
  ];
  for (const [file, input, member, duplicate] of replacements) {
    const original = JSON.stringify(input);
    const ambiguous = original.replace(member, duplicate + member);
    assert.notEqual(ambiguous, original);
    assert.deepEqual(JSON.parse(ambiguous), input);
    writeFileSync(file, ambiguous);
    const result = run(...args);
    writeFileSync(file, original);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "Could not read or parse a local JSON input.\n");
  }
});

test("CLI rejects invalid UTF-8 in each input without reflecting file contents", (t) => {
  const { evidence, keys, options, proof, recipient } = syntheticProof();
  const { argv, write } = command(t, { evidence, keys, recipient });
  const proofFile = write("proof.json", proof);
  const args = [...argv, "--case-id", options.case_id, "--head-event-hash", options.head_event_hash,
    "--checkpoint-proof", proofFile, "--json"];
  const malformed = Buffer.concat([Buffer.from('{"sensitive-input":"'), Buffer.of(0x80), Buffer.from('"}')]);
  for (const [file, input] of [[argv[0], evidence], [argv[2], keys], [proofFile, proof]]) {
    writeFileSync(file, malformed);
    const result = run(...args);
    writeFileSync(file, JSON.stringify(input));
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "Could not read or parse a local JSON input.\n");
  }
});

test("network guard fails on a network API call even if the caller catches the exception", () => {
  const result = spawnSync(process.execPath, ["--import", networkGuard.href, "--eval",
    "try { fetch('http://127.0.0.1'); } catch {}"], { encoding: "utf8", timeout: 10_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 99, result.stderr);
});
