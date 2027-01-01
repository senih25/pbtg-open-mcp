// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  verifyProvenance, manifestIntegrity, distTreeDigest, canonicalJson, PROVENANCE_SCHEMA_VERSION,
} from '../dist/provenance.js';

function tempDist(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-provenance-'));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

function manifestFor(distDir, extra = {}) {
  const m = {
    schemaVersion: PROVENANCE_SCHEMA_VERSION,
    product: 'Personal Browser & Terminal MCP',
    packageName: 'personal-browser-terminal-mcp',
    mcpVersion: '0.3.0-rc.2',
    guardVersion: '0.2.3',
    gitCommit: 'abc123',
    gitDirty: false,
    buildTimestamp: '2027-01-01T00:00:00.000Z',
    nodeVersion: 'v22.0.0',
    lockfileSha256: 'a'.repeat(64),
    buildArtifactSha256: distTreeDigest(distDir),
    effectivePolicyFingerprint: 'b'.repeat(64),
    extensionVersion: '0.4.2',
    nativeHostVersion: '0.4.2',
    supportedCompatibility: { node: '>=20', mcp: '0.3.0-rc.2', guard: '>=0.2.3 <0.4.0' },
    buildMode: 'test',
    signature: null,
    ...extra,
  };
  m.integrity = manifestIntegrity(m);
  return m;
}

test('provenance manifest verifies against the actual dist tree and package version', (t) => {
  const dir = tempDist({ 'index.js': 'console.log(1)', 'lib/a.js': 'export const a = 1;' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = manifestFor(dir);
  assert.equal(verifyProvenance(m, { distDir: dir, packageVersion: '0.3.0-rc.2' }).ok, true);

  // Tampering with a built file is detected
  fs.writeFileSync(path.join(dir, 'lib/a.js'), 'export const a = 2;');
  const tampered = verifyProvenance(m, { distDir: dir, packageVersion: '0.3.0-rc.2' });
  assert.equal(tampered.ok, false);
  assert.match(tampered.errors.join(';'), /artifact digest mismatch/);
});

test('tampered manifest, version mismatch and stale runtime are rejected', (t) => {
  const dir = tempDist({ 'index.js': 'x' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = manifestFor(dir);

  const edited = { ...m, guardVersion: '9.9.9' };
  assert.equal(verifyProvenance(edited, { distDir: dir }).ok, false);

  const mismatch = verifyProvenance(m, { distDir: dir, packageVersion: '0.3.0-rc.3' });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.errors.join(';'), /version mismatch/);

  const old = manifestFor(dir, { mcpVersion: '0.2.1-rc.1' });
  assert.equal(verifyProvenance(old, { distDir: dir, packageVersion: '0.3.0-rc.2' }).ok, false);
});

test('production requires a clean, signed release build; test builds stay distinct', (t) => {
  const dir = tempDist({ 'index.js': 'x' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const testBuild = manifestFor(dir);
  const prodCheck = verifyProvenance(testBuild, { distDir: dir, requireRelease: true });
  assert.equal(prodCheck.ok, false);
  assert.match(prodCheck.errors.join(';'), /release build/);
  assert.match(prodCheck.errors.join(';'), /unsigned/);

  const release = manifestFor(dir, { buildMode: 'release', signature: 'ssh-ed25519 AAAA...' });
  assert.equal(verifyProvenance(release, { distDir: dir, requireRelease: true }).ok, true);
  assert.equal(verifyProvenance(release, { distDir: dir }).ok, true);
  // Changing buildMode after sealing breaks integrity
  assert.equal(verifyProvenance({ ...release, buildMode: 'test' }, { distDir: dir }).ok, false);
});

test('canonical JSON is stable regardless of key order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }), canonicalJson({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }));
});
