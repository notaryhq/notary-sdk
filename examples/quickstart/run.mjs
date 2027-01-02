// SPDX-License-Identifier: Apache-2.0

import { performance } from "node:perf_hooks";
import { BootstrapError } from "./bootstrap.mjs";
import { buildLocal, withLoopbackApi } from "./local-api.mjs";
import { structuredFlow } from "./sample.mjs";

const checkout = process.argv[2];
if (!checkout || process.argv.length !== 3) {
  console.error("Usage: node examples/quickstart/run.mjs /path/to/local/core");
  process.exitCode = 1;
} else {
  const started = performance.now();
  let step = "offline build";
  try {
    buildLocal(checkout);
    step = "loopback API and disposable PostgreSQL 16";
    const { createClient } = await import("@notary/sdk/client");
    await withLoopbackApi(checkout, async ({ baseUrl, apiKey }) => {
      step = "notice, mandate, check, and receipt";
      await structuredFlow(createClient({ baseUrl, apiKey }));
    });
    console.log("Notice session opened");
    console.log("Structured mandate created (L0)");
    console.log("Shadow check recorded");
    console.log("Receipt read and check binding matched");
    console.log("Quickstart wall time " + ((performance.now() - started) / 1_000).toFixed(2) + " s");
  } catch (error) {
    console.error(error instanceof BootstrapError ? error.message : "Quickstart failed during " + step + ".");
    process.exitCode = 1;
  }
}
