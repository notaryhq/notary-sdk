// SPDX-License-Identifier: Apache-2.0

import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

const steps = [
  { component: "postgres", entry: "test/integration.ts", login: "checks", suffix: "_runtime" },
  { component: "postgres", entry: "test/stripe-dev/integration.ts" },
  { component: "checkpoints", entry: "test/integration.ts" },
  { component: "vault", entry: "test/integration.ts" },
  { component: "postgres", entry: "webhook-tests/integration.ts" },
  { component: "postgres", migration: "008" },
  { component: "api", entry: "test/notices-postgres.ts", login: "notices", suffix: "_writer" },
  { component: "api", entry: "test/mandates-postgres.ts", login: "mandates", suffix: "_writer" },
  { component: "api", entry: "test/confirmations-postgres.ts", login: "confirmations", suffix: "_writer" },
];

export class BootstrapError extends Error {}

export async function applyPrerequisite(directory, version, connectOwner) {
  if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== resolve(directory)) {
    throw new BootstrapError("Expected a regular migration directory in the local checkout.");
  }
  const entries = await readdir(directory, { withFileTypes: true });
  const matches = entries.filter((entry) => entry.name.startsWith(version + "_") && entry.name.endsWith(".sql"));
  if (matches.length !== 1 || !matches[0].isFile()) {
    throw new BootstrapError("Expected exactly one regular migration file for the required version.");
  }
  const file = await open(join(directory, matches[0].name), constants.O_RDONLY | constants.O_NOFOLLOW);
  let sql;
  try {
    if (!(await file.stat()).isFile()) throw new BootstrapError("Expected a regular migration file.");
    sql = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.readFile());
  } finally {
    await file.close();
  }
  const pool = connectOwner();
  try {
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

export function newRestrictedLogin(before, after, suffix) {
  const existing = new Set(before.map((role) => role.name));
  const created = after.filter((role) => role.login === true && !existing.has(role.name) && role.name.endsWith(suffix));
  if (created.length !== 1) throw new BootstrapError("Unexpected number of new PostgreSQL logins.");
  const role = created[0];
  if (
    role.superuser !== false || role.inherit !== false || role.bypass !== false
    || role.create_role !== false || role.create_db !== false || role.replication !== false || role.member !== false
  ) throw new BootstrapError("Unexpected PostgreSQL login privileges.");
  return role.name;
}

async function roles(connectOwner) {
  const pool = connectOwner();
  try {
    const { rows } = await pool.query(`
      SELECT r.rolname AS name, r.rolcanlogin AS login, r.rolsuper AS superuser,
        r.rolinherit AS inherit, r.rolbypassrls AS bypass, r.rolcreaterole AS create_role,
        r.rolcreatedb AS create_db, r.rolreplication AS replication,
        EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS member
      FROM pg_catalog.pg_roles r
    `);
    return rows;
  } finally {
    // The local recovery suite needs to copy the primary database without other sessions.
    await pool.end();
  }
}

export async function bootstrap(connectOwner, ownerName, run) {
  const logins = {};
  for (const step of steps) {
    const { component, entry, login, migration, suffix } = step;
    const before = login ? await roles(connectOwner) : undefined;
    try {
      await run(step);
    } catch {
      const task = entry ? component + "/" + entry : "migration " + migration;
      throw new BootstrapError("Local database setup failed during " + task + ".");
    }
    if (login) logins[login] = newRestrictedLogin(before, await roles(connectOwner), suffix);
  }
  if (new Set(Object.values(logins)).size !== 4 || Object.values(logins).includes(ownerName)) {
    throw new BootstrapError("Expected distinct restricted PostgreSQL logins.");
  }
  return logins;
}
