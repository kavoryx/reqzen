// Run the open request once per data row (step S60): paste or choose CSV/JSON, check it, run it, watch the rows.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorMessage } from '../../bridge';
import { Field } from '../../components/Field.tsx';
import { jobSummary, readJob, readParsed, rowOutcome, type DataJob, type ParsedData } from '../../lib/dataRun.ts';

const DEFAULT_CAP = 1000;

export function DataRunPanel({ disabled, onRun }: { disabled: boolean; onRun: (dataRun: { dataId: string; stopOnFailure: boolean }) => void }) {
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(DEFAULT_CAP);
  const [stopOnFailure, setStopOnFailure] = useState(true);
  const [parsed, setParsed] = useState<ParsedData | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [job, setJob] = useState<DataJob | null>(null);
  const [polling, setPolling] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const check = () => {
    setParsed(null);
    void api.parseRunnerData({ text, limit }).then((result) => {
      const read = readParsed(result);
      if (read.ok) { setParsed(read.data); setProblems([]); } else setProblems(read.problems.length ? read.problems : ['The data could not be read.']);
    }).catch((error: unknown) => setProblems([errorMessage(error)]));
  };

  useEffect(() => {
    if (!polling) return undefined;
    let stopped = false;
    const tick = () => {
      void api.dataRunStatus().then((result) => {
        if (stopped) return;
        const next = readJob(result);
        setJob(next);
        if (!next || next.status !== 'running') setPolling(false);
      }).catch(() => { if (!stopped) setPolling(false); });
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [polling]);

  const run = () => {
    if (!parsed) return;
    onRun({ dataId: parsed.dataId, stopOnFailure });
    // The window starts the run after any confirmation; look for the job shortly after.
    window.setTimeout(() => setPolling(true), 400);
  };

  return (
    <details className="datarun-panel">
      <summary>Run with data{job && job.status === 'running' ? ' · running' : ''}</summary>
      <div className="datarun-body">
        <p className="cookie-note">Sends this request once for each row, one after another. Use <code>{'{{$capture.COLUMN}}'}</code> in the address, headers or body to place a column&apos;s value. Rows are not added to History.</p>
        <Field label="Data" hint="CSV with a header row, or a JSON list of objects.">
          <textarea rows={5} value={text} onChange={(event) => { setText(event.target.value); setParsed(null); }} placeholder={'orderId,note\n15,first\n16,second'} spellCheck={false} />
        </Field>
        <div className="datarun-actions">
          <input ref={fileInput} type="file" accept=".csv,.json,text/csv,application/json" hidden onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) { setProblems(['The file is larger than 5 MB.']); return; }
            void file.text().then((content) => { setText(content); setParsed(null); setProblems([]); });
          }} />
          <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()}>Choose a file…</button>
          <Field label="Most rows to run" hint="Up to 5,000.">
            <input type="number" min={1} max={5000} value={limit} onChange={(event) => { setLimit(Math.max(1, Math.min(5000, Number(event.target.value) || DEFAULT_CAP))); setParsed(null); }} />
          </Field>
          <button type="button" className="secondary-button" disabled={!text.trim()} onClick={check}>Check data</button>
        </div>
        {problems.length > 0 && <ul className="field-error" role="alert">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        {parsed && (
          <div className="datarun-preview" aria-label="Data preview">
            <p>{parsed.used} row{parsed.used === 1 ? '' : 's'} ready{parsed.truncated ? ` (the first ${parsed.used} of ${parsed.total}; raise the limit to run more)` : ''}. Columns: {parsed.columns.map((c) => <code key={c}>{c}</code>)}</p>
            <table><thead><tr>{parsed.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{parsed.preview.map((row, i) => <tr key={i}>{parsed.columns.map((c) => <td key={c}>{row[c]}</td>)}</tr>)}</tbody></table>
          </div>
        )}
        <label className="policy-unsafe"><input type="checkbox" checked={stopOnFailure} onChange={(event) => setStopOnFailure(event.target.checked)} /> Stop at the first row that fails</label>
        <div className="datarun-actions">
          <button type="button" className="primary-button" disabled={!parsed || disabled || (job?.status === 'running')} onClick={run}>{parsed ? `Run ${parsed.used} row${parsed.used === 1 ? '' : 's'}` : 'Run'}</button>
          {job?.status === 'running' && <button type="button" className="secondary-button" onClick={() => { void api.cancelDataRun(job.id); }}>Cancel run</button>}
        </div>
        {job && (
          <div className="datarun-results" role="status" aria-live="polite">
            <p><strong>{jobSummary(job)}</strong></p>
            <table aria-label="Row results">
              <thead><tr><th>Row</th><th>Values</th><th>Result</th><th>Time</th></tr></thead>
              <tbody>{job.results.map((row) => (
                <tr key={row.index} className={row.ok ? 'row-ok' : 'row-failed'}>
                  <td>{row.index}</td>
                  <td>{Object.entries(row.values).map(([k, v]) => `${k}=${v}`).join(', ')}</td>
                  <td>{row.status ? `${row.status} · ` : ''}{rowOutcome(row)}{row.retries ? ` · tried ${row.retries + 1} times` : ''}{!row.ok && row.bodyPreview ? <code className="datarun-body-preview">{row.bodyPreview}</code> : null}</td>
                  <td>{row.durationMs} ms</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}
