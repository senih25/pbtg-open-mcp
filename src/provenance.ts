// SPDX-License-Identifier: Apache-2.0
// Runtime provenance and build integrity for Personal Browser & Terminal MCP.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROVENANCE_FILE = 'provenance.json';
export const PROVENANCE_SCHEMA_VERSION = 1;

export type ProvenanceManifest = {
  schemaVersion: number;
  product: string;
  packageName: string;
  mcpVersion: string;
  guardVersion: string | null;
  gitCommit: string;
  gitDirty: boolean;
  buildTimestamp: string;
  nodeVersion: string;
  lockfileSha256: string;
  buildArtifactSha256: string;
  effectivePolicyFingerprint: string | null;
  extensionVersion: string | null;
  nativeHostVersion: string | null;
  supportedCompatibility: { node: string; mcp: string; guard: string };
  buildMode: 'release' | 'test';
  signature: string | null;
  integrity: string;
};

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().filter(k => obj[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sha256File(file: string): string {
  return sha256Hex(fs.readFileSync(file));
}

export function manifestIntegrity(manifest: Record<string, unknown>): string {
  const { integrity: _ignored, ...rest } = manifest;
  return sha256Hex(canonicalJson(rest));
}

/** Deterministic SHA-256 over every file in dist/ (sorted relative path + file hash), excluding the manifest. */
export function distTreeDigest(distDir: string): string {
  const rows: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && !(path.dirname(full) === distDir && entry.name === PROVENANCE_FILE)) {
        rows.push(`${path.relative(distDir, full).split(path.sep).join('/')}\0${sha256File(full)}`);
      }
    }
  };
  walk(distDir);
  return sha256Hex(rows.join('\n') + '\n');
}

export function distDirPath(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

export function verifyProvenance(manifest: unknown, opts: {
  distDir?: string;
  packageVersion?: string;
  requireRelease?: boolean;
  runtimeNode?: string;
} = {}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const m = manifest as Partial<ProvenanceManifest> | null;
  if (!m || typeof m !== 'object') return { ok: false, errors: ['provenance manifest is missing or not an object'] };
  if (m.schemaVersion !== PROVENANCE_SCHEMA_VERSION) errors.push(`unsupported provenance schema ${String(m.schemaVersion)}`);
  for (const field of ['product', 'packageName', 'mcpVersion', 'gitCommit', 'buildTimestamp', 'nodeVersion', 'lockfileSha256', 'buildArtifactSha256'] as const) {
    if (!m[field] || typeof m[field] !== 'string') errors.push(`missing provenance field: ${field}`);
  }
  if (typeof m.integrity !== 'string' || manifestIntegrity(m as Record<string, unknown>) !== m.integrity) {
    errors.push('provenance integrity hash mismatch (manifest modified)');
  }
  if (opts.packageVersion && m.mcpVersion !== opts.packageVersion) {
    errors.push(`version mismatch: runtime manifest ${String(m.mcpVersion)} != package ${opts.packageVersion}`);
  }
  const distDir = opts.distDir ?? distDirPath();
  try {
    const actualDigest = distTreeDigest(distDir);
    if (m.buildArtifactSha256 && actualDigest !== m.buildArtifactSha256) {
      errors.push('build artifact digest mismatch: dist files differ from the provenance manifest');
    }
  } catch (e) {
    errors.push(`could not compute dist digest: ${(e as Error).message}`);
  }
  if (m.buildMode !== 'release' && m.buildMode !== 'test') errors.push(`invalid buildMode: ${String(m.buildMode)}`);
  if (opts.requireRelease) {
    if (m.buildMode !== 'release') errors.push(`production requires a release build (manifest buildMode=${String(m.buildMode)})`);
    if (m.gitDirty) errors.push('production requires a clean git worktree at build time');
    if (!m.signature) errors.push('production build is unsigned (provenance.signature missing)');
  }
  return { ok: errors.length === 0, errors };
}

export type RuntimeProvenance = {
  mode: 'production' | 'development';
  ok: boolean;
  errors: string[];
  manifest: ProvenanceManifest | null;
};

/** Startup guard: production refuses missing, tampered, mismatched or unsigned provenance; dev only warns. */
export function checkRuntimeProvenance(): RuntimeProvenance {
  const production = process.env.NODE_ENV === 'production' || process.env.PBT_GUARD_ENV === 'production';
  const dir = distDirPath();
  const manifestFile = path.join(dir, PROVENANCE_FILE);
  const errors: string[] = [];
  let manifest: ProvenanceManifest | null = null;
  let pkgVersion: string | undefined;
  try {
    const pkgPath = path.join(dir, '..', 'package.json');
    pkgVersion = (JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }).version;
  } catch { /* package.json unavailable in a bare dist deploy */ }
  if (!fs.existsSync(manifestFile)) {
    errors.push('provenance manifest is missing');
  } else {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as ProvenanceManifest;
      const v = verifyProvenance(manifest, { distDir: dir, packageVersion: pkgVersion, requireRelease: production });
      errors.push(...v.errors);
    } catch (e) {
      errors.push(`provenance manifest is unreadable: ${(e as Error).message}`);
    }
  }
  return { mode: production ? 'production' : 'development', ok: errors.length === 0, errors, manifest };
}

export function assertRuntimeProvenance(): RuntimeProvenance {
  const result = checkRuntimeProvenance();
  if (!result.ok && result.mode === 'production') {
    throw new Error(`Runtime provenance verification failed: ${result.errors.join('; ')}`);
  }
  return result;
}
