// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const database = "postgres";
const owner = "notary_test";

export async function withDatabase(run) {
  const tools = process.env.PG_BIN;
  const command = (program, args) => execFileSync(tools ? join(tools, program) : program, args, {
    env: { PATH: process.env.PATH, LC_ALL: "C" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });

  for (const program of ["initdb", "pg_ctl", "postgres"]) {
    try {
      if (command(program, ["--version"]).includes("(PostgreSQL) 16.")) continue;
    } catch {
      // Report the same configuration error for missing and wrong-version tools.
    }
    throw new Error("PostgreSQL 16 is required. Set PG_BIN to its binary directory.");
  }

  // The Core integration programs validate this exact short socket path.
  const root = mkdtempSync("/tmp/notary-pg." + randomBytes(1).toString("hex"));
  const data = join(root, "data");
  const socket = join(root, "socket");
  let starting = false;
  try {
    mkdirSync(socket, { mode: 0o700 });
    command("initdb", [
      "-D", data, "-U", owner, "--no-locale", "-E", "UTF8", "--auth-local=trust", "--auth-host=reject",
    ]);
    starting = true;
    command("pg_ctl", [
      "-D", data, "-l", join(root, "postgres.log"), "-w",
      "-o", "-c listen_addresses='' -k " + socket + " -p 5432", "start",
    ]);
    return await run({ host: socket, port: 5432, database, user: owner }, root);
  } finally {
    if (starting) {
      try {
        command("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      } catch {
        // If start failed before a postmaster existed, there is nothing to stop.
        try {
          command("pg_ctl", ["-D", data, "status"]);
        } catch (error) {
          if (error.status !== 3) throw new Error("Could not verify local PostgreSQL shutdown.");
          starting = false;
        }
        if (starting) throw new Error("Could not stop the local PostgreSQL instance.");
      }
    }
    rmSync(root, { recursive: true, force: true });
  }
}
