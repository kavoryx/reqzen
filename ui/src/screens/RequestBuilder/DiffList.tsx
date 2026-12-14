import { useMemo } from 'react';
import { diffBodies, diffHeaders } from '../../lib/responseDiff.ts';

/** What changed between a saved run and the current one: status, headers and the body, by path or by line. */
export function DiffList({ beforeBody, afterBody, beforeStatus, afterStatus, beforeHeaders, afterHeaders }: {
  beforeBody: string; afterBody: string; beforeStatus?: number | null; afterStatus?: number | null;
  beforeHeaders?: Record<string, string>; afterHeaders?: Record<string, string>;
}) {
  const body = useMemo(() => diffBodies(beforeBody, afterBody), [beforeBody, afterBody]);
  const headers = useMemo(() => diffHeaders(beforeHeaders, afterHeaders), [beforeHeaders, afterHeaders]);
  const statusChanged = beforeStatus !== afterStatus;
  const nothing = body.mode === 'same' && headers.length === 0 && !statusChanged;
  return (
    <div className="diff-list" role="group" aria-label="What changed">
      <strong>What changed</strong>
      {nothing && <p className="field-hint">Nothing. The two responses are the same.</p>}
      {statusChanged && <p className="diff-line diff-changed"><code>status</code> {String(beforeStatus ?? 'none')} → {String(afterStatus ?? 'none')}</p>}
      <ul>
        {headers.map((line) => <li className={`diff-line diff-${line.kind}`} key={`h-${line.path}`}><code>header {line.path}</code> {line.kind === 'changed' ? `${line.before} → ${line.after}` : line.kind === 'added' ? `added: ${line.after}` : `removed: ${line.before}`}</li>)}
        {body.lines.map((line, index) => <li className={`diff-line diff-${line.kind}`} key={`b-${index}`}><code>{line.path}</code> {line.kind === 'changed' ? `${line.before} → ${line.after}` : line.kind === 'added' ? `added: ${line.after}` : `removed: ${line.before}`}</li>)}
      </ul>
      {body.truncated && <p className="field-hint">Only the first {body.lines.length} differences are shown.</p>}
    </div>
  );
}
