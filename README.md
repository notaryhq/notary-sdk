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

## License

The Notary SDK is licensed under the [Apache License 2.0](LICENSE).
