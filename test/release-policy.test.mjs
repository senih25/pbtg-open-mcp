import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertConsumerAudit, assertConsumerDependencyPolicy, assertNoDesktopCommander } from '../scripts/release-policy.mjs';

test('the consumer install must not contain Desktop Commander, nested copies and aliased installs included', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-no-dc-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tree = (...parts) => {
    const nm = path.join(dir, ...parts, 'node_modules');
    fs.mkdirSync(path.join(nm, 'a', 'node_modules', '@wonderwhy-er', 'other'), { recursive: true });
    fs.writeFileSync(path.join(nm, 'a', 'package.json'), JSON.stringify({ name: 'a' }));
    return nm;
  };
  assert.doesNotThrow(() => assertNoDesktopCommander(tree('clean')));
  for (const at of [['@wonderwhy-er', 'desktop-commander'], ['x', 'node_modules', '@wonderwhy-er', 'desktop-commander']]) {
    const nm = tree(at.join('-'));
    fs.mkdirSync(path.join(nm, ...at), { recursive: true });
    assert.throws(() => assertNoDesktopCommander(nm), /Release blocked: the consumer install contains Desktop Commander/, at.join('/'));
  }
  for (const at of [['dc-alias'], ['@s', 'dc-alias'], ['x', 'node_modules', 'dc-alias']]) { // "dc-alias": "npm:@wonderwhy-er/desktop-commander@…"
    const nm = tree(`alias-${at.join('-')}`);
    fs.mkdirSync(path.join(nm, ...at), { recursive: true });
    fs.writeFileSync(path.join(nm, ...at, 'package.json'), JSON.stringify({ name: '@wonderwhy-er/desktop-commander' }));
    assert.throws(() => assertNoDesktopCommander(nm), /Release blocked: the consumer install contains Desktop Commander/, at.join('/'));
  }
  const flat = path.join(dir, 'flat'); fs.mkdirSync(flat); // what a listing that ignores `recursive` (Node 20.0) looks like
  fs.writeFileSync(path.join(flat, '.package-lock.json'), '{}');
  assert.throws(() => assertNoDesktopCommander(flat), /not listed recursively/);
});

test('consumer dependency policy accepts packages without root overrides', () => {
  assert.doesNotThrow(() => assertConsumerDependencyPolicy({ dependencies: { a: '1.0.0' } }));
});

test('consumer dependency policy fails closed when release depends on root-only overrides', () => {
  assert.throws(
    () => assertConsumerDependencyPolicy({
      overrides: {
        sharp: '0.35.5',
        'md-to-pdf': { chokidar: '4.0.3' }
      }
    }),
    /consumers do not inherit.*root overrides.*md-to-pdf, sharp/i
  );
});

const report = (counts, extra = {}) => ({
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0, ...counts } },
  ...extra
});

test('consumer audit passes when nothing reaches the release threshold', () => {
  assert.equal(assertConsumerAudit(report({ low: 1, moderate: 2, total: 3 })).total, 3);
});

test('consumer audit fails on high and critical findings and names the packages', () => {
  assert.throws(
    () => assertConsumerAudit(report({ high: 6, moderate: 2, total: 8 }, { vulnerabilities: { sharp: {}, braces: {} } })),
    /consumer install.*6 high-or-higher.*moderate 2, high 6.*braces, sharp/
  );
  assert.throws(() => assertConsumerAudit(report({ critical: 1, total: 1 })), /1 high-or-higher/);
});

test('consumer audit honours a stricter threshold', () => {
  assert.throws(() => assertConsumerAudit(report({ moderate: 2, total: 2 }), 'moderate'), /2 moderate-or-higher/);
  assert.throws(() => assertConsumerAudit(report({}), 'severe'), /Unknown audit level/);
});

test('consumer audit fails closed without a complete report', () => {
  for (const bad of [undefined, {}, { error: { code: 'ENOTFOUND', summary: 'request failed' } }, { metadata: { vulnerabilities: { high: 0 } } }]) {
    assert.throws(() => assertConsumerAudit(bad), /no complete report/);
  }
  assert.throws(() => assertConsumerAudit({ error: { code: 'ENOTFOUND', summary: 'request failed' } }), /request failed/);
});

test('consumer audit reports why npm returned no report', () => {
  assert.throws(
    () => assertConsumerAudit({ message: 'request to registry failed, reason: connect ECONNREFUSED', error: { summary: '', detail: '' } }),
    /no complete report \(request to registry failed, reason: connect ECONNREFUSED\)/
  );
});
