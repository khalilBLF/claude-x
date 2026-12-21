#!/usr/bin/env bash
set -e
mkdir -p src test
cat > package.json <<"J"
{ "name": "checkout", "type": "module", "scripts": { "test": "node --test" } }
J
cat > src/checkout.js <<"J"
const COUPONS = { save10: 0.1 };

// Prices are integers in centimes.
export function applyCoupons(subtotal, codes) {
  let total = subtotal;
  const seen = new Set();
  for (const raw of codes) {
    const code = raw.trim();
    if (seen.has(code)) continue;
    seen.add(code);
    const rate = COUPONS[code.toLowerCase()];
    if (rate) total -= Math.round(subtotal * rate);
  }
  return total;
}
J
cat > test/checkout.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { applyCoupons } from "../src/checkout.js";
test("one coupon", () => assert.equal(applyCoupons(10000, ["save10"]), 9000));
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
