# TypeScript client quickstart

Use Node.js 24, pnpm 12.29.0, PostgreSQL 16, and an existing local checkout of
the synthetic Core API. Have the pnpm dependencies for both checkouts in the
local store. Set `PG_BIN` to the PostgreSQL 16 binary directory if its tools
are outside your PATH.

From the SDK checkout, run:

```sh
node examples/quickstart/run.mjs "/path/to/local/core"
```

The command uses offline installs, builds the client and the local API,
starts a disposable PostgreSQL cluster on a private Unix socket, and serves
the HTTP API on an ephemeral port on `127.0.0.1`. It generates a throwaway
test key in memory, opens a notice session, creates a structured-only
mandate, checks a sample cart, and reads the receipt before closing both
servers. It reports each completed step without printing credentials or
turns.

Database setup runs the supplied checkout's synthetic integration suites
in order. The offline payment rehearsal prepares a login used by the
checkpoint suite, followed by the vault and webhook suites. The SDK applies
the checkout's existing migration 008 before running the notices, mandates,
and confirmations suites.
These suites add setup time. The command checks each setup step and uses
four distinct restricted logins for the API. The initial integration step
must create exactly one eligible login ending in `_runtime`. The notices,
mandates, and confirmations steps must each create exactly one ending in
`_writer`. A missing, ambiguous, or elevated login stops the run.

This flow uses a record of the agent's structured input and a signed
shadow check. It captures no turns, records no human approval, and makes
no purchase. It has no hosted service dependency.

To run the clean local CI checks, start with clean SDK and Core checkouts
and the same offline dependency store:

```sh
node test/client/local-ci.mjs "/path/to/local/core"
```

The command discards the quickstart's generated output, builds the host and
client separately, and imports the extracted package from a separate consumer.
It also verifies all
five API methods, the shared cart hashes, and the exact SHA-256 of the local
`openapi:mandates-and-confirmations` output against the reviewed contract.
