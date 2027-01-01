// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
const REASONS = new Set([
  'API_UNAVAILABLE', 'SUMMARY_READ_FAILED', 'SUMMARY_INVALID',
  'SUMMARY_INCOMPLETE', 'UNSUPPORTED_SCHEMA', 'PROVENANCE_UNVERIFIED'
]);
const PROFILES = new Set(['standard', 'strict', 'custom', 'unknown']);
const MODES = new Set(['enforce', 'monitor', 'unknown']);
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const FINGERPRINT = /^sha256:[a-f0-9]{64}$/;
const SCOPE = 'effective-enforcement-policy-v2';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function unavailable(reason: unknown) {
  return Object.freeze({ available: false, reason: typeof reason === 'string' && REASONS.has(reason) ? reason : 'SUMMARY_INVALID' });
}

/** Read and allowlist the immutable summary from the exact Guard instance used for enforcement. */
export function readGuardPolicySummary(guard: { getPolicySummary?: () => unknown } | null | undefined) {
  if (!guard || typeof guard.getPolicySummary !== 'function') return unavailable('API_UNAVAILABLE');
  let value: unknown;
  try { value = guard.getPolicySummary(); } catch { return unavailable('SUMMARY_READ_FAILED'); }
  try {
    if (!isRecord(value)) return unavailable('SUMMARY_INVALID');
    if (value.available === false) return unavailable(value.reason);
    const required = ['available', 'schemaVersion', 'source', 'profile', 'mode', 'askFallback', 'loadedAt', 'fingerprint', 'fingerprintScope'];
    if (required.some(key => !Object.hasOwn(value, key))) return unavailable('SUMMARY_INCOMPLETE');
    if (value.schemaVersion !== 2) return unavailable('UNSUPPORTED_SCHEMA');
    if (value.source !== 'in-memory-guard-instance') return unavailable('PROVENANCE_UNVERIFIED');
    if (value.available !== true ||
        value.fingerprintScope !== SCOPE ||
        typeof value.profile !== 'string' || !PROFILES.has(value.profile) ||
        typeof value.mode !== 'string' || !MODES.has(value.mode) ||
        value.askFallback !== 'deny' ||
        typeof value.loadedAt !== 'string' || !ISO_UTC.test(value.loadedAt) ||
        Number.isNaN(Date.parse(value.loadedAt)) ||
        typeof value.fingerprint !== 'string' || !FINGERPRINT.test(value.fingerprint)) {
      return unavailable('SUMMARY_INVALID');
    }
    return Object.freeze({
      available: true,
      schemaVersion: 2,
      source: 'in-memory-guard-instance',
      profile: value.profile,
      mode: value.mode,
      askFallback: 'deny',
      loadedAt: value.loadedAt,
      fingerprint: value.fingerprint,
      fingerprintScope: SCOPE
    });
  } catch {
    return unavailable('SUMMARY_INVALID');
  }
}
