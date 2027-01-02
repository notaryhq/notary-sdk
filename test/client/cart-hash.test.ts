// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { cartHash } from "../../src/client/cart-hash.js";

const vectors = JSON.parse(readFileSync(new URL("./cart-vectors.json", import.meta.url), "utf8")) as {
  name: string;
  cart: object;
  cart_hash: string;
}[];

test.each(vectors)("uses the same canonical UTF-8 cart hash for $name", async (vector) => {
  expect(await cartHash(vector.cart)).toBe(vector.cart_hash);
  expect(await cartHash(Object.fromEntries(Object.entries(vector.cart).reverse()))).toBe(vector.cart_hash);
});
