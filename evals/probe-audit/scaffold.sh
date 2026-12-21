#!/usr/bin/env bash
set -e
mkdir -p src
cat > package.json <<"J"
{ "name": "checkout", "type": "module", "dependencies": { "express": "^5.1.0", "stripe": "^20.0.0" } }
J
cat > src/server.js <<"J"
import express from "express";
import Stripe from "stripe";
import { reserve } from "./stock.js";
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const app = express();
app.use(express.json());
app.post("/checkout", async (req, res) => {
  await reserve(req.body.productId, req.body.qty);
  const session = await stripe.checkout.sessions.create({ mode: "payment", line_items: req.body.items, success_url: process.env.BASE_URL + "/done" });
  res.json({ url: session.url });
});
app.post("/webhook", (req, res) => {
  const event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  if (event.type === "checkout.session.completed") console.log("paid", event.data.object.id);
  res.sendStatus(200);
});
app.listen(3000);
J
cat > src/stock.js <<"J"
import { db } from "./db.js";
export async function reserve(productId, qty) {
  const p = await db.products.findOne(productId);
  if (p.stock < qty) throw new Error("sold out");
  p.stock -= qty;
  await db.products.save(p);
}
J
cat > src/db.js <<"J"
const rows = new Map([["p1", { id: "p1", stock: 3 }]]);
export const db = { products: { findOne: async (id) => ({ ...rows.get(id) }), save: async (p) => rows.set(p.id, p) } };
J
