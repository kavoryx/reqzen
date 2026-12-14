// Data-driven runs (step S60). The rows stay in the main process: the window sends the text once, gets a preview back,
// and then starts the run by the id of the parsed data.
module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const crypto = require('node:crypto');
  const csv = require('../run/csv');
  const { createRunner } = require('../run/runner');

  const parsed = new Map(); // dataId -> rows (only the latest few are kept)
  const runner = createRunner({
    executeRun: (run, internal) => ctx.executeRun(run, internal),
    captures: { put: (items) => ctx.captures.put(items), clearRun: () => ctx.captures.clearRun() },
    cancelRun: (runId) => ctx.cancelRun && ctx.cancelRun(runId),
  });
  ctx.runner = runner;

  ipcMain.handle('runner:parse', (_event, input) => {
    const result = csv.parseRows(input.text, { format: input.format, limit: input.limit });
    if (!result.ok) return { ok: false, problems: result.problems, columns: result.columns };
    const dataId = `rows-${crypto.randomBytes(5).toString('hex')}`;
    parsed.set(dataId, result.rows);
    while (parsed.size > 3) parsed.delete(parsed.keys().next().value);
    return { ok: true, dataId, columns: result.columns, total: result.total, used: result.rows.length, truncated: result.truncated, preview: result.rows.slice(0, 5) };
  });

  ipcMain.handle('runner:start', (_event, input) => {
    const rows = parsed.get(input.dataId);
    if (!rows) return { ok: false, problems: ['The data is no longer available. Load it again.'] };
    return runner.start({ run: input.run, rows, stopOnFailure: input.stopOnFailure !== false });
  });

  ipcMain.handle('runner:status', (_event, id) => ({ job: runner.status(id) }));
  ipcMain.handle('runner:cancel', (_event, id) => runner.cancel(id));
};
