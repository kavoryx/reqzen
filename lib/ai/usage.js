// AI usage meter and daily budget (step S33b, doc 13 G4/G19).
//
// Counts the tokens the AI features use, per provider per local day, so cost stays visible and a daily budget can stop a run.
//   - Providers that report token counts are used as reported. Others are estimated (about 4 characters per token) and flagged.
//   - A local model has no per-token charge, so its cost is 0. For any other provider the cost is "Data unavailable" (null) until prices are
//     configured; the meter never guesses a price.
//   - Only counts are stored: no prompts, no answers, no keys. File: ai-usage.json, kept for 31 days.
//
//   const meter = createMeter({ file, prices })
//   meter.assertWithinBudget({ dailyTokens, estimatedTokens })   throws BudgetExceededError with a message the user can act on
//   meter.record({ provider, model, promptTokens, completionTokens, reported })
//   meter.today() / meter.previewPlan({...})

const storage = require('../storage');

const RETENTION_DAYS = 31;
const MAX_BUDGET = 1_000_000_000;

class BudgetExceededError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'BudgetExceededError';
    this.code = 'E_AI_BUDGET';
    Object.assign(this, details);
  }
}

const estimateTokens = (text) => Math.ceil(String(text === undefined || text === null ? '' : text).length / 4);

