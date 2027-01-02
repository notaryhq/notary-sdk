# @notary/verifier

Verify a signed Notary evidence file locally with Node.js 24 or another runtime that provides Web Crypto with Ed25519 support. The verifier has no runtime dependencies and makes no network requests.

```sh
notary-verifier evidence.json --keys trusted-keys.json \
  --recipient-id my-recipient --role merchant --json
```

```ts
import { verifyEvidence } from "@notary/verifier";

const result = await verifyEvidence(evidence, { recipient_id: "my-recipient", role: "merchant" }, keys, {
  case_id: trustedCaseId,
  head_event_hash: trustedHead,
});
```

Supply the original current or legacy signed evidence object as JSON and your own key history as a JSON object of the form `{"keys":[...]}`. Entries are public JWKs with a `kid`. Key history can specify `role`, `status`, `revoked_at`, `valid_from`, and `valid_until`. A key with a validity window must cover the signing instant. This evidence format uses EdDSA signatures with `dev-` key IDs. Include trusted checkpoint signing keys when using a proof.

For a relying-party check, supply both the trusted case ID and the trusted current head event hash from your independent records. In the CLI, use `--case-id` and `--head-event-hash`. Each flag compares its signed value independently. The CLI also requires both flags when you supply `--checkpoint-proof`. The proof file has `checkpoints`, the signed chain beginning with its first link, and `inclusion`, which contains `checkpoint_hash`, `leaf_index`, and `path`. In the library, pass the decoded proof as `checkpoint_proof` in the options object. Successful inclusion establishes membership in a locally supplied signed checkpoint.

The JSON result reports `verdict`, `shape`, `evidence_id`, `evidence_hash`, and `checks`. Each check is `ok`, `failed`, or `not_checked`. On a failed verdict, treat the reported identifiers as untrusted. On invalid structure, the shape and identifiers are `null`. The hash and signature checks are separate. A signature can authenticate the declared hash while the contents fail to match it. Receipt hash chain and approval cart binding stay `not_checked` because they need a receipt export. Verification against the supplied records establishes only the checks listed as `ok` and grants no purchase approval.

The text report prints `evidence_id` and `evidence_hash` for both shapes and marks failed reports as untrusted. The CLI exits `0` for verified evidence, `1` for failed verification, and `2` for invalid arguments or unreadable inputs. It accepts UTF-8 JSON files with unique member names in each object. Invalid UTF-8 or JSON, including repeated names, exits `2`. Pass `--json` for the same result as the library.
