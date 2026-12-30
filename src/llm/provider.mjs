import { setTimeout as sleep } from 'node:timers/promises';

const retryable = new Set([429, 502, 503, 504]);
const fatal = new Set([401, 402, 403, 404]);
const numeric = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function validateConfig(config) {
  const url = new URL(config.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS endpoint without embedded credentials, query or fragment');
  }
  if (typeof config.model !== 'string' || !config.model.trim()) throw new Error('Model identifier is required');
  if (!Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 2) throw new Error('Invalid temperature');
  const bounds = { maxTokens: [1, 8192], timeoutMs: [1, 120000], maxAttempts: [1, 3], maxRetryDelayMs: [1, 60000], concurrency: [1, 10], repetitions: [1, 5] };
  for (const [field, [min, max]] of Object.entries(bounds)) {
    if (!Number.isInteger(config[field]) || config[field] < min || config[field] > max) throw new Error(`Invalid ${field}`);
  }
  if (!['development', 'evaluation'].includes(config.split)) throw new Error('Invalid split');
  return config;
}

function retryAfter(header, attempt) {
  const parsed = header && (Number.isFinite(Number(header)) ? 1000 * Number(header) : Date.parse(header) - Date.now());
  return Math.max(0, Number.isFinite(parsed) ? parsed : (500 * 2 ** (attempt - 1)) + Math.random() * 250);
}

export function provider(config, { key = process.env.ZEPHROUTER_API_KEY, fetchRequest = fetch } = {}) {
  validateConfig(config);
  if (!key) throw new Error('ZEPHROUTER_API_KEY is required for model calls');
  let cooldown = 0;
  let halt = null;
  return {
    get halt() { return halt; },
    async request(messages, attempt) {
      const start = performance.now();
      const time = () => Math.round(performance.now() - start);
      if (cooldown > Date.now()) await sleep(cooldown - Date.now());
      if (halt) return { issued: false, status: null, error: halt, durationMs: time(), retry: false };
      const startedAt = new Date().toISOString();
      try {
        const response = await fetchRequest(config.endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(config.timeoutMs),
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: config.model, messages, temperature: config.temperature, max_tokens: config.maxTokens }),
        });
        const raw = (await response.text()).replaceAll(key, '[REDACTED]');
        const transient = retryable.has(response.status);
        const delay = transient ? retryAfter(response.headers.get('retry-after'), attempt) : 0;
        if (fatal.has(response.status)) halt = `Provider HTTP ${response.status}`;
        if (delay > config.maxRetryDelayMs) halt = 'Provider retry delay exceeds experiment bound';
        if (response.status === 429 && !halt) cooldown = Math.max(cooldown, Date.now() + delay);
        let json;
        try { json = JSON.parse(raw); } catch { json = null; }
        return {
          issued: true, startedAt, status: response.status, durationMs: time(), raw,
          retry: transient && !halt && attempt < config.maxAttempts,
          retryDelayMs: delay,
          requestId: json?.id ?? json?.error?.request_id ?? null,
          reportedModel: typeof json?.model === 'string' ? json.model : null,
          finishReason: json?.choices?.[0]?.finish_reason ?? null,
          usage: json?.usage ? {
            inputTokens: numeric(json.usage.prompt_tokens),
            outputTokens: numeric(json.usage.completion_tokens),
            totalTokens: numeric(json.usage.total_tokens),
            reasoningTokens: numeric(json.usage.completion_tokens_details?.reasoning_tokens),
          } : null,
          costRupiah: response.headers.get('x-cost-rupiah')?.replaceAll(key, '[REDACTED]') ?? null,
        };
      } catch (error) {
        const reason = String(error.cause?.code ?? error.name).replaceAll(key, '[REDACTED]');
        // A client-side timeout or network error may occur after gateway receipt.
        return { issued: true, startedAt, status: null, error: reason, durationMs: time(), retry: false };
      }
    },
  };
}
