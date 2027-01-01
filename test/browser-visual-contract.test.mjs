import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { PNG } from 'pngjs';

const root = path.resolve(import.meta.dirname, '..');
for (const required of ['guard/index.mjs', 'guard/cli.mjs']) {
  if (!fs.existsSync(path.join(root, required))) {
    throw new Error(`Guarded visual contracts need the proprietary PBT-G tree at ${path.join(root, 'guard')} (${required} missing). Run them from the private pbt-guard-pro CI or mount guard/ locally.`);
  }
}
const text = result => (result.content ?? []).map(item => item.text ?? '').join('\n');
const pageIds = result => [...text(result).matchAll(/^(\d+):/gm)].map(match => Number(match[1]));

async function settleWithin(promise, timeoutMs) {
  let timer;
  try {
    return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function pixel(png, x, y) {
  const offset = (png.width * y + x) * 4;
  return [...png.data.subarray(offset, offset + 4)];
}
function assertPixel(png, x, y, scale, expected, label) {
  const px = Math.round(x * scale);
  const py = Math.round(y * scale);
  assert.deepEqual(pixel(png, px, py), expected, label + ' pixel at CSS ' + x + ',' + y + ' (DPR ' + scale + ')');
}

function expectedGolden(width, height, dpr) {
  const mobile = width <= 600;
  const panel = mobile ? { x: width * 0.05, y: height * 0.10, width: width * 0.90, height: height * 0.70 } : { x: width * 0.10, y: height * 0.20, width: width * 0.80, height: height * 0.50 };
  const accent = { x: panel.x + panel.width * (mobile ? 0.70 : 0.80), y: panel.y + panel.height * (mobile ? 0.75 : 0.80), width: panel.width * (mobile ? 0.30 : 0.20), height: panel.height * (mobile ? 0.25 : 0.20) };
  const png = new PNG({ width: Math.round(width * dpr), height: Math.round(height * dpr) });
  const colors = { background: mobile ? [16, 32, 24, 255] : [12, 18, 28, 255], panel: [36, 99, 235, 255], accent: [245, 158, 11, 255] };
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const inPanel = x >= Math.round(panel.x * dpr) && x < Math.round((panel.x + panel.width) * dpr) && y >= Math.round(panel.y * dpr) && y < Math.round((panel.y + panel.height) * dpr);
    const inAccent = x >= Math.round(accent.x * dpr) && x < Math.round((accent.x + accent.width) * dpr) && y >= Math.round(accent.y * dpr) && y < Math.round((accent.y + accent.height) * dpr);
    png.data.set(inAccent ? colors.accent : inPanel ? colors.panel : colors.background, (png.width * y + x) * 4);
  }
  return { png, panel, accent };
}
function compareGolden(actual, expected, { channelTolerance = 2, maxDifferentPixelRatio = 0.001 } = {}) {
  assert.equal(actual.width, expected.width, 'golden image width');
  assert.equal(actual.height, expected.height, 'golden image height');
  let differentPixels = 0, maxChannelDelta = 0; const samples = [];
  for (let offset = 0; offset < actual.data.length; offset += 4) {
    let different = false;
    for (let channel = 0; channel < 4; channel++) {
      const delta = Math.abs(actual.data[offset + channel] - expected.data[offset + channel]);
      maxChannelDelta = Math.max(maxChannelDelta, delta);
      if (delta > channelTolerance) different = true;
    }
    if (different) { differentPixels++; if (samples.length < 8) samples.push({ x: ((offset / 4) % actual.width), y: Math.floor((offset / 4) / actual.width), actual: [...actual.data.subarray(offset, offset + 4)], expected: [...expected.data.subarray(offset, offset + 4)] }); }
  }
  const totalPixels = actual.width * actual.height, ratio = differentPixels / totalPixels;
  assert.ok(ratio <= maxDifferentPixelRatio, 'golden diff exceeded budget: ' + differentPixels + '/' + totalPixels + ' pixels (' + (ratio * 100).toFixed(4) + '%), max channel delta ' + maxChannelDelta + '; samples=' + JSON.stringify(samples));
  return { differentPixels, totalPixels, differentPixelRatio: ratio, maxChannelDelta, channelTolerance, maxDifferentPixelRatio };
}

test('PBT-G browser visual contracts: desktop and mobile viewport rendering', { timeout: 180000 }, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbtg-visual-'));
  const workspaceRoot = path.join(os.homedir(), 'PBT-Workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = fs.mkdtempSync(path.join(workspaceRoot, 'visual-contract-'));
  const auditLog = path.join(temp, 'audit.jsonl');
  const artifactDir = process.env.PBT_VISUAL_ARTIFACT_DIR;
  if (artifactDir) fs.mkdirSync(artifactDir, { recursive: true });
  const evidence = [];
  const policyFile = path.join(temp, 'policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({
    profile: 'standard',
    workspaceRoots: [workspace],
    auditLog,
  }));

  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
    '*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}' +
    'body{background:rgb(12,18,28)}' +
    '#panel{position:absolute;left:10%;top:20%;width:80%;height:50%;background:rgb(36,99,235);border:0}' +
    '#accent{position:absolute;right:0;bottom:0;width:20%;height:20%;background:rgb(245,158,11)}' +
    '@media(max-width:600px){body{background:rgb(16,32,24)}#panel{left:5%;top:10%;width:90%;height:70%}#accent{width:30%;height:25%}}' +
    '</style></head><body><main id="panel"><div id="accent"></div></main></body></html>';

  const server = http.createServer((req, res) => {
    if (req.url !== '/fixture') { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'",
    });
    res.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const client = new Client({ name: 'pbtg-visual-contract', version: '1.0.0' }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({
    action: 'accept',
    content: { approve: true },
  }));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, 'dist/index.js')],
    stderr: 'inherit',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PBT_"))),
      PBT_GUARD_POLICY: policyFile,
      // Test-only mode: guarded integration tests use synthetic fixtures and no real Polar license.
      PBT_GUARD_REQUIRE_LICENSE: '0',
      PBT_CHROME_ARGS: JSON.stringify(['--headless', '--isolated', '--no-usage-statistics']),
    },
  });
  await client.connect(transport);
  let pageId;
  t.after(async () => {
    if (pageId !== undefined) {
      try { await settleWithin(client.callTool({ name: 'browser_close_page', arguments: { pageId } }), 5000); } catch {}
    }
    await settleWithin(client.close(), 5000);
    server.closeAllConnections();
    await settleWithin(new Promise(resolve => server.close(resolve)), 5000);
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(temp, { recursive: true, force: true });
  });


  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port + '/fixture';
  const opened = await client.callTool({ name: 'browser_new_page', arguments: { url } });
  assert.notEqual(opened.isError, true, text(opened));
  const ids = pageIds(opened);
  assert.ok(ids.length > 0, 'the browser must expose the isolated fixture page');
  pageId = opened.structuredContent?.pageId ?? ids.at(-1) ?? 1;

  async function capture(name, width, height) {
    const resized = await client.callTool({
      name: 'browser_emulate',
      arguments: { pageId, viewport: width + 'x' + height + 'x1' + (width <= 600 ? ',mobile,touch' : '') },
    });
    assert.notEqual(resized.isError, true, text(resized));

    const metrics = await client.callTool({
      name: 'browser_evaluate_script',
      arguments: {
        pageId,
        function: '() => { const panel=document.querySelector("#panel").getBoundingClientRect(); ' +
          'const accent=document.querySelector("#accent").getBoundingClientRect(); return {' +
          'width:innerWidth,height:innerHeight,dpr:devicePixelRatio,mobile:matchMedia("(max-width:600px)").matches,' +
          'panel:{x:panel.x,y:panel.y,width:panel.width,height:panel.height},accent:{width:accent.width,height:accent.height}}; }',
        waitForStableDom: true,
      },
    });
    assert.notEqual(metrics.isError, true, text(metrics));
    const raw = text(metrics);
    const start = raw.indexOf('{"width":');
    const end = start < 0 ? -1 : raw.indexOf('}}', start) + 2;
    assert.ok(start >= 0 && end > start, 'viewport metrics must contain JSON: ' + raw);
    const layout = JSON.parse(raw.slice(start, end));
    assert.equal(layout.width, width);
    assert.equal(layout.height, height);
    assert.equal(layout.mobile, width <= 600);
    const expected = expectedGolden(width, height, layout.dpr);
    const regressionProbe = PNG.sync.read(PNG.sync.write(expected.png));
    for (let i = 0; i < Math.ceil(width * height * 0.01); i++) regressionProbe.data[i * 4] ^= 255;
    assert.throws(() => compareGolden(regressionProbe, expected.png), /golden diff exceeded budget/,
      'the comparator must reject a deliberate 1% visual regression');
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(layout.panel[key] - expected.panel[key]) <= 1, name + ' panel ' + key + ' deviates from contract');
    }
    for (const key of ['width', 'height']) {
      assert.ok(Math.abs(layout.accent[key] - expected.accent[key]) <= 1, name + ' accent ' + key + ' deviates from contract');
    }

    const filePath = path.join(workspace, name + '.png');
    const screenshot = await client.callTool({
      name: 'browser_take_screenshot',
      arguments: { pageId, filePath, format: 'png', fullPage: false },
    });
    assert.notEqual(screenshot.isError, true, text(screenshot));
    assert.ok(fs.existsSync(filePath), name + ' screenshot must be written');
    const imageBytes = fs.readFileSync(filePath);
    const png = PNG.sync.read(imageBytes);
    assert.ok(layout.dpr > 0, name + ' device scale factor');
    assert.equal(png.width, Math.round(width * layout.dpr), name + ' screenshot pixel width');
    assert.equal(png.height, Math.round(height * layout.dpr), name + ' screenshot pixel height');
    const item = { name, width: png.width, height: png.height, cssWidth: width, cssHeight: height, dpr: layout.dpr, sha256: crypto.createHash('sha256').update(imageBytes).digest('hex') };
    if (artifactDir) { fs.copyFileSync(filePath, path.join(artifactDir, name + '.png')); fs.writeFileSync(path.join(artifactDir, name + '-golden.png'), PNG.sync.write(expected.png)); }
    const goldenDiff = compareGolden(png, expected.png);
    item.goldenDiff = goldenDiff;
    evidence.push(item);
    if (artifactDir) {
      fs.copyFileSync(filePath, path.join(artifactDir, name + '.png'));
      fs.writeFileSync(path.join(artifactDir, name + '-golden.png'), PNG.sync.write(expected.png));
    }
    return { png, layout, filePath, goldenDiff };
  }

  const desktop = await capture('desktop-1280x800', 1280, 800);
  assertPixel(desktop.png, 4, 4, desktop.layout.dpr, [12, 18, 28, 255], 'desktop page background');
  assertPixel(desktop.png, 640, 360, desktop.layout.dpr, [36, 99, 235, 255], 'desktop primary panel');
  assertPixel(desktop.png, 1100, 500, desktop.layout.dpr, [245, 158, 11, 255], 'desktop accent block');

  const mobile = await capture('mobile-390x844', 390, 844);
  assertPixel(mobile.png, 4, 4, mobile.layout.dpr, [16, 32, 24, 255], 'mobile page background');
  assertPixel(mobile.png, 195, 400, mobile.layout.dpr, [36, 99, 235, 255], 'mobile primary panel');
  assertPixel(mobile.png, 350, 650, mobile.layout.dpr, [245, 158, 11, 255], 'mobile accent block');

  assert.ok(desktop.layout.panel.width > mobile.layout.panel.width,
    'the mobile breakpoint must reduce the panel width');
  assert.ok(mobile.layout.panel.height > desktop.layout.panel.height,
    'the mobile breakpoint must increase the panel height');
  assert.ok(fs.statSync(desktop.filePath).size > 1000);
  assert.ok(fs.statSync(mobile.filePath).size > 1000);

  const auditVerification = execFileSync(process.execPath, [path.join(root, 'guard/cli.mjs'), 'verify', auditLog], { encoding: 'utf8' }).trim();
  assert.match(auditVerification, /^OK: \d+ entries, chain intact/);
  if (artifactDir) fs.writeFileSync(path.join(artifactDir, 'visual-contract-report.json'), JSON.stringify({ status: 'PASS', browser: 'Chrome via chrome-devtools-mcp@1.17.0', fixture: 'loopback-only synthetic HTML', comparison: 'deterministic generated golden PNG; 2/255 channel tolerance; 0.1% differing-pixel budget', viewports: evidence, auditVerification }, null, 2) + '\n');
});
