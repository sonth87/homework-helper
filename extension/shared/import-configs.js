// Parse API-config import payloads: a JSON array / single object /
// { apiConfigs: [...] } export, or a pasted `curl` example. Pure logic (no DOM,
// no storage) so it can be unit-tested in isolation.

import { DEFAULT_PROVIDERS } from './storage.js';

const KNOWN_PROVIDERS = new Set(DEFAULT_PROVIDERS.map((p) => p.id));
const pick = (obj, keys) => {
  for (const k of keys) {
    if (typeof obj[k] === 'string' && obj[k].trim()) return obj[k].trim();
  }
  return '';
};

/** Normalise one loose record into a config shape, or null if unusable. */
export function normalizeImportedConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const apiKey = pick(raw, ['apiKey', 'api_key', 'apikey', 'key', 'token'])
    .replace(/^Bearer\s+/i, '')
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
  const baseUrl = pick(raw, ['baseUrl', 'base_url', 'baseURL', 'endpoint', 'url']);
  const model = pick(raw, ['model', 'modelId', 'model_id']);
  const label = pick(raw, ['label', 'name', 'nickname']);
  let provider = pick(raw, ['provider', 'type']).toLowerCase();
  if (provider === 'anthropic') provider = 'claude';
  if (provider === 'google') provider = 'gemini';
  if (!KNOWN_PROVIDERS.has(provider)) provider = baseUrl ? 'custom' : '';
  if (!provider || (!apiKey && !baseUrl)) return null;

  const def = DEFAULT_PROVIDERS.find((p) => p.id === provider);
  return {
    provider,
    model: model || def?.models?.[0]?.id || '',
    apiKey,
    baseUrl: baseUrl || (def?.requiresBaseUrl ? def.defaultBaseUrl : ''),
    label,
    isEnabled: raw.isEnabled !== false,
  };
}

function parseCurl(text) {
  if (!/^\s*curl\b/i.test(text)) return null;
  const url = text.match(/https?:\/\/[^\s'"\\]+/)?.[0];
  if (!url) return null;
  const key = text.match(/Authorization:\s*Bearer\s+([^\s'"\\]+)/i)?.[1]
    || text.match(/x-api-key:\s*([^\s'"\\]+)/i)?.[1] || '';
  const model = text.match(/"model"\s*:\s*"([^"]+)"/)?.[1] || '';
  return [{ provider: /anthropic\.com/.test(url) ? 'claude' : 'custom', baseUrl: url, apiKey: key, model }];
}

/**
 * @returns {{ configs: object[], error: 'empty'|'parse'|null }}
 */
export function parseImportText(text) {
  const src = String(text || '').trim();
  if (!src) return { configs: [], error: 'empty' };

  let list = parseCurl(src);
  if (!list) {
    let data;
    try { data = JSON.parse(src); } catch { return { configs: [], error: 'parse' }; }
    list = Array.isArray(data) ? data
      : Array.isArray(data?.apiConfigs) ? data.apiConfigs
      : [data];
  }
  const configs = list.map(normalizeImportedConfig).filter(Boolean);
  return { configs, error: configs.length ? null : 'parse' };
}

/** Same account+endpoint+model already saved? Used to skip duplicates. */
export const configSignature = (c) =>
  [c.provider, (c.baseUrl || '').replace(/\/+$/, ''), c.apiKey, c.model].join('|');
