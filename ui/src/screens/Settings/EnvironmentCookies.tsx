import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';

type CookieRow = { name: string; origin: string; path: string; secure: boolean; httpOnly: boolean; expiresAt: number | null };

function readRows(value: unknown): CookieRow[] {
  return arrayOf(record(value).cookies).map((item) => {
    const row = record(item);
    return { name: String(row.name || ''), origin: String(row.origin || ''), path: String(row.path || '/'), secure: row.secure === true, httpOnly: row.httpOnly === true, expiresAt: typeof row.expiresAt === 'number' ? row.expiresAt : null };
  });
}

// Cookies this environment's servers have set. Values are never shown; they live only in memory and stay with this environment.
export function EnvironmentCookies({ environmentId, environmentName }: { environmentId: string; environmentName: string }) {
  const [rows, setRows] = useState<CookieRow[]>([]);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const refresh = () => api.listCookies(environmentId).then((result) => { setRows(readRows(result)); setProblem(''); }).catch((error: unknown) => setProblem(errorMessage(error)));
  useEffect(() => { if (open) void refresh(); }, [open, environmentId]);
  return (
    <details className="cookie-panel" onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary>Cookies for {environmentName}</summary>
      <p className="cookie-note">Kept in memory only, never shared with another environment, and sent back only to the address that set them. Values are not shown.</p>
      {rows.length ? (
        <ul className="cookie-list" aria-label={`Cookies for ${environmentName}`}>
          {rows.map((row) => (
            <li key={`${row.origin}|${row.path}|${row.name}`}>
              <code>{row.name}</code>
              <span>{row.origin}{row.path}</span>
              <span>{[row.secure ? 'Secure' : '', row.httpOnly ? 'HttpOnly' : '', row.expiresAt ? `until ${new Date(row.expiresAt).toLocaleString()}` : 'this session'].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : <p className="cookie-note">No cookies yet.</p>}
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <button type="button" className="secondary-button" disabled={!rows.length} onClick={() => { void api.clearCookies(environmentId).then(refresh).catch((error: unknown) => setProblem(errorMessage(error))); }}>Clear cookies</button>
    </details>
  );
}
