// SPDX-License-Identifier: Apache-2.0

import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";

let attempts = 0;
function blocked() {
  attempts++;
  throw new Error("Unexpected network access by offline verifier");
}

globalThis.fetch = blocked;
if (typeof globalThis.WebSocket === "function") globalThis.WebSocket = blocked;
net.Socket.prototype.connect = blocked;
dgram.createSocket = blocked;
dns.lookup = dns.resolve = blocked;
dns.promises.lookup = dns.promises.resolve = blocked;
http.request = http.get = https.request = https.get = blocked;
syncBuiltinESMExports();

process.on("beforeExit", () => {
  if (attempts !== 0) {
    console.error("The offline verifier attempted network access.");
    process.exitCode = 99;
  }
});
