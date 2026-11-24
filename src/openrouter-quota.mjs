const base = 'https://openrouter.ai/api/v1/';

export function isOpenRouter(provider, endpoint) {
  if (provider !== 'openai-compatible') return false;
  try {
    const url = new URL(endpoint);
    return url.origin === 'https://openrouter.ai' && url.pathname.replace(/\/+$/, '') === '/api/v1';
  } catch {
    return false;
  }
}

export async function readOpenRouterQuota({ key, managementKey, signal, request = fetch }) {
  const token = managementKey || key;
  if (!token) return 'OpenRouter quota unavailable';
  const response = await request(base + (managementKey ? 'credits' : 'key'), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
  });
  if (!response.ok) return 'OpenRouter quota unavailable';
  const { data } = await response.json();
  const limit = managementKey ? data?.total_credits : data?.limit;
  const remaining = managementKey ? limit - data?.total_usage : data?.limit_remaining;
  if (Number.isFinite(limit) && limit > 0 && Number.isFinite(remaining)) {
    const percent = Math.min(100, Math.max(0, remaining / limit * 100));
    const label = percent > 0 && percent < 1 ? '<1' : Math.floor(percent);
    return `OpenRouter ${label}% left (${managementKey ? 'account' : 'key'})`;
  }
  if (!managementKey && limit === null && Number.isFinite(data?.usage) && data.usage >= 0) {
    return `OpenRouter $${data.usage.toFixed(2)} used (key)`;
  }
  return 'OpenRouter quota unavailable';
}
