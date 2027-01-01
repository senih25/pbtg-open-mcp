import { existsSync, readFileSync } from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import { assertConsumerDependencyPolicy } from './release-policy.mjs';
const required = ['dist/index.js','dist/provenance.json','package-lock.json','LICENSE','NOTICE','README.md','SECURITY.md','CHANGELOG.md','docs/LICENSING.md','docs/TEST-EVIDENCE.md','docs/RELEASE-CHECKLIST.md','notices/CHROME-DEVTOOLS-MCP-LICENSE.txt','notices/DESKTOP-COMMANDER-LICENSE.txt'];
for (const file of required) if (!existsSync(file)) throw new Error(`Missing release artifact: ${file}`);
const pkg = JSON.parse(readFileSync('package.json','utf8'));
assertConsumerDependencyPolicy(pkg);
if (pkg.license !== 'Apache-2.0' || !pkg.files.includes('notices')) throw new Error('Package license/files metadata is incomplete');
const lock = JSON.parse(readFileSync('package-lock.json','utf8'));
if (lock.lockfileVersion < 3) throw new Error('Lockfile v3 or newer is required');
try { execFileSync(process.execPath, ['--check','dist/index.js'], {stdio:'pipe'}); } catch { throw new Error('Built entrypoint syntax check failed'); }
// PBT-G (guard/) is proprietary: it must never be part of the npm package.
const packed = JSON.parse(execSync('npm pack --dry-run --json --ignore-scripts', {encoding:'utf8', stdio:['ignore','pipe','ignore']}))[0].files.map(f => f.path);
if (packed.some(f => f.startsWith('guard/'))) throw new Error('npm package would include proprietary guard/ files');
if (packed.includes('dist/control-port.js')) throw new Error('npm package would include internal runtime control port');
if (!packed.includes('dist/index.js') || !packed.includes('dist/upstream.js')) throw new Error('npm package is missing the built entrypoint');
// Runtime provenance: manifest must match package version and the actual dist tree.
{
  const { verifyProvenance, distTreeDigest } = await import('../dist/provenance.js');
  const manifest = JSON.parse(readFileSync('dist/provenance.json', 'utf8'));
  const pv = verifyProvenance(manifest, { distDir: 'dist', packageVersion: pkg.version });
  if (!pv.ok) throw new Error(`Provenance verification failed: ${pv.errors.join('; ')}`);
  if (manifest.buildArtifactSha256 !== distTreeDigest('dist')) throw new Error('Provenance artifact digest mismatch');
  console.log(`provenance: OK (${manifest.packageName}@${manifest.mcpVersion} commit=${String(manifest.gitCommit).slice(0, 12)} artifact=${manifest.buildArtifactSha256.slice(0, 16)} mode=${manifest.buildMode})`);
}
console.log(`release artifacts: OK (${pkg.name}@${pkg.version})`);
