// SPDX-License-Identifier: Apache-2.0
// Verifies dist/provenance.json against dist/ and package.json. Exit 1 on any mismatch.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyProvenance, PROVENANCE_FILE, distTreeDigest } from '../dist/provenance.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const file = path.join(distDir, PROVENANCE_FILE);
if (!fs.existsSync(file)) { console.error('provenance: FAIL (dist/provenance.json missing; run npm run build)'); process.exit(1); }
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
const requireRelease = process.argv.includes('--require-release') || process.env.PBTG_REQUIRE_RELEASE === '1';
const result = verifyProvenance(manifest, { distDir, packageVersion: pkg.version, requireRelease });
if (!result.ok) {
  console.error(`provenance: FAIL\n - ${result.errors.join('\n - ')}`);
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true, product: manifest.packageName, mcpVersion: manifest.mcpVersion, guardVersion: manifest.guardVersion,
  gitCommit: manifest.gitCommit, gitDirty: manifest.gitDirty, buildMode: manifest.buildMode,
  buildArtifactSha256: manifest.buildArtifactSha256, lockfileSha256: manifest.lockfileSha256,
  distDigestNow: distTreeDigest(distDir), extensionVersion: manifest.extensionVersion, nativeHostVersion: manifest.nativeHostVersion,
}, null, 2));