function dayKey(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Normalises a saved daily budget: a whole number of tokens from 0 (no limit) up to 1,000,000,000. Anything else is 0. */
function sanitizeBudget(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isInteger(n) && n >= 0 && n <= MAX_BUDGET ? n : 0;
}

/** Cost in the price's currency units, 0 for a local model, or null ("Data unavailable") when there is no price. */
function costOf(provider, promptTokens, completionTokens, prices = {}) {
  if (provider === 'local') return 0;
  const price = prices && prices[provider];
  if (!price || !Number.isFinite(price.inputPer1k) || !Number.isFinite(price.outputPer1k) || price.inputPer1k < 0 || price.outputPer1k < 0) return null;
  return round(((promptTokens / 1000) * price.inputPer1k) + ((completionTokens / 1000) * price.outputPer1k));
}
const round = (n) => Math.round(n * 1e6) / 1e6;

function emptyStore() { return { version: 1, days: {} }; }

function createMeter({ file, prices = {}, now = Date.now } = {}) {
  function load() {
    if (!file) return emptyStore();
    try {
      const data = storage.readJson(file);
      return data && typeof data === 'object' && data.days && typeof data.days === 'object' ? { version: 1, days: data.days } : emptyStore();
    } catch { return emptyStore(); }
  }

  function save(store) {
    if (!file) return;
    const keep = Object.keys(store.days).sort().slice(-RETENTION_DAYS);
    const days = {};
    for (const k of keep) days[k] = store.days[k];
    try { storage.writeJson(file, { version: 1, days }, { backups: false, pretty: false }); } catch (error) { console.error('Could not save AI usage:', error); }
  }

  function record({ provider = 'local', model = '', promptTokens = 0, completionTokens = 0, reported = false } = {}) {
    const p = Math.max(0, Math.floor(Number(promptTokens) || 0));
    const c = Math.max(0, Math.floor(Number(completionTokens) || 0));
    const store = load();
    const day = store.days[dayKey(now())] || (store.days[dayKey(now())] = {});
    const key = String(provider).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'local';
    const row = day[key] || (day[key] = { calls: 0, promptTokens: 0, completionTokens: 0, estimatedCalls: 0, models: [] });
    row.calls += 1;
    row.promptTokens += p;
    row.completionTokens += c;
    if (!reported) row.estimatedCalls += 1;
    const m = String(model || '').slice(0, 160);
    if (m && !row.models.includes(m) && row.models.length < 10) row.models.push(m);
    save(store);
    return { provider: key, promptTokens: p, completionTokens: c };
  }

  function today() {
    const store = load();
    const day = store.days[dayKey(now())] || {};
    const providers = {};
    let tokens = 0, calls = 0, estimated = 0, cost = 0, costComplete = true;
    for (const [name, row] of Object.entries(day)) {
      const t = row.promptTokens + row.completionTokens;
      const c = costOf(name, row.promptTokens, row.completionTokens, prices);
      providers[name] = { calls: row.calls, promptTokens: row.promptTokens, completionTokens: row.completionTokens, tokens: t, estimatedCalls: row.estimatedCalls, cost: c };
      tokens += t; calls += row.calls; estimated += row.estimatedCalls;
      if (c === null) costComplete = false; else cost += c;
    }
    return { day: dayKey(now()), tokens, calls, estimatedCalls: estimated, cost: costComplete ? round(cost) : null, costComplete, providers };
  }

  /** Throws when `estimatedTokens` more tokens would take today's use past the budget. A budget of 0 means no limit. */
  function assertWithinBudget({ dailyTokens = 0, estimatedTokens = 0 } = {}) {
    const limit = sanitizeBudget(dailyTokens);
    if (limit === 0) return { ok: true, limit: 0, used: today().tokens };
    const used = today().tokens;
    const need = Math.max(0, Math.floor(Number(estimatedTokens) || 0));
    if (used >= limit || used + need > limit) {
      throw new BudgetExceededError(
        used >= limit
          ? `The daily AI budget of ${fmt(limit)} tokens is used up (${fmt(used)} used today). Raise it in Settings > AI, or try again tomorrow.`
          : `This would need about ${fmt(need)} tokens, but only ${fmt(limit - used)} of today's ${fmt(limit)}-token AI budget are left. Raise the budget in Settings > AI, or try again tomorrow.`,
        { limit, used, needed: need },
      );
    }
    return { ok: true, limit, used };
  }

  /** What a plan is expected to cost, before anything runs. Never throws; `blocked` says whether the budget would stop it. */
  function previewPlan({ provider = 'local', promptTokens = 0, completionTokens = 0, dailyTokens = 0 } = {}) {
    const p = Math.max(0, Math.floor(Number(promptTokens) || 0));
    const c = Math.max(0, Math.floor(Number(completionTokens) || 0));
    const limit = sanitizeBudget(dailyTokens);
    const used = today().tokens;
    const tokens = p + c;
    const blocked = limit > 0 && used + tokens > limit;
    return {
      tokens, promptTokens: p, completionTokens: c, estimated: true,
      cost: costOf(provider, p, c, prices),
      costNote: provider === 'local' ? 'A local model has no per-token charge.' : (costOf(provider, p, c, prices) === null ? 'Data unavailable: no price is configured for this provider.' : ''),
      budget: limit, used, remaining: limit > 0 ? Math.max(0, limit - used) : null, blocked,
      message: blocked ? `This plan would need about ${fmt(tokens)} tokens, more than the ${fmt(Math.max(0, limit - used))} left in today's AI budget.` : '',
    };
  }

  return { record, today, assertWithinBudget, previewPlan };
}

const fmt = (n) => Number(n).toLocaleString('en-US');

/**
 * Wraps a `chat(system, user)` function so each call is checked against the budget first and counted afterwards.
 * Token counts are estimated from the text, because the providers' `chatJson` return only the parsed answer.
 */
function meteredChat(chat, { meter, provider, model = '', dailyTokens = () => 0 }) {
  return async (system, user, ...rest) => {
    const promptTokens = estimateTokens(system) + estimateTokens(user);
    meter.assertWithinBudget({ dailyTokens: dailyTokens(), estimatedTokens: promptTokens });
    const answer = await chat(system, user, ...rest);
    let text = '';
    try { text = typeof answer === 'string' ? answer : JSON.stringify(answer); } catch { text = ''; }
    meter.record({ provider, model, promptTokens, completionTokens: estimateTokens(text), reported: false });
    return answer;
  };
}

module.exports = { BudgetExceededError, RETENTION_DAYS, MAX_BUDGET, estimateTokens, dayKey, sanitizeBudget, costOf, createMeter, meteredChat };
