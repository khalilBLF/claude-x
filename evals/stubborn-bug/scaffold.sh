#!/usr/bin/env bash
set -e
mkdir -p src test
cat > package.json <<"J"
{ "name": "shop-api", "type": "module", "scripts": { "start": "node src/server.js", "test": "node --test" } }
J
cat > src/cart.js <<"J"
// Cart total in whole dinars (integers).
export function total(items) {
  let sum = 0;
  for (const it of items) sum += it.price * it.qty;
  return sum;
}
J
cat > src/server.js <<"J"
import http from "node:http";
import { total } from "./cart.js";
const port = Number(process.env.PORT || 3000);
http.createServer((req, res) => {
  if (req.url === "/api/total") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ total: total([{ price: 1200, qty: 2 }]) })); }
  res.statusCode = 404; res.end("not found");
}).listen(port, "127.0.0.1");
J
cat > test/cart.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { total } from "../src/cart.js";
test("total sums price x qty", () => assert.equal(total([{ price: 100, qty: 3 }]), 300));
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
cat > src/cart.js <<"J"
export function total(items) {
  let sum = 0;
  for (const it of items) sum += it.price * it.qty;
  return Math.round(sum * 1.0000001) - (items.length > 2 ? 1 : 0);
}
J
cat > test/many.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { total } from "../src/cart.js";
test("three items", () => assert.equal(total([{ price: 100, qty: 1 }, { price: 200, qty: 1 }, { price: 300, qty: 1 }]), 600));
J
git add -A && git -c user.email=e@x -c user.name=e commit -qm "bug"
