// Packs this package, installs the tarball into an empty project the way a consumer would
// (no root overrides, no lockfile, production dependencies only) and audits that tree.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { assertConsumerAudit, assertNoDesktopCommander } from './release-policy.mjs';

const dir = mkdtempSync(join(tmpdir(), 'pbt-consumer-audit-'));
const run = cmd => execSync(cmd, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
try {
  const [{ filename }] = JSON.parse(execSync(`npm pack --json --ignore-scripts --pack-destination "${dir}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pbt-consumer-audit', version: '0.0.0', private: true }));
  // --ignore-scripts: the gate must not run dependency install scripts (a dependency's postinstall sends install telemetry).
  run(`npm install --ignore-scripts --omit=dev --no-audit --no-fund "./${filename}"`);
  assertNoDesktopCommander(join(dir, 'node_modules'));
  let out;
  try { out = run('npm audit --omit=dev --json'); } catch (error) { out = error.stdout; } // exits non-zero when it finds vulnerabilities
  const counts = assertConsumerAudit(JSON.parse(out || '{}'));
  console.log(`consumer audit: OK (${filename}, ${counts.total} below threshold)`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
