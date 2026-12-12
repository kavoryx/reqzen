'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { runAction } = require('../../ci/action/index');
const { workspace } = require('../cli/helpers');

const TOKEN = 'ghs_abcdefghijklmnopQRSTUV1234567890xyz';

/** Runs the action in a temp workspace (made by the CLI test helper). `inputs` are the `with:` values. */
async function act(w, inputs, { env = {}, fetch, runCli, event } = {}) {
  const out = new PassThrough(); let log = '';
  out.on('data', (d) => { log += d; });
  const summary = path.join(w.dir, 'summary.md'); const outputs = path.join(w.dir, 'outputs.txt');
  fs.writeFileSync(summary, ''); fs.writeFileSync(outputs, '');
  const withEnv = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [`INPUT_${k.toUpperCase().replace(/-/g, '_')}`, String(v)]));
  const eventPath = path.join(w.dir, 'event.json');
  if (event) fs.writeFileSync(eventPath, JSON.stringify(event));
  const result = await runAction({
    env: { PATH: process.env.PATH, GITHUB_WORKSPACE: w.dir, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: outputs, ...(event ? { GITHUB_EVENT_PATH: eventPath, GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: 'acme/shop', GITHUB_API_URL: 'https://api.example.test' } : {}), ...withEnv, ...env },
    stdout: out, fetch, runCli,
  });
  const read = (f) => fs.readFileSync(f, 'utf8');
  const parsed = Object.fromEntries(read(outputs).split('\n').filter(Boolean).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
  return { ...result, log, jobSummary: read(summary), outputs: parsed, dir: w.dir, read };
}

/** A fake GitHub API that keeps comments in memory. */
function fakeGithub(existing = []) {
  const comments = existing.map((c, i) => ({ id: 100 + i, ...c }));
  const calls = [];
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const u = new URL(url);
    if (method === 'GET' && /\/comments$/.test(u.pathname)) { const page = Number(u.searchParams.get('page') || 1); const all = comments.slice((page - 1) * 100, page * 100); return { ok: true, status: 200, json: async () => all }; }
    if (method === 'POST') { const c = { id: 500 + comments.length, body: JSON.parse(init.body).body }; comments.push(c); return { ok: true, status: 201, json: async () => c }; }
    if (method === 'PATCH') { const id = Number(u.pathname.split('/').pop()); const c = comments.find((x) => x.id === id); c.body = JSON.parse(init.body).body; return { ok: true, status: 200, json: async () => c }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, comments, calls };
}

module.exports = { act, fakeGithub, workspace, TOKEN };
