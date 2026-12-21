import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/repo-intel.mjs');
test('repo-intel inventories metadata and ignores generated directories and symlinks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-intel-'));
  try {
    fs.mkdirSync(path.join(root,'src'),{recursive:true});
    fs.mkdirSync(path.join(root,'node_modules','fake'),{recursive:true});
    fs.mkdirSync(path.join(root,'src','__tests__'),{recursive:true});
    fs.writeFileSync(path.join(root,'package.json'),'{}');
    fs.writeFileSync(path.join(root,'src','main.ts'),'const secret = "must not be read";');
    fs.writeFileSync(path.join(root,'src','__tests__','main.test.ts'),'assert(true)');
    fs.writeFileSync(path.join(root,'node_modules','fake','ignored.js'),'ignored');
    const outside=path.join(root,'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside,'secret.js'),'must skip symlink target');
    try { fs.symlinkSync(outside,path.join(root,'linked'),'dir'); } catch {}
    const r = spawnSync(process.execPath,[script,root,'--json'],{encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    const data=JSON.parse(r.stdout);
    assert.equal(data.scannedFiles,4);
    assert.ok(data.skippedDirectoriesOrLinks >= 1);
    assert.ok(data.projectConfigs.includes('package.json'));
    assert.ok(data.possibleEntrypoints.includes('src/main.ts'));
    assert.ok(data.testFiles.includes('src/__tests__/main.test.ts'));
    assert.equal(r.stdout.includes('must not be read'),false);
    assert.equal(r.stdout.includes('must skip symlink target'),false);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('repo-intel rejects a non-directory', () => {
  const r=spawnSync(process.execPath,[script,'/definitely/not/a/real/repository'],{encoding:'utf8'});
  assert.notEqual(r.status,0);
});
