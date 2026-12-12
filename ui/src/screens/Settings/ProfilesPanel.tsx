import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { parseProfiles, removeRequest, workLine, PROFILES_CHANGED, type ProfileState } from '../../profiles/model.ts';
import { announceProfilesChanged, loadProfiles, switchTo } from '../../profiles/switch.ts';

/** Settings › Data › Profiles: separate sets of data (personal, a client, a team), the one in use, and the sensitive mark. */
export function ProfilesPanel({ onNotify }: { onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [state, setState] = useState<ProfileState | null>(null);
  const [name, setName] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => { void loadProfiles().then(setState); }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(PROFILES_CHANGED, refresh);
    return () => window.removeEventListener(PROFILES_CHANGED, refresh);
  }, [refresh]);

  /** Runs one change; the app answers with the new list, or with a reason in plain words. */
  const change = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(''); setInfo('');
    try {
      const result = record(await work());
      if (result.ok !== true) { setError(String(result.problem || 'That could not be done.')); return false; }
      const next = parseProfiles(result);
      if (next) setState(next);
      announceProfilesChanged();
      return true;
    } catch (caught) { setError(errorMessage(caught)); return false; } finally { setBusy(false); }
  };

  if (!state) return <section className="settings-card"><div className="card-title-row"><div><h2>Profiles</h2><p>Loading…</p></div></div></section>;
  const busyText = workLine(state.work);

  return (
    <section className="settings-card" data-setting-id="data.profiles" aria-labelledby="profiles-title">
      <div className="card-title-row"><div><h2 id="profiles-title">Profiles</h2><p>Each profile keeps its own environments, variables, saved requests, history, cookies, secrets and AI settings. Nothing is shared between profiles unless you export it. Switching restarts Reqzen.</p></div></div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {info && <p className="field-hint" role="status">{info}</p>}
      {busyText && <p className="field-hint" role="status">Switching is paused: {busyText}.</p>}
      <ul className="profile-list" aria-label="Profiles">
        {state.profiles.map((p) => {
          const inUse = p.id === state.active;
          const editing = renaming && renaming.id === p.id;
          return (
            <li key={p.id} className="profile-row">
              <div className="profile-row-main">
                {editing ? (
                  <input aria-label={`New name for ${p.name}`} value={renaming.draft} maxLength={40} onChange={(event) => setRenaming({ id: p.id, draft: event.target.value })} />
                ) : <strong>{p.name}</strong>}
                {inUse && <span className="profile-badge">In use</span>}
                {p.sensitive && <span className="profile-badge profile-badge-sensitive">Sensitive</span>}
              </div>
              <div className="profile-row-actions">
                {editing ? (
                  <>
                    <Button type="button" disabled={busy} onClick={async () => { if (await change(() => api.renameProfile({ id: p.id, name: renaming.draft }))) setRenaming(null); }}>Save name</Button>
                    <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <label className="toggle-row"><input type="checkbox" checked={p.sensitive} disabled={busy} aria-label={`${p.name} is sensitive`} onChange={(event) => void change(() => api.setProfileSensitive({ id: p.id, sensitive: event.target.checked }))} /> Sensitive</label>
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => setRenaming({ id: p.id, draft: p.name })}>Rename</Button>
                    {!inUse && <Button type="button" disabled={busy || !!busyText} onClick={async () => { const message = await switchTo(state, p); if (message) setInfo(message); }}>Switch to</Button>}
                    {!inUse && p.id !== 'default' && <Button type="button" variant="secondary" disabled={busy} onClick={async () => { if (await confirmAction(removeRequest(p.name))) { if (await change(() => api.removeProfile({ id: p.id }))) onNotify(`Removed ${p.name}.`, 'success'); } }}>Remove</Button>}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="field-hint">A sensitive profile never sends anything to a hosted AI provider (Claude or an OpenAI-compatible server). Only a model on this computer can be used.</p>
      <div className="history-settings-panel" data-setting-id="data.profiles-add">
        <div><h3>Add a profile</h3><p>{state.profiles.length} of {state.max} used. The new profile starts empty.</p></div>
        <label className="field"><span>Profile name</span><input aria-label="Profile name" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>
        <label className="toggle-row"><input type="checkbox" checked={sensitive} onChange={(event) => setSensitive(event.target.checked)} /> Sensitive: no hosted AI providers</label>
        <div className="button-row"><Button type="button" disabled={busy || !name.trim() || state.profiles.length >= state.max} onClick={async () => { if (await change(() => api.createProfile({ name, sensitive }))) { setName(''); setSensitive(false); onNotify('Profile added.', 'success'); } }}>Add profile</Button></div>
      </div>
    </section>
  );
}
