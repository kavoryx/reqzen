'use strict';

// Runs a request's scripts around the send. Both run in the sandbox (lib/script/run.js). A script's send() goes through the app's one
// guarded send path with no way to confirm anything itself, so every check that applies to a person's request applies to it too.
const { runScript } = require('./run');

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

function createScriptHooks(ctx) {
  const enabled = () => Boolean(ctx.flags && ctx.flags.isEnabled('scripting') && ctx.scriptStore);

  const plainHeaders = (headers) => Object.fromEntries(Object.entries(headers && typeof headers === 'object' ? headers : {}).map(([k, v]) => [k, String(v)]));
  const environmentValues = (environmentId) => Object.fromEntries(ctx.captures.list(environmentId).filter((item) => !item.secret).map((item) => [item.name, item.value]));

  const sendFor = (run) => async (request) => {
    const source = request && typeof request === 'object' ? request : {};
    // A script cannot supply a confirmation of its own: only these fields are taken.
    const result = await ctx.executeRun({
      method: String(source.method || 'GET').toUpperCase(),
      url: String(source.url || ''),
      headers: plainHeaders(source.headers),
      ...(typeof source.body === 'string' ? { body: source.body } : {}),
      environmentId: run && run.environmentId,
      environmentName: run && run.environmentName,
      noAuth: run && run.noAuth,
      token: run && run.token,
    }, { fromScript: true });
    return {
      ok: result.ok !== false && typeof result.status === 'number',
      status: typeof result.status === 'number' ? result.status : null,
      headers: result.headers || {},
      body: typeof result.body === 'string' ? result.body.slice(0, 100000) : '',
      problems: Array.isArray(result.problems) ? result.problems : [],
    };
  };

  const report = (res) => ({ ok: res.ok, ...(res.error ? { error: res.error } : {}), logs: res.logs, assertions: res.assertions, sends: res.sends, durationMs: res.durationMs });

  const saveVariables = (variables, before, environmentId) => {
    const changed = Object.entries(variables || {}).filter(([name, value]) => NAME.test(name) && before[name] !== value);
    if (changed.length) {
      ctx.captures.put(changed.map(([name, value]) => ({ name, value, scope: 'run', secret: false, sourceEnvironmentId: environmentId || '', capturedAt: Date.now() })));
    }
  };

  return {
    enabled,
    /** Runs the script before sending. Returns { run, report } or { problems } or { skipped, report }. */
    async before(run) {
      const operationId = run && run.operation && run.operation.operationId;
      const script = enabled() && operationId ? ctx.scriptStore.enabledFor(operationId) : null;
      if (!script || !script.pre.trim()) return { run, report: null };
      const before = environmentValues(run.environmentId);
      const input = {
        request: { url: String(run.url || ''), method: String(run.method || ''), headers: plainHeaders(run.headers), body: typeof run.body === 'string' ? run.body : null },
        response: null,
        variables: before,
      };
      const res = await runScript({ source: script.pre, input, sendFn: sendFor(run) });
      if (!res.ok) return { problems: [`The script before sending failed: ${res.error}`], report: report(res) };
      saveVariables(res.variables, before, run.environmentId);
      if (res.skipped) return { skipped: true, report: report(res) };
      const next = { ...run };
      if (res.request) {
        if (res.request.url) next.url = res.request.url;
        next.headers = res.request.headers;
        if (typeof run.body === 'string' && typeof res.request.body === 'string') next.body = res.request.body;
      }
      return { run: next, report: report(res) };
    },
    /** Runs the script after the response. A failure here never changes the response; it is reported next to it. */
    async after(run, result) {
      const operationId = run && run.operation && run.operation.operationId;
      const script = enabled() && operationId ? ctx.scriptStore.enabledFor(operationId) : null;
      if (!script || !script.post.trim()) return null;
      const before = environmentValues(run.environmentId);
      const input = {
        request: { url: String(run.url || ''), method: String(run.method || ''), headers: plainHeaders(run.headers), body: typeof run.body === 'string' ? run.body : null },
        response: { status: typeof result.status === 'number' ? result.status : null, headers: plainHeaders(result.headers), body: typeof result.body === 'string' ? result.body : '' },
        variables: before,
      };
      const res = await runScript({ source: script.post, input, sendFn: sendFor(run) });
      if (res.ok) saveVariables(res.variables, before, run.environmentId);
      return report(res);
    },
  };
}

module.exports = { createScriptHooks };
