import { randomUUID } from 'node:crypto';

export function normalizeProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Profile must be an object.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) throw new TypeError('Profile name must contain 1–80 characters.');
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (!apiKey) throw new TypeError('API key is required.');
  const raw = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '';
  let url;
  try { url = new URL(raw); } catch { throw new TypeError('A valid base URL is required.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new TypeError('Remote LLM endpoints must use HTTPS.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('Base URL must not contain credentials, query parameters, or fragments.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  const defaultModel = typeof input.defaultModel === 'string' ? input.defaultModel.trim() : '';
  const customHeaders = input.customHeaders ?? {};
  if (!customHeaders || typeof customHeaders !== 'object' || Array.isArray(customHeaders)) {
    throw new TypeError('Custom headers must be a JSON object.');
  }
  for (const [key, value] of Object.entries(customHeaders)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || typeof value !== 'string' || /[\r\n]/.test(value)) {
      throw new TypeError('Invalid custom HTTP header.');
    }
  }
  return {
    id: input.id ?? randomUUID(),
    name,
    baseUrl: url.toString().replace(/\/$/, ''),
    apiKey,
    defaultModel,
    customHeaders,
  };
}

export function publicProfile(profile) {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    defaultModel: profile.defaultModel,
    hasApiKey: Boolean(profile.apiKey),
    apiKeyPreview: profile.apiKey ? '••••••' : '',
  };
}
