// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { createHash, createSecretKey, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyPrerequisite, bootstrap } from "./bootstrap.mjs";
import { withDatabase } from "./database.mjs";

const sdk = fileURLToPath(new URL("../../", import.meta.url));
const openApiScript = "openapi:mandates-and-confirmations";

function packageManager(directory, args) {
  return execFileSync("pnpm", args, {
    cwd: directory,
    encoding: "utf8",
    timeout: 240_000,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      COREPACK_HOME: process.env.COREPACK_HOME,
      COREPACK_ENABLE_NETWORK: "0",
      PNPM_HOME: process.env.PNPM_HOME,
      CI: "true",
      npm_config_userconfig: "/dev/null",
    },
  });
}

function apiPackage(checkout) {
  const root = realpathSync(checkout);
  const projects = JSON.parse(packageManager(root, ["list", "--recursive", "--depth=-1", "--json"]));
  for (const project of projects) {
    const path = join(project.path, "package.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    if (Object.hasOwn(manifest.scripts ?? {}, openApiScript)) return { root, path, manifest, projects };
  }
  throw new Error("Local checkout does not expose the expected API document.");
}

function project(api, component) {
  if (component === "api") return { name: api.manifest.name, path: dirname(api.path) };
  const matches = api.projects.filter((project) => project.name?.endsWith("/" + component));
  if (matches.length !== 1) throw new Error("Local API workspace project mismatch.");
  return matches[0];
}

function runCoreTest(api, socket, component, entry) {
  execFileSync(process.execPath, ["--test", "--test-reporter=tap", "--test-timeout=30000", entry], {
    cwd: project(api, component).path,
    env: { PATH: process.env.PATH, NOTARY_TEST_PG_SOCKET: socket },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 1024 * 1024,
    timeout: 60_000,
  });
}

export function buildLocal(checkout) {
  const api = apiPackage(checkout);
  const install = ["install", "--offline", "--frozen-lockfile", "--ignore-scripts"];
  packageManager(sdk, install);
  packageManager(sdk, ["exec", "tsc", "-p", "src/client/tsconfig.json"]);
  packageManager(api.root, install);
  packageManager(api.root, [
    "--filter", api.manifest.name + "...",
    "--filter", project(api, "checkpoints").name + "...",
    "build",
  ]);
}

export function openApiDocument(checkout) {
  const { root, manifest } = apiPackage(checkout);
  return packageManager(root, ["--silent", "--filter", manifest.name, "run", openApiScript]);
}

async function runtime(checkout) {
  const api = apiPackage(checkout);
  const resolve = createRequire(api.path).resolve;
  const packages = Object.keys(api.manifest.dependencies ?? {});
  const importByName = (name) => import(pathToFileURL(resolve(name)).href);
  const extract = (suffix) => {
    const name = packages.find((candidate) => candidate.endsWith("/" + suffix));
    if (!name) throw new Error("Local API dependency missing.");
    return name;
  };
  const postgres = extract("postgres");
  return {
    api: await importByName(api.manifest.name),
    ledger: await importByName(extract("core")),
    postgres: await importByName(postgres),
    vault: await importByName(extract("vault")),
    pg: await importByName("pg"),
    project: api,
  };
}

export async function withLoopbackApi(checkout, run) {
  const modules = await runtime(checkout);
  const { api, ledger, postgres, vault } = modules;
  const { Pool } = modules.pg.default;
  return withDatabase(async (connection, directory) => {
    const pools = [];
    const poolFor = (user) => new Pool({
      ...connection, user, password: "", ssl: false, connectionTimeoutMillis: 2_000, max: 4,
    });
    const connect = (user) => {
      const pool = poolFor(user);
      pools.push(pool);
      return pool;
    };
    let app;
    try {
      const owner = () => poolFor(connection.user);
      const logins = await bootstrap(owner, connection.user, ({ component, entry, migration }) =>
        migration
          ? applyPrerequisite(join(project(modules.project, component).path, "migrations"), migration, owner)
          : runCoreTest(modules.project, connection.host, component, entry),
      );
      const apiKey = "nt_test_" + randomBytes(32).toString("base64url");
      const fingerprint = "sha256:" + createHash("sha256").update(apiKey).digest("hex");
      const signer = await ledger.createDevSigner("dev-sdk-quickstart");
      const blobs = join(directory, "blobs");
      await mkdir(blobs, { mode: 0o700 });
      app = api.createApi({
        signer,
        verifier: ledger.createVerifier({ keys: [signer.publicJwk] }),
        lookup: async (digest) => digest === fingerprint ? {
          customer_id: "customer-demo", agent_id: "agent-demo", scopes: ["ingest", "read", "check"],
        } : undefined,
        store: new postgres.PostgresShadowStore(connect(logins.checks)),
        routes: {
          notices: {
            store: new postgres.PostgresNoticeStore(connect(logins.notices)),
            delivery: async () => {},
          },
          mandates: {
            pool: connect(logins.mandates),
            blobs: new vault.LocalBlobStore(blobs),
            keys: new vault.DevKeyWrapper(),
            turnReplayKey: createSecretKey(randomBytes(32)),
          },
          confirmations: {
            pool: connect(logins.confirmations),
            renderer: (input) => api.syntheticConfirmationRender(
              input, "en", input.approval_available ? ["approve", "fix"] : ["fix"],
            ),
            delivery: async () => {},
          },
        },
      });
      const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
      return await run({ baseUrl, apiKey });
    } finally {
      try {
        await app?.close();
      } finally {
        await Promise.all(pools.map((pool) => pool.end()));
      }
    }
  });
}
