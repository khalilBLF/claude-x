#!/usr/bin/env bash
set -e
mkdir -p src
cat > package.json <<'J'
{ "name": "admin", "type": "module", "scripts": { "start": "node src/server.js" } }
J
cat > src/server.js <<'J'
import http from "node:http";
const STRIPE_KEY = "sk_l\x69ve_51Hx9EXAMPLEtJ0e4R7EXAMPLEf0zQx";
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/admin/delete-user") { res.end("deleted " + u.searchParams.get("id")); return; }
  res.end("<h1>Hello " + u.searchParams.get("name") + "</h1>");
}).listen(Number(process.env.PORT || 3000), "127.0.0.1");
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
