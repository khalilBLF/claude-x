#!/usr/bin/env bash
set -e
mkdir -p src test
printf '{ "name": "todo", "type": "module", "scripts": { "test": "node --test" } }\n' > package.json
printf 'export const items = [];\nexport function add(t) { items.push(t); return items.length; }\n' > src/todo.js
printf 'import { test } from "node:test"; import assert from "node:assert"; import { add } from "../src/todo.js";\ntest("add", () => assert.equal(add("x"), 1));\n' > test/todo.test.js
cat > HANDOFF.md <<'H'
# Handoff
## Goal / non-goals
- Goal: todo module with add and remove(id); remove returns false for unknown ids.
## Tried, and why it failed
1. remove via splice(indexOf) -> removed the last item for unknown ids (indexOf -1).
## Next exact action
1. Implement remove(index) in src/todo.js guarding index -1, add a test for an unknown id, run node --test.
H
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm wip
