#!/usr/bin/env bash
set -e
mkdir -p src
printf '{ "name": "calc", "type": "module", "scripts": { "test": "node --test" } }\n' > package.json
printf 'export const add = (a, b) => a + b;\n' > src/calc.js
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
