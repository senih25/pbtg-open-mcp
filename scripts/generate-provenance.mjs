// SPDX-License-Identifier: Apache-2.0
// Generates dist/provenance.json after tsc. Run: node scripts/generate-provenance.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PROVENANCE_FILE, PROVENANCE_SCHEMA_VERSION, distTreeDigest, manifestIntegrity, sha256File,
} from '../dist/provenance.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function git(args, fallback) {
  try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return fallback; }
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function optionalField(source, regex) {
  try { return fs.readFileSync(path.join(root, source), 'utf8').match(regex)?.[1] ?? null; } catch { return null; }
}

const gitCommit = git(['rev-parse', 'HEAD'], process.env.GITHUB_SHA || 'unknown');
const gitDirty = git(['status', '--porcelain'], '') !== '';
const guardPkg = readJson(path.join(root, 'guard', 'package.json'));
const extManifest = readJson(path.join(root, 'extension', 'manifest.json'));
const policyFile = path.join(root, 'guard', 'policy.example.json');
const policyFingerprint = fs.existsSync(policyFile) ? sha256File(policyFile) : null;
const lockfileSha256 = fs.existsSync(path.join(root, 'package-lock.json')) ? sha256File(path.join(root, 'package-lock.json')) : '';
const extensionVersion = extManifest?.version ?? null;
const nativeHostVersion = optionalField('extension/native-host/pbt-g-native-host.mjs', /NATIVE_HOST_VERSION\s*=\s*['"]([^'"]+)['"]/) ?? extensionVersion;
const forcedMode = process.env.PBTG_BUILD_MODE;
const buildMode = forcedMode === 'release' ? 'release' : forcedMode === 'test' ? 'test'
  : (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME?.startsWith('v') && !gitDirty ? 'release' : 'test');

// Compute the digest before the manifest exists (it excludes provenance.json itself).
const buildArtifactSha256 = distTreeDigest(distDir);
const manifest = {
  schemaVersion: PROVENANCE_SCHEMA_VERSION,
  product: 'Personal Browser & Terminal MCP',
  packageName: pkg.name,
  mcpVersion: pkg.version,
  guardVersion: guardPkg?.version ?? null,
  gitCommit,
  gitDirty,
  buildTimestamp: process.env.SOURCE_DATE_EPOCH
    ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
    : new Date().toISOString(),
  nodeVersion: process.version,
  lockfileSha256,
  buildArtifactSha256,
  effectivePolicyFingerprint: policyFingerprint,
  extensionVersion,
  nativeHostVersion,
  supportedCompatibility: { node: pkg.engines?.node ?? '>=20', mcp: pkg.version, guard: '>=0.2.3 <0.4.0' },
  buildMode,
  signature: process.env.PBTG_PROVENANCE_SIGNATURE || null,
};
manifest.integrity = manifestIntegrity(manifest);
fs.writeFileSync(path.join(distDir, PROVENANCE_FILE), JSON.stringify(manifest, null, 2) + '\n');
console.log(`provenance: ${manifest.packageName}@${manifest.mcpVersion} commit=${manifest.gitCommit.slice(0, 12)} mode=${manifest.buildMode} artifact=${manifest.buildArtifactSha256.slice(0, 16)}`);
