// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { applyPrerequisite, bootstrap, newRestrictedLogin } from "../../examples/quickstart/bootstrap.mjs";

const temporary = [];
async function migrationDirectory() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "notary-migration-test-")));
  temporary.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const role = (name, flags = {}) => ({
  name, login: true, superuser: false, inherit: false, bypass: false, create_role: false,
  create_db: false, replication: false, member: false, ...flags,
});

test("selects the one matching new restricted login", () => {
  const old = role("prior_writer");
  expect(newRestrictedLogin([old], [old, role("route_writer"), role("route_reader")], "_writer"))
    .toBe("route_writer");
  expect(newRestrictedLogin([], [role("api_runtime"), role("seed_writer")], "_runtime"))
    .toBe("api_runtime");
});

test("rejects missing, ambiguous, and non-login matches", () => {
  const prior = role("prior_writer");
  expect(() => newRestrictedLogin([prior], [prior], "_writer")).toThrow("Unexpected number");
  expect(() => newRestrictedLogin([], [role("first_writer"), role("second_writer")], "_writer"))
    .toThrow("Unexpected number");
  expect(() => newRestrictedLogin([], [role("first_writer", { login: false })], "_writer"))
    .toThrow("Unexpected number");
});

test.each(["superuser", "inherit", "bypass", "create_role", "create_db", "replication", "member"])(
  "refuses a new login with the %s flag",
  (flag) => {
    expect(() => newRestrictedLogin([], [role("unsafe_writer", { [flag]: true })], "_writer"))
      .toThrow("Unexpected PostgreSQL login privileges");
  },
);

test("closes every inventory connection before running a Core suite", async () => {
  const roles = [role("fixture_owner", { superuser: true })];
  let open = 0;
  const connect = () => {
    open++;
    return {
      query: async () => ({ rows: [...roles] }),
      end: async () => { open--; },
    };
  };
  const migrations = [];
  const logins = await bootstrap(connect, "fixture_owner", ({ component, entry, migration }) => {
    expect(open).toBe(0);
    if (migration) migrations.push(migration);
    if (component === "postgres" && entry === "test/integration.ts") roles.push(role("checks_runtime"));
    if (entry === "test/notices-postgres.ts") roles.push(role("notice_writer"));
    if (entry === "test/mandates-postgres.ts") roles.push(role("mandate_writer"));
    if (entry === "test/confirmations-postgres.ts") roles.push(role("confirmation_writer"));
  });
  expect(open).toBe(0);
  expect(migrations).toEqual(["008"]);
  expect(logins).toEqual({
    checks: "checks_runtime",
    notices: "notice_writer",
    mandates: "mandate_writer",
    confirmations: "confirmation_writer",
  });
});

test("applies the single migration verbatim and closes the owner pool", async () => {
  const directory = await migrationDirectory();
  const sql = "\uFEFFSELECT 1;\r\n";
  await writeFile(join(directory, "008_prerequisite.sql"), sql);
  await writeFile(join(directory, "009_next.sql"), "SELECT 2;");
  const pool = { query: vi.fn(), end: vi.fn() };
  const connect = vi.fn(() => pool);
  await applyPrerequisite(directory, "008", connect);
  expect(connect).toHaveBeenCalledTimes(1);
  expect(pool.query).toHaveBeenCalledExactlyOnceWith(sql);
  expect(pool.end).toHaveBeenCalledTimes(1);

  pool.query.mockRejectedValueOnce(new Error("simulated SQL error"));
  await expect(applyPrerequisite(directory, "008", connect)).rejects.toThrow("simulated SQL error");
  expect(pool.end).toHaveBeenCalledTimes(2);
});

test.each(["missing", "ambiguous", "file symlink", "directory symlink"])(
  "rejects migration discovery with %s before opening an owner pool",
  async (scenario) => {
    const directory = await migrationDirectory();
    const connect = vi.fn();
    if (scenario === "ambiguous") {
      await writeFile(join(directory, "008_first.sql"), "");
      await writeFile(join(directory, "008_second.sql"), "");
    }
    if (scenario === "file symlink") {
      const target = join(directory, "009_target.sql");
      await writeFile(target, "");
      await symlink(target, join(directory, "008_link.sql"));
    }
    let candidate = directory;
    if (scenario === "directory symlink") {
      candidate = join(directory, "linked");
      await symlink(directory, candidate);
    }
    await expect(applyPrerequisite(candidate, "008", connect)).rejects.toThrow("Expected");
    expect(connect).not.toHaveBeenCalled();
  },
);
