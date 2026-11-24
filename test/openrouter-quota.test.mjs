import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpenRouter, readOpenRouterQuota } from '../src/openrouter-quota.mjs';

test('OpenRouter reports key quota, unlimited usage, or account credits', async () => {
  assert.equal(isOpenRouter('openai-compatible', 'https://openrouter.ai/api/v1/'), true);
  assert.equal(isOpenRouter('openai-compatible', 'https://openrouter.ai.example.com/api/v1'), false);
  for (const [managementKey, endpoint, data, label] of [
    [undefined, 'key', { limit: 20, limit_remaining: 7.5 }, 'OpenRouter 37% left (key)'],
    [undefined, 'key', { limit: null, usage: 2.35 }, 'OpenRouter $2.35 used (key)'],
    ['management', 'credits', { total_credits: 20, total_usage: 5 }, 'OpenRouter 75% left (account)'],
  ]) {
    const actual = await readOpenRouterQuota({
      key: 'chat', managementKey, signal: new AbortController().signal,
      request: async (url, options) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/' + endpoint);
        assert.equal(options.headers.Authorization, 'Bearer ' + (managementKey || 'chat'));
        assert.equal(options.redirect, 'error');
        return Response.json({ data });
      },
    });
    assert.equal(actual, label);
  }
});
