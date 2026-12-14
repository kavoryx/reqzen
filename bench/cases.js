// The benchmark cases (step S69). Each returns { unit, samples: number[] } measured with performance.now().
// Run with `npm run bench` (needs tsx for the TypeScript catalog code). Budgets come from docs/14 section 5.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');
const gen = require('./generate');

// The catalog code is TypeScript. Under tsx it loads directly; the sandbox sets REQZEN_BENCH_UI to a prebuilt bundle.
function loadUi() {
  if (process.env.REQZEN_BENCH_UI) return require(process.env.REQZEN_BENCH_UI);
  return {
    ...require('../ui/src/lib/catalogSearch.ts'),
    ...require('../ui/src/lib/snapshot.ts'),
  };
}

const time = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
const timeAsync = async (fn) => { const t = performance.now(); await fn(); return performance.now() - t; };

const OPERATIONS = Number(process.env.BENCH_OPERATIONS || 10000);
const SEARCH_OPTIONS = { instructions: '', enforceIntent: true, strictEntity: true, distinguishGetAll: true, entityGroups: [] };

const cases = {
  /** Time to build the searchable records for a 10,000-operation catalog (once per catalog, not per keystroke). */
  'search-index-build': () => {
    const ui = loadUi();
    const operations = gen.generateOperations(OPERATIONS);
    const samples = Array.from({ length: 5 }, () => time(() => ui.buildSearchCandidates(operations, [])));
    return { unit: 'ms', budget: 500, samples };
  },

  /** Time for one keystroke: typing "order", "list orders", ... one letter at a time, each step a full search. */
  'search-per-keystroke': () => {
    const ui = loadUi();
    const operations = gen.generateOperations(OPERATIONS);
    const candidates = ui.buildSearchCandidates(operations, []);
    candidates.forEach((candidate) => ui.prepareApiSearchCandidate(candidate)); // the app does this in idle time after load
    const queries = ['order', 'list orders', 'GET customer {id}', 'cancel payment v2', 'webhooks lifecycle'];
    const samples = [];
    for (const query of queries) {
      for (let i = 1; i <= query.length; i += 1) {
        const typed = query.slice(0, i);
        samples.push(time(() => ui.searchOperations(operations, candidates, typed, SEARCH_OPTIONS, [])));
      }
    }
    return { unit: 'ms', budget: 100, samples };
  },

  /** The very first search after a catalog loads, before the idle-time warm-up has run. */
  'search-first-keystroke-cold': () => {
    const ui = loadUi();
    const samples = Array.from({ length: 3 }, () => {
      const operations = gen.generateOperations(OPERATIONS, { seed: Math.floor(Math.random() * 1e6) + 1 });
      const candidates = ui.buildSearchCandidates(operations, []);
      return time(() => ui.searchOperations(operations, candidates, 'o', SEARCH_OPTIONS, []));
    });
    return { unit: 'ms', budget: 300, samples };
  },

  /** Time to read a 10,000-operation snapshot file from text (~4.6 MB). */
  'snapshot-parse': () => {
    const ui = loadUi();
    const text = JSON.stringify(gen.generateSnapshot(OPERATIONS));
    const samples = Array.from({ length: 5 }, () => time(() => ui.parseSnapshot(text)));
    return { unit: 'ms', budget: 1000, samples };
  },

  /** Request history at its real cap (2,000 runs) plus a pinned stress set: open, add one run, read a page, search. */
  'history-add-and-page': () => {
    const history = require('../lib/requestHistory');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-bench-history-'));
    const file = path.join(dir, 'history.json');
    const inputs = gen.generateHistoryInputs(2000 + 3000);
    const entries = inputs.map((input, i) => ({ ...history.sanitizeEntry(input, String, Date.parse(input.createdAt)), createdAt: input.createdAt, pinned: i >= 2000 }));
    history.write(file, entries);
    const options = { mode: 'local', retentionDays: 3650, maxEntries: 2000, restoreLastExecution: true };
    const opened = time(() => history.createStore(file, options));
    const store = history.createStore(file, options);
    const add = Array.from({ length: 10 }, (_, i) => time(() => store.add({ ...inputs[i], createdAt: new Date().toISOString() }, String)));
    const page = Array.from({ length: 10 }, () => time(() => store.listPage({ workspaceId: 'ws-bench', limit: 200 })));
    const query = Array.from({ length: 5 }, () => time(() => store.listPage({ workspaceId: 'ws-bench', query: 'orders/42', limit: 50 })));
    fs.rmSync(dir, { recursive: true, force: true });
    // One case reports its slowest part, so a regression in any of them shows.
    const samples = [opened, ...add, ...page, ...query];
    return { unit: 'ms', budget: 300, samples, detail: { openMs: round(opened), addMedianMs: round(median(add)), pageMedianMs: round(median(page)), queryMedianMs: round(median(query)) } };
  },

  /** A scan of 400 controller files in a worker (nothing blocks the UI, but the total matters). */
  'scan-400-files': async () => {
    const scanRunner = require('../lib/scanRunner');
    const scanRules = require('../lib/scanRules');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-bench-scan-'));
    gen.writeScanTree(dir, 400);
    const rules = scanRules.activeRules(null);
    const graphqlRules = scanRules.activeGraphqlRules(null);
    const samples = [];
    for (let i = 0; i < 3; i += 1) {
      samples.push(await timeAsync(() => scanRunner.runScan({ sources: [{ folder: dir, service: 'bench', label: 'bench' }], rules, graphqlRules, budgetMs: 120000 })));
    }
    fs.rmSync(dir, { recursive: true, force: true });
    return { unit: 'ms', budget: 20000, samples };
  },
};

function median(list) { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }
function p95(list) { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]; }
function round(n) { return Math.round(n * 10) / 10; }

module.exports = { cases, median, p95, round, OPERATIONS };
