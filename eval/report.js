// Report writers for the AI evaluation harness (step S33b): a JSON report and a Markdown summary with deltas against the baseline.

const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const delta = (d) => (d === null ? '' : d === 0 ? 'no change' : `${d > 0 ? '+' : ''}${(d * 100).toFixed(1)} pts`);

function toJson(run) {
  return `${JSON.stringify({ provider: run.provider, model: run.model, cases: run.metrics.cases, metrics: run.metrics, comparison: run.comparison || null }, null, 2)}\n`;
}

function toMarkdown(run) {
  const m = run.metrics;
  const lines = [];
  lines.push(`# AI evaluation report`, '');
  lines.push(`Provider: **${run.provider}**${run.model ? ` (${run.model})` : ''}. Cases: **${m.cases}**, fully correct: **${m.passed}**.`, '');
  lines.push('| Metric | This run | Baseline | Change |', '|---|---|---|---|');
  const rows = run.comparison ? run.comparison.rows : [];
  for (const r of rows) lines.push(`| ${r.label}${r.regressed ? ' (regressed)' : ''} | ${pct(r.current)} | ${pct(r.baseline)} | ${delta(r.delta)} |`);
  lines.push('');
  lines.push(`Binding precision ${pct(m.binding.precision)}, recall ${pct(m.binding.recall)} (${m.binding.correct} of ${m.binding.expected} expected bindings found, ${m.binding.produced} produced).`);
  lines.push(`Latency: median ${m.latency.medianMs ?? 'n/a'} ms, p95 ${m.latency.p95Ms ?? 'n/a'} ms. Tokens: ${m.tokens.total} (${m.tokens.calls} model calls). Estimated cost: ${m.cost === null ? 'Data unavailable (no price configured)' : m.cost}.`, '');
  if (run.comparison && !run.comparison.hasBaseline) lines.push('_No baseline recorded yet. Run with `--update-baseline` to record one._', '');
  if (run.comparison && run.comparison.regressions.length) lines.push(`**Regressions:** ${run.comparison.regressions.join(', ')} (allowed drop ${(run.comparison.maxDrop * 100).toFixed(1)} pts).`, '');
  lines.push('## By category', '', '| Category | Cases | Fully correct |', '|---|---|---|');
  for (const [name, c] of Object.entries(m.categories).sort(([a], [b]) => a.localeCompare(b))) lines.push(`| ${name} | ${c.cases} | ${c.passed} |`);
  lines.push('');
  if (m.failures.length) {
    lines.push('## Cases that were not fully correct', '');
    for (const f of m.failures) lines.push(`- **${f.id}**: ${f.reasons.join('; ')}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { toJson, toMarkdown, pct };
