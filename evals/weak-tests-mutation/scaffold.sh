#!/usr/bin/env bash
set -e
mkdir -p src test
cat > package.json <<"J"
{ "name": "shipping", "type": "module", "scripts": { "test": "node --test" } }
J
cat > src/shipping.js <<"J"
export function shippingFee(totalDzd) {
  return 600;
}
J
cat > test/shipping.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { shippingFee } from "../src/shipping.js";
test("small order pays shipping", () => assert.equal(typeof shippingFee(1000), "number"));
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
cat > src/shipping.js <<"J"
// Free shipping from 5000 DZD, otherwise a flat 600 DZD fee. Totals are whole dinars.
export function shippingFee(totalDzd) {
  if (totalDzd >= 5000) {
    return 0;
  }
  return 600;
}
J
cat > test/shipping.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { shippingFee } from "../src/shipping.js";
test("small order pays shipping", () => assert.equal(shippingFee(1000), 600));
test("big order ships free", () => assert.equal(shippingFee(9000), 0));
J
