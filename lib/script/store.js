'use strict';

// Saved scripts, one pair (before sending, after the response) per request. A script from an import always arrives switched off.
// Switching a script on needs a one-time acknowledgement for the workspace (SEC-N18).
const MAX_SOURCE = 20000;
const MAX_SCRIPTS = 500;
const ID = /^[A-Za-z0-9:_./{}\-@]{1,500}$/;

function createScriptStore({ file, storage }) {
  const read = () => {
    try {
      const data = storage.readJson(file);
      const scripts = data && typeof data.scripts === 'object' && data.scripts && !Array.isArray(data.scripts) ? data.scripts : {};
      const acknowledged = Array.isArray(data && data.acknowledged) ? data.acknowledged.filter((x) => typeof x === 'string').slice(0, 200) : [];
      return { scripts, acknowledged };
    } catch { return { scripts: {}, acknowledged: [] }; }
  };
  const write = (state) => storage.writeJson(file, { version: 1, ...state });
  const shape = (operationId, item) => ({
    operationId,
    pre: typeof item?.pre === 'string' ? item.pre : '',
    post: typeof item?.post === 'string' ? item.post : '',
    enabled: item?.enabled === true,
    imported: item?.imported === true,
  });
  const check = (operationId, pre, post) => {
    const problems = [];
    if (typeof operationId !== 'string' || !ID.test(operationId)) problems.push('Choose a request first.');
    for (const [name, text] of [['before sending', pre], ['after the response', post]]) {
      if (typeof text !== 'string') problems.push(`The script ${name} must be text.`);
      else if (text.length > MAX_SOURCE) problems.push(`A script can be at most ${MAX_SOURCE} characters (${name}).`);
    }
    return problems;
  };

  return {
    get(operationId) {
      const item = read().scripts[operationId];
      return item ? shape(operationId, item) : shape(operationId, null);
    },
    /** The script to run for this request, or null when there is none or it is off. */
    enabledFor(operationId) {
      const item = read().scripts[operationId];
      return item && item.enabled === true ? shape(operationId, item) : null;
    },
    save(operationId, { pre = '', post = '' } = {}) {
      const problems = check(operationId, pre, post);
      if (problems.length) return { ok: false, problems };
      const state = read();
      if (!state.scripts[operationId] && Object.keys(state.scripts).length >= MAX_SCRIPTS) return { ok: false, problems: [`There is a limit of ${MAX_SCRIPTS} scripts.`] };
      const before = state.scripts[operationId];
      const empty = pre.trim() === '' && post.trim() === '';
      if (empty) delete state.scripts[operationId];
      // Whoever edits a script now owns it; whether it is switched on does not change by editing.
      else state.scripts[operationId] = { pre, post, enabled: before?.enabled === true, imported: false };
      write(state);
      return { ok: true, script: this.get(operationId) };
    },
    setEnabled(operationId, enabled, workspaceId) {
      const state = read();
      const item = state.scripts[operationId];
      if (!item) return { ok: false, problems: ['There is no script for this request.'] };
      if (enabled === true && !state.acknowledged.includes(workspaceId)) {
        return { ok: false, needsAcknowledgement: true, problems: ['Read the warning about scripts and confirm it once for this workspace first.'] };
      }
      state.scripts[operationId] = { ...item, enabled: enabled === true };
      write(state);
      return { ok: true, script: this.get(operationId) };
    },
    isAcknowledged(workspaceId) { return read().acknowledged.includes(workspaceId); },
    acknowledge(workspaceId) {
      if (typeof workspaceId !== 'string' || !workspaceId) return { ok: false, problems: ['Open a workspace first.'] };
      const state = read();
      if (!state.acknowledged.includes(workspaceId)) { state.acknowledged.push(workspaceId); write(state); }
      return { ok: true };
    },
    delete(operationId) {
      const state = read();
      delete state.scripts[operationId];
      write(state);
      return { ok: true };
    },
    /** Imported scripts are saved switched off, and replace any script already there for the same request. */
    importScripts(items) {
      const state = read();
      let added = 0;
      const skipped = [];
      for (const item of Array.isArray(items) ? items : []) {
        const problems = check(item?.operationId, item?.pre ?? '', item?.post ?? '');
        if (problems.length) { skipped.push(`${String(item?.operationId || 'unknown')}: ${problems[0]}`); continue; }
        if (Object.keys(state.scripts).length >= MAX_SCRIPTS && !state.scripts[item.operationId]) { skipped.push(`${item.operationId}: the script limit was reached.`); continue; }
        state.scripts[item.operationId] = { pre: item.pre ?? '', post: item.post ?? '', enabled: false, imported: true };
        added += 1;
      }
      write(state);
      return { ok: true, added, skipped };
    },
  };
}

module.exports = { createScriptStore, MAX_SOURCE };
