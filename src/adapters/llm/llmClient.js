/**
 * OpenAI-compatible chat caller with a hard cost fence.
 * - per-IP and global daily call budgets (judges may share one office IP, so
 *   the per-IP budget is generous and the global one is the real ceiling)
 * - prompt-hash cache so a repeated demo never pays twice
 * - returns parsed JSON or null; callers always have a rules fallback
 */

const crypto = require('crypto');

function isLLMConfigured() {
  return Boolean((process.env.LLM_API_KEY || '').trim());
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (_e) {
    return null;
  }
}

/**
 * @param {{clientIp?: string, rateLimits: object, cache: object, bypassBudget?: boolean}} ctx
 * @returns {null | ((messages: Array, opts?: object) => Promise<object|null>)}
 */
function createLLM(ctx) {
  if (!isLLMConfigured()) return null;
  const apiKey = process.env.LLM_API_KEY.trim();
  const baseUrl = (process.env.LLM_API_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  const model = (process.env.LLM_MODEL || 'deepseek-chat').trim();
  const effort = (process.env.LLM_REASONING_EFFORT || '').trim();
  const maxPerIp = Number(process.env.MAX_LLM_CALLS_PER_IP_PER_DAY || 60);
  const maxGlobal = Number(process.env.MAX_LLM_CALLS_PER_DAY || 3000);
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS || 70000);
  const { rateLimits, cache } = ctx;

  return async function callJson(messages, opts = {}) {
    const callModel = (opts.model && String(opts.model).trim()) || model;
    const callEffort =
      opts.reasoningEffort !== undefined ? String(opts.reasoningEffort || '').trim() : effort;
    const hash = `llm:${crypto.createHash('md5').update(callModel + JSON.stringify(messages)).digest('hex')}`;
    if (cache[hash] && cache[hash].json) return cache[hash].json;

    if (!ctx.bypassBudget) {
      const ipKey = `${dayKey()}:${ctx.clientIp || 'unknown'}`;
      const globalKey = `${dayKey()}:__all__`;
      if ((rateLimits[ipKey] || 0) >= maxPerIp || (rateLimits[globalKey] || 0) >= maxGlobal) return null;
      rateLimits[ipKey] = (rateLimits[ipKey] || 0) + 1;
      rateLimits[globalKey] = (rateLimits[globalKey] || 0) + 1;
    }

    const body = {
      model: callModel,
      messages,
      max_tokens: opts.maxTokens || 1400,
      temperature: opts.temperature === undefined ? 0.6 : opts.temperature,
      stream: false,
    };
    if (callEffort) body.reasoning_effort = callEffort;

    const callTimeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), callTimeoutMs);
    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      const json = extractJson(data?.choices?.[0]?.message?.content || '');
      if (json) cache[hash] = { ts: Date.now(), json };
      return json;
    } catch (_err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = { createLLM, isLLMConfigured, extractJson };
