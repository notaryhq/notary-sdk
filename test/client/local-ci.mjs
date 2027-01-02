// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const checkout = process.argv[2];
const dist = join(root, "dist");
const host = join(dist, "host.js");
const client = join(dist, "client", "index.js");
if (!checkout || process.argv.length !== 3) {
  console.error("Supply the local Core checkout as the only argument.");
  process.exitCode = 1;
} else if (lstatSync(dist, { throwIfNoEntry: false })) {
  console.error("Start clean local CI from an SDK checkout without generated dist/ output.");
  process.exitCode = 1;
} else {
  const archive = mkdtempSync(join(tmpdir(), "notary-sdk-pack-"));
  const run = (program, args, cwd = root) => execFileSync(program, args, {
    cwd, stdio: "inherit", timeout: 300_000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      COREPACK_HOME: process.env.COREPACK_HOME,
      COREPACK_ENABLE_NETWORK: "0",
      PNPM_HOME: process.env.PNPM_HOME,
      PG_BIN: process.env.PG_BIN,
      CI: "true",
      npm_config_userconfig: "/dev/null",
    },
  });
  try {
    run(process.execPath, ["examples/quickstart/run.mjs", checkout]);
    // The quickstart created this directory. Rebuild the package without its output.
    rmSync(dist, { recursive: true });
    run("pnpm", ["typecheck"]);
    run("pnpm", ["test"]);
    run("pnpm", ["build"]);
    if (!existsSync(host) || existsSync(client)) throw new Error("Unexpected root build output");
    console.log("Root build emitted the host without client JavaScript.");
    run("pnpm", ["exec", "tsc", "-p", "src/client/tsconfig.json"]);
    if (!existsSync(client)) throw new Error("Client build output is missing");
    run("pnpm", ["pack", "--pack-destination", archive]);
    const tarball = readdirSync(archive).find((entry) => entry.endsWith(".tgz"));
    if (!tarball) throw new Error("SDK archive is missing");
    run("tar", ["-xf", join(archive, tarball), "-C", archive]);
    const consumer = join(archive, "consumer");
    const scope = join(consumer, "node_modules", "@notary");
    mkdirSync(scope, { recursive: true });
    renameSync(join(archive, "package"), join(scope, "sdk"));
    run(process.execPath, [
      "--input-type=module", "-e",
      'import { createClient } from "@notary/sdk/client"; if (typeof createClient !== "function") process.exit(1);',
    ], consumer);
    console.log("Extracted package import passed from a separate consumer.");
    run(process.execPath, ["test/client/api-conformance.mjs", checkout]);
  } catch {
    console.error("Clean local SDK CI failed.");
    process.exitCode = 1;
  } finally {
    rmSync(archive, { recursive: true, force: true });
  }
}
