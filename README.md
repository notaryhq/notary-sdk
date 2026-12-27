# @notary/sdk

A React 19 host component for a separately served local frame. Browser applications using the SDK have no minimum Node.js version requirement.

## Development

Use Node.js 24 and pnpm 12 for development, builds, and tests. With nvm, run `nvm use` in the repository root to select the version in `.nvmrc`.

```sh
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

Serve the host at http://127.0.0.1:4173. The component needs a compatible frame service at http://127.0.0.1:4174/frame.html to display content. That service is external to this package. Both origins are fixed for local development.

The ID accepts 1–100 ASCII letters, digits, underscores or hyphens. Optional appearance accepts light, paper or dark, a fontFamily of system-ui, Arial or Georgia and an integer radius from 0 through 16. Optional surface and border accept six-digit hex colors subject to contrast checks against the palette. Unsafe tokens fall back independently. Invalid IDs throw.

Every postMessage uses version `notary.elements.v1` and a type. The host sends `init` with confirmationId and appearance. The frame returns `resize` with height (44–4096 integer pixels) or `action` with name. Validate both origin and source. Listen for the bubbling `notary-action` event on the embedding container. Its detail is an informational action name only. Never authorize a transaction from a browser message.
