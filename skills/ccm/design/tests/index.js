// Lets `node --test design/tests/` work on Node versions that do not expand a directory argument:
// the directory resolves to this file, which loads every *.test.mjs beside it. Valid as CJS or ESM.
const { readdirSync } = require('node:fs');
for (const name of readdirSync(__dirname).filter(file => file.endsWith('.test.mjs')).sort()) import(`./${name}`);
