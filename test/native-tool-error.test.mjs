import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeProviderCall, nativeToolCall } from '../dist/native-tool-error.js';

test('native tool compatibility boundary preserves successful values', async () => {
  const value = { content: [{ type: 'text', text: 'ok' }] };
  assert.equal(await nativeToolCall(async () => value), value);
});

test('native provider marker preserves successful values', async () => {
  const value = { provider: 'ok' };
  assert.equal(await nativeProviderCall(async () => value), value);
});

test('marked native provider exceptions become legacy CallTool error results', async () => {
  const result = await nativeToolCall(() => nativeProviderCall(async () => {
    throw new Error('provider failed');
  }));
  assert.deepEqual(result, {
    isError: true,
    content: [{ type: 'text', text: 'Error: provider failed' }]
  });
});

test('unmarked PBT contract failures remain request failures', async () => {
  await assert.rejects(
    () => nativeToolCall(async () => { throw new Error('contract invariant failed'); }),
    /contract invariant failed/
  );
});

test('native provider error results never expose an exception stack', async () => {
  const error = new Error('bounded failure');
  error.stack = 'SECRET STACK SHOULD NOT LEAK';
  const result = await nativeToolCall(() => nativeProviderCall(async () => { throw error; }));
  assert.equal(result.content[0].text, 'Error: bounded failure');
  assert.doesNotMatch(result.content[0].text, /SECRET STACK/);
});
