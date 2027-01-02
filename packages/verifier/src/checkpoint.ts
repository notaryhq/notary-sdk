// SPDX-License-Identifier: Apache-2.0

import { digestBytes, isHash, sha256, signedInstant, utf8, verifySignature, type KeyIndex } from "./crypto.js";
import { canonicalJson, record } from "./json.js";

export type CheckpointProof = {
  checkpoints: readonly {
    checkpoint_id: string;
    tree_size: number;
    root_hash: string;
    prev_checkpoint_hash: string;
    checkpoint_hash: string;
    signature_jws: string;
    published_at: string;
    metadata_signature_jws: string;
  }[];
  inclusion: { checkpoint_hash: string; leaf_index: number; path: readonly string[] };
};

const genesisLink = `sha256:${"0".repeat(64)}`;
const leafPrefix = Uint8Array.of(0);
const nodePrefix = Uint8Array.of(1);

async function verifyPath(head: string, index: unknown, size: number, path: unknown[], root: string) {
  if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || index >= size) return false;
  let position = index;
  let last = size - 1;
  let node = await sha256(leafPrefix, digestBytes(head));
  // The right edge of an incomplete tree can skip levels without a sibling.
  for (const sibling of path) {
    if (!isHash(sibling) || last === 0) return false;
    if (position % 2 === 1 || position === last) {
      node = await sha256(nodePrefix, digestBytes(sibling), digestBytes(node));
      while (position > 0 && position % 2 === 0) {
        position /= 2;
        last = Math.floor(last / 2);
      }
    } else {
      node = await sha256(nodePrefix, digestBytes(node), digestBytes(sibling));
    }
    position = Math.floor(position / 2);
    last = Math.floor(last / 2);
  }
  return last === 0 && node === root;
}

export async function verifyCheckpointProof(input: unknown, head: string, keys: KeyIndex | undefined): Promise<boolean> {
  const proof = record(input);
  const inclusion = record(proof?.inclusion);
  if (!Array.isArray(proof?.checkpoints) || !Array.isArray(inclusion?.path)) return false;

  let previous = genesisLink;
  let target: { size: number; root: string } | undefined;
  for (const input of proof.checkpoints) {
    const link = record(input);
    if (!link) return false;
    const { checkpoint_id, checkpoint_hash, root_hash, tree_size, published_at, signature_jws,
      metadata_signature_jws, prev_checkpoint_hash } = link;
    const instant = signedInstant(published_at);
    if (!isHash(checkpoint_hash) || !isHash(root_hash) || prev_checkpoint_hash !== previous ||
      checkpoint_id !== `cp_${checkpoint_hash.slice(7)}` || typeof tree_size !== "number" ||
      !Number.isSafeInteger(tree_size) || tree_size < 1 || instant === undefined ||
      typeof signature_jws !== "string" || typeof metadata_signature_jws !== "string" ||
      metadata_signature_jws.split(".", 1)[0] !== signature_jws.split(".", 1)[0]) return false;

    const linkDigest = await sha256(utf8("notary.v1.checkpoint\0"), digestBytes(previous), leafPrefix, digestBytes(root_hash));
    if (linkDigest !== checkpoint_hash) return false;
    const metadata = await sha256(utf8(canonicalJson({ checkpoint_id, checkpoint_hash, tree_size, published_at })));
    if (!await verifySignature(checkpoint_hash, signature_jws, keys, instant, false) ||
      !await verifySignature(metadata, metadata_signature_jws, keys, instant, false)) return false;

    if (!target && checkpoint_hash === inclusion.checkpoint_hash) target = { size: tree_size, root: root_hash };
    previous = checkpoint_hash;
  }

  return target !== undefined && verifyPath(head, inclusion.leaf_index, target.size, inclusion.path, target.root);
}
