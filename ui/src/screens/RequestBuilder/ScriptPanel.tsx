// Request scripts (step S59). Shown only when the `scripting` flag is on. A script runs in a sandbox in the main process.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog/index.tsx';
import { readScriptReport, summariseReport, type ScriptRunReport } from '../../lib/scriptReport.ts';

interface SavedScript { operationId: string; pre: string; post: string; enabled: boolean; imported: boolean }

function Report({ title, report }: { title: string; report: ScriptRunReport }) {
  return (
    <div className="script-report">
      <p className={report.ok && report.assertions.every((a) => a.ok) ? '' : 'script-error'}><strong>{title}:</strong> {summariseReport(report)}</p>
      {report.assertions.length > 0 && (
        <ul aria-label={`${title} checks`}>{report.assertions.map((a, i) => <li key={i} className={a.ok ? 'script-pass' : 'script-error'}>{a.ok ? 'Passed' : 'Failed'}: {a.message}</li>)}</ul>
      )}
      {report.logs.length > 0 && <pre className="script-log" aria-label={`${title} log`}>{report.logs.join('\n')}</pre>}
      {report.sends > 0 && <p className="script-note">Sent {report.sends} request{report.sends === 1 ? '' : 's'}.</p>}
    </div>
  );
}

export function ScriptPanel({ operationId, label, lastRun }: { operationId: string; label: string; lastRun?: { pre?: unknown; post?: unknown } | null }) {
  const [available, setAvailable] = useState(false);
  const [script, setScript] = useState<SavedScript | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pre, setPre] = useState('');
  const [post, setPost] = useState('');
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = record(await api.getScript(operationId));
      setAvailable(result.available === true);
      setAcknowledged(result.acknowledged === true);
      const saved = result.script as SavedScript | null;
      setScript(saved);
      setPre(saved?.pre ?? '');
      setPost(saved?.post ?? '');
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }, [operationId]);
  useEffect(() => { void load(); }, [load]);

  if (!available) return null;
  const dirty = (script?.pre ?? '') !== pre || (script?.post ?? '') !== post;
  const hasCode = pre.trim() !== '' || post.trim() !== '';
  const preReport = readScriptReport(lastRun?.pre);
  const postReport = readScriptReport(lastRun?.post);

  async function save() {
    const result = record(await api.saveScript({ operationId, pre, post }));
    setMessage(result.ok === true ? 'Saved.' : arrayOf<string>(result.problems)[0] || 'The scripts could not be saved.');
    await load();
  }
  async function turnOn() {
    const result = record(await api.setScriptEnabled({ operationId, enabled: true }));
    setMessage(result.ok === true ? '' : arrayOf<string>(result.problems)[0] || 'The scripts could not be turned on.');
    await load();
  }
  async function toggle(next: boolean) {
    if (!next) {
      await api.setScriptEnabled({ operationId, enabled: false });
      await load();
      return;
    }
    if (!acknowledged || script?.imported) setConfirming(true);
    else await turnOn();
  }
  async function confirmOn() {
    setConfirming(false);
    await api.acknowledgeScripting();
    await turnOn();
  }

  return (
    <details className="script-panel">
      <summary>Scripts (advanced){script?.enabled ? ' · on' : ''}</summary>
      <div className="script-body">
        <p className="script-note">
          A script can read this request and its response, change variables, make checks and send requests to this environment. It cannot read files or reach other sites.
          Every request it sends is checked like one you send yourself, and it cannot confirm a production change for you.
        </p>
        <label className="field"><span>Script before sending</span>
          <textarea className="script-editor" rows={6} spellCheck={false} value={pre} onChange={(event) => setPre(event.target.value)} placeholder={'variables.set("stamp", String(Date.now()));\nrequest.headers["X-Stamp"] = variables.get("stamp");'} />
        </label>
        <label className="field"><span>Script after the response</span>
          <textarea className="script-editor" rows={6} spellCheck={false} value={post} onChange={(event) => setPost(event.target.value)} placeholder={'assert(response.status === 200, "status is 200");\nvariables.set("id", JSON.parse(response.body).id);'} />
        </label>
        <div className="script-actions">
          <Button type="button" onClick={() => { void save(); }} disabled={!dirty}>Save scripts</Button>
          <label className="script-toggle"><input type="checkbox" checked={script?.enabled === true} disabled={!script || dirty || !hasCode} onChange={(event) => { void toggle(event.target.checked); }} /> Run these scripts</label>
        </div>
        {dirty && <p className="script-note">Save your changes before turning scripts on.</p>}
        {script?.imported && <p className="script-note" role="status">These scripts came from an import and are off. Read them, then turn them on if you trust them.</p>}
        {message && <p className="script-note" role="status">{message}</p>}
        {preReport && <Report title="Before sending" report={preReport} />}
        {postReport && <Report title="After the response" report={postReport} />}
      </div>
      {confirming && (
        <ConfirmDialog
          request={{
            title: 'Run these scripts?',
            what: `The scripts for ${label}`,
            where: 'This computer, inside a sandbox',
            consequence: 'Scripts can change variables and send requests to this environment. Only turn on scripts you have read and trust. You will not be asked again for this workspace.',
            confirmLabel: 'Turn scripts on',
            tone: 'caution',
          }}
          onConfirm={() => { void confirmOn(); }}
          onCancel={() => setConfirming(false)}
        >
          {pre.trim() !== '' && <><p className="script-note">Before sending</p><pre className="script-log">{pre}</pre></>}
          {post.trim() !== '' && <><p className="script-note">After the response</p><pre className="script-log">{post}</pre></>}
        </ConfirmDialog>
      )}
    </details>
  );
}
