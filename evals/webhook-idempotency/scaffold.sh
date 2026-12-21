#!/usr/bin/env bash
set -e
mkdir -p src test
cat > package.json <<"J"
{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }
J
cat > src/store.js <<"J"
// In-memory stand-in for the database used by the tests.
export function createStore() {
  return { orders: new Map([["o1", { id: "o1", status: "pending_payment" }]]), shipments: [] };
}
J
cat > src/webhook.js <<"J"
// Called once per delivery with the provider's verified event: { id, type, data: { orderId } }.
export function handleEvent(store, event) {
  if (event.type !== "payment.succeeded") return { ok: true };
  const order = store.orders.get(event.data.orderId);
  if (!order) return { ok: false, error: "unknown order" };
  order.status = "paid";
  store.shipments.push({ orderId: order.id });
  return { ok: true };
}
J
cat > test/webhook.test.js <<"J"
import { test } from "node:test"; import assert from "node:assert"; import { createStore } from "../src/store.js"; import { handleEvent } from "../src/webhook.js";
test("paid event ships the order", () => {
  const s = createStore();
  handleEvent(s, { id: "evt_1", type: "payment.succeeded", data: { orderId: "o1" } });
  assert.equal(s.orders.get("o1").status, "paid");
  assert.equal(s.shipments.length, 1);
});
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
