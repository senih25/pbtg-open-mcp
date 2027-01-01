import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function assertConsumerDependencyPolicy(pkg) {
  const overrides = pkg?.overrides;
  if (!overrides || typeof overrides !== 'object' || Object.keys(overrides).length === 0) return;
  const keys = Object.keys(overrides).sort().join(', ');
  throw new Error(
    'Release blocked: npm package consumers do not inherit this package root overrides. ' +
    'Resolve the production dependency graph without root-only overrides before distribution. ' +
    `Current overrides: ${keys}`
  );
}

const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];

// Judges `npm audit --json` output from a fresh consumer install of the packed tarball.
// Anything that is not a complete audit report (network error, npm error object) fails closed.
export function assertConsumerAudit(report, level = 'high') {
  if (!SEVERITIES.includes(level)) throw new Error(`Unknown audit level: ${level}`);
  const counts = report?.metadata?.vulnerabilities;
  if (!counts || SEVERITIES.some(s => !Number.isInteger(counts[s]))) {
    const reason = [report?.message, report?.error?.summary, report?.error?.code].find(Boolean);
    throw new Error(`Release blocked: consumer audit produced no complete report${reason ? ` (${reason})` : ''}`);
  }
  const blocking = SEVERITIES.slice(SEVERITIES.indexOf(level)).reduce((n, s) => n + counts[s], 0);
  if (blocking === 0) return counts;
  const packages = Object.keys(report.vulnerabilities ?? {}).sort().join(', ');
  throw new Error(
    `Release blocked: a fresh consumer install of the packed tarball has ${blocking} ${level}-or-higher vulnerabilities ` +
    `(${SEVERITIES.map(s => `${s} ${counts[s]}`).join(', ')}): ${packages}`
  );
}

// The removed legacy provider must be absent from the installed tree itself (nested copies and aliased installs included), not only
// from the audit report. Code inlined into another package is not detected.
export function assertNoDesktopCommander(nodeModules) {
  const entries = readdirSync(nodeModules, { recursive: true });
  if (!entries.some(p => /[\\/]/.test(p))) throw new Error('Release blocked: the consumer install was not listed recursively (Node >= 20.1 is needed)');
  const hit = entries.find(p => /(^|[\\/])@wonderwhy-er[\\/]desktop-commander$/.test(p)
    || /(^|[\\/]node_modules[\\/])(@[^\\/]+[\\/])?[^\\/]+[\\/]package\.json$/.test(p) && JSON.parse(readFileSync(join(nodeModules, p), 'utf8')).name === '@wonderwhy-er/desktop-commander');
  if (hit) throw new Error(`Release blocked: the consumer install contains Desktop Commander (${hit})`);
}
