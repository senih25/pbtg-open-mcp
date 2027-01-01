import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFormApprovalAsk,
  getElicitationSupport,
  requestApprovalUrlConsent,
} from '../dist/elicitation.js';

function mockServer(capabilities, result = { action: 'accept', content: { approve: true } }) {
  const calls = [];
  return {
    calls,
    getClientCapabilities: () => capabilities,
    async elicitInput(params) { calls.push(params); return result; },
  };
}

test('missing elicitation capability is reported as unavailable', () => {
  assert.deepEqual(getElicitationSupport(undefined), { declared: false, form: false, url: false });
  assert.deepEqual(getElicitationSupport({}), { declared: false, form: false, url: false });
});

test('empty elicitation capability retains MCP form-mode backward compatibility only', () => {
  assert.deepEqual(getElicitationSupport({ elicitation: {} }), { declared: true, form: true, url: false });
});

test('form-only and URL-only capabilities are never conflated', () => {
  assert.deepEqual(getElicitationSupport({ elicitation: { form: {} } }), { declared: true, form: true, url: false });
  assert.deepEqual(getElicitationSupport({ elicitation: { url: {} } }), { declared: true, form: false, url: true });
  assert.deepEqual(getElicitationSupport({ elicitation: { form: {}, url: {} } }), { declared: true, form: true, url: true });
});

test('form approval asks only when form mode is explicitly supported', async () => {
  const noCapability = mockServer(undefined);
  assert.equal(await createFormApprovalAsk(noCapability)('test'), null);
  assert.equal(noCapability.calls.length, 0);

  const urlOnly = mockServer({ elicitation: { url: {} } });
  assert.equal(await createFormApprovalAsk(urlOnly)('test'), null);
  assert.equal(urlOnly.calls.length, 0);

  const formOnly = mockServer({ elicitation: { form: {} } });
  assert.equal(await createFormApprovalAsk(formOnly)('confirm action'), true);
  assert.deepEqual(formOnly.calls[0], {
    mode: 'form',
    message: 'confirm action',
    requestedSchema: {
      type: 'object',
      properties: { approve: { type: 'boolean', title: 'Approve this action?' } },
      required: ['approve'],
    },
  });
});

test('form decline, cancel and false approval never allow the action', async () => {
  for (const result of [
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { approve: false } },
    { action: 'accept', content: {} },
  ]) {
    const server = mockServer({ elicitation: { form: {} } }, result);
    assert.equal(await createFormApprovalAsk(server)('test'), false);
  }
});

test('form elicitation transport errors fail closed', async () => {
  const server = {
    getClientCapabilities: () => ({ elicitation: { form: {} } }),
    async elicitInput() { throw new Error('transport unavailable'); },
  };
  assert.equal(await createFormApprovalAsk(server)('test'), null);
});

test('URL mode requires explicit URL capability, HTTPS and an exact allowlisted host', async () => {
  const noUrl = mockServer({ elicitation: { form: {} } });
  assert.deepEqual(await requestApprovalUrlConsent(noUrl, {
    url: 'https://approval.example.test/approve',
    message: 'Review this action',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
    allowedHosts: ['approval.example.test'],
  }), { status: 'UNSUPPORTED' });
  assert.equal(noUrl.calls.length, 0);

  const urlOnly = mockServer({ elicitation: { url: {} } });
  assert.deepEqual(await requestApprovalUrlConsent(urlOnly, {
    url: 'https://approval.example.test/approve?id=opaque',
    message: 'Review this action',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
    allowedHosts: ['approval.example.test'],
  }), { status: 'CONSENTED_TO_OPEN_URL' });
  assert.deepEqual(urlOnly.calls[0], {
    mode: 'url',
    url: 'https://approval.example.test/approve?id=opaque',
    message: 'Review this action',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
  });
});

test('URL-mode accept is navigation consent only, not an action approval', async () => {
  const server = mockServer({ elicitation: { url: {} } });
  const result = await requestApprovalUrlConsent(server, {
    url: 'https://approval.example.test/approve',
    message: 'Open the independent approval page',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
    allowedHosts: ['approval.example.test'],
  });
  assert.equal(result.status, 'CONSENTED_TO_OPEN_URL');
  assert.equal('approved' in result, false);
  assert.equal('executionAllowed' in result, false);
});

test('URL-mode decline and cancel remain distinct non-authorizing outcomes', async () => {
  const base = {
    url: 'https://approval.example.test/approve',
    message: 'Review this action',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
    allowedHosts: ['approval.example.test'],
  };
  for (const [result, expected] of [
    [{ action: 'decline' }, 'DECLINED'],
    [{ action: 'cancel' }, 'CANCELLED'],
  ]) {
    const server = mockServer({ elicitation: { url: {} } }, result);
    assert.deepEqual(await requestApprovalUrlConsent(server, base), { status: expected });
  }
});

test('URL mode rejects insecure, unallowlisted, credential-bearing or malformed links', async () => {
  const server = mockServer({ elicitation: { url: {} } });
  const base = {
    message: 'Review this action',
    elicitationId: '2c4a7b20-16ec-4c0e-9f72-cd307e14f041',
    allowedHosts: ['approval.example.test'],
  };
  for (const url of [
    'http://approval.example.test/approve',
    'https://evil.example.test/approve',
    'https://user:pass@approval.example.test/approve',
    'https://approval.example.test/approve#token',
    'not a url',
  ]) {
    assert.deepEqual(await requestApprovalUrlConsent(server, { ...base, url }), { status: 'FAILED_CLOSED' }, url);
  }
  assert.equal(server.calls.length, 0);
});
