<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/notary-lockup-dark.svg">
  <img src="docs/brand/notary-lockup.svg" alt="Notary">
</picture>

# @notary/sdk

A React 19 host component for a separately served confirmation frame. This package contains only the host. **No production frame service is available.**

See the [Notary brand assets and usage guide](docs/brand/README.md) for logo and icon files.

## Development

Use Node.js 24 (`.nvmrc`) and pnpm 12.29.0 (`packageManager`) for development, builds, and tests. Browser applications using the SDK have no minimum Node.js version requirement.

```sh
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

## Versioning

The SDK follows Semantic Versioning (SemVer) independently of the frame protocol (`notary.elements.v1`). The current development version is `0.0.0`. The proposed first preview is `0.1.0`. Before `1.0.0`, breaking changes increment the minor version and backward-compatible fixes increment the patch version.

## Usage

```tsx
import { NotaryCard } from "@notary/sdk";

<NotaryCard id="cnf_91" appearance={{ theme: "light", radius: 12 }} />
```

For local development, serve the host at `http://127.0.0.1:4173` and a compatible frame at `http://127.0.0.1:4174/frame.html`. The component reads the host origin from the browser. The default `frameOrigin` is `http://127.0.0.1:4174`.

### Trusted origins

Set `frameOrigin` independently on each card from trusted application configuration. The frame receives the confirmation ID, so never take this value from user input, query parameters or messages. This example assumes a second local frame server on port 4200 configured to accept the exact host origin.

```tsx
<NotaryCard id="cnf_92" frameOrigin="http://127.0.0.1:4200" />
```

Use distinct, exact browser origins with HTTPS. HTTP is allowed only on loopback. A non-loopback host must provide a non-loopback HTTPS frame origin. Supply the serialized origin only, without credentials, path, trailing slash, query, fragment, wildcard or default port. The host appends `/frame.html`. Invalid options and origin pairs throw. Server rendering emits no iframe, so there is no request until the browser validates the pair.

The iframe uses `sandbox="allow-scripts allow-same-origin"` and `referrerPolicy="no-referrer"`. It grants no passkey permissions. Keep passkey flows on a separate top-level page. The component ignores extra props, including iframe attributes and event handlers.

### ID and appearance

The ID accepts 1–100 ASCII letters, digits, underscores or hyphens. Changing the ID or frame origin creates a new iframe. Updating only `appearance` reuses the current frame.

Optional appearance tokens include `theme` (light, paper or dark), `fontFamily` (system-ui, Arial or Georgia), and integer `radius` from 0 through 16. The `surface` and `border` tokens accept six-digit hex colors with a leading `#`. Text must retain at least 4.5:1 contrast and borders at least 3:1. Unsafe tokens fall back independently. The frame controls wording, disclosures, layout and actions.

### Messages and events

Each `postMessage` uses an exact target origin and includes `version: "notary.elements.v1"` and a `type`. Both ends must validate the exact sender origin, source window, version and message shape.

| Direction | Type | Remaining fields |
| --- | --- | --- |
| Host to frame | `init` | `confirmationId` and sanitized `appearance` |
| Frame to host | `resize` | `height` in integer pixels from 44 through 4096 |
| Frame to host | `action` | An allowed `name` |

Listen on the embedding container for the bubbling `notary-action` event. Its `detail` is just an action name (`approve`, `approve_anyway`, `edit`, `cancel`, `fix`, `retry`, `new_limits`, `passkey` or `export`). **Never use a browser message or event as proof of approval or authority to act.**

## Server-side API client

`@notary/sdk/client` wraps five API routes and has no runtime dependencies.
Keep the API key in server configuration. This preview accepts synthetic
`nt_test_` keys only. Use a trusted HTTPS base URL or HTTP on loopback.
The client refuses redirects.

Use Node.js 24 for the client and development. After installing dependencies,
run both builds before packing the SDK. The root build emits the card host,
and the explicit client build emits the server subpath.

```sh
pnpm build
pnpm exec tsc -p src/client/tsconfig.json
pnpm pack
```

```ts
import { createClient } from "@notary/sdk/client";

const client = createClient({
  apiKey: process.env.NOTARY_API_KEY!,
  baseUrl: "http://127.0.0.1:4100",
});

const notice = await client.openNoticeSession({ principal_id: "sample-principal" });
```

| Method | Route |
| --- | --- |
| `openNoticeSession` | `POST /v1/notices/session` |
| `createMandate` | `POST /v1/mandates` |
| `getReceipt` | `GET /v1/receipts/{id}` |
| `check` | `POST /v1/checks` |
| `requestConfirmation` | `POST /v1/confirmations` |

Notice acknowledgment and confirmation taps happen on the card surface.
Standing-mandate and evidence routes are unavailable in this preview.

### Capture, retries, and check results

- Include only relevant user turns. The client sends an empty turn list
  unless `notice_ack_id` is a well-formed version 4 UUID. It redacts common
  emails, phone numbers, street addresses, SSNs, and card-like values before
  sending acknowledged turns. Names, obfuscated identifiers, and unusual
  formats may survive. Treat redacted turns as sensitive.
- Writes generate one idempotency key per call. For a caller-managed retry,
  supply a UUID or ULID in `{ idempotencyKey }` and reuse it with the exact
  same request. Calls other than `check` have a 10-second timeout and throw
  `NotaryError` with a `status` and `code`. Status `0` means no HTTP status
  was available.
- `check` makes one attempt with a 300 ms default deadline. A timeout,
  network failure, 429, or general 5xx yields a local `fail_open: true`,
  `recorded: false` result. A malformed success, other 4xx, or
  `kms_unavailable` throws. The timed-out server write may still complete.
- The default check never requests an unsigned server advisory. Supply
  `advisory_fallback: true` on a call to opt in. A returned server advisory
  has `not_recorded: true`. A shadow decision, an advisory, and a local
  fail-open result each grant zero approval.
- `getFailOpenQueue()` returns a snapshot of the newest 1,000 fail-open
  events and the count of older entries dropped. `onFailOpen` optionally
  receives each event. The queue exists only in the client process.

See the [local quickstart](examples/quickstart/README.md) to open a notice
session, create a structured mandate, check a cart, and read the receipt
against a synthetic loopback API.
