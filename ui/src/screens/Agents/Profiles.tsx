import { useState } from 'react';
import { agentStrings, describeEnvironments, describeExpiry, describeScopes } from './model.ts';
import type { AgentProfile, AgentSession, EnvironmentChoice, ServiceChoice } from './model.ts';

export interface SessionSecret { sessionId: string; snippet: string; warning: string }

// Profiles say what one assistant may do. A new profile starts read-only and non-production, and lasts 8 hours.
function ProfileForm({ services, environments, onSave, onCancel }: { services: ServiceChoice[]; environments: EnvironmentChoice[]; onSave: (profile: Record<string, unknown>) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Record<string, 'read' | 'write'>>({});
  const [chosen, setChosen] = useState<string[]>([]);
  const [steps, setSteps] = useState(5);
  const [rate, setRate] = useState(60);
  const [hours, setHours] = useState(8);
  const toggle = (id: string) => setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  return (
    <form className="agent-form" onSubmit={(event) => {
      event.preventDefault();
      onSave({ name: name.trim() || 'Assistant', scopes: Object.keys(scopes).length ? scopes : { '*': 'read' }, environments: chosen.length ? chosen : null, maxSteps: steps, ratePerMin: rate, expiresAt: Date.now() + hours * 3600 * 1000 });
    }}>
      <label>Name<input type="text" value={name} maxLength={80} placeholder="For example: Claude Desktop" onChange={(event) => setName(event.target.value)} /></label>
      <fieldset>
        <legend>What it may use</legend>
        {services.length === 0 && <p className="agent-empty">Open a catalog to choose services. Until then the profile can read everything you open.</p>}
        {services.map((service) => (
          <label key={service.id} className="agent-scope">{service.name}
            <select value={scopes[service.id] || ''} onChange={(event) => setScopes((current) => { const next = { ...current }; if (event.target.value) next[service.id] = event.target.value as 'read' | 'write'; else delete next[service.id]; return next; })}>
              <option value="">Read only</option><option value="write">Read and write</option>
            </select>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Environments</legend>
        <p className="agent-hint">If you pick none, only non-production environments are allowed.</p>
        {environments.map((env) => (
          <label key={env.environmentId} className="check-row"><input type="checkbox" checked={chosen.includes(env.environmentId)} onChange={() => toggle(env.environmentId)} /><span>{env.name}{env.production ? ' (production)' : ''}</span></label>
        ))}
      </fieldset>
      <div className="agent-limits">
        <label>Most actions per session<input type="number" min={1} max={50} value={steps} onChange={(event) => setSteps(Number(event.target.value))} /></label>
        <label>Most calls per minute<input type="number" min={1} max={600} value={rate} onChange={(event) => setRate(Number(event.target.value))} /></label>
        <label>Lasts (hours)<input type="number" min={1} max={720} value={hours} onChange={(event) => setHours(Number(event.target.value))} /></label>
      </div>
      <div className="button-row"><button type="submit" className="button button-primary">Save profile</button><button type="button" className="button button-secondary" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

export function Profiles({ profiles, sessions, services, environments, secret, now, busy, onSave, onRemove, onStart, onEnd, onCopy }: {
  profiles: AgentProfile[]; sessions: AgentSession[]; services: ServiceChoice[]; environments: EnvironmentChoice[]; secret: SessionSecret | null; now: number; busy: boolean;
  onSave: (profile: Record<string, unknown>) => void; onRemove: (profile: AgentProfile) => void; onStart: (profile: AgentProfile) => void; onEnd: (sessionId: string) => void; onCopy: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="agent-profiles">
      {profiles.length === 0 && !editing && <p className="agent-empty">{agentStrings.noProfiles}</p>}
      {profiles.map((profile) => {
        const session = sessions.find((s) => s.profileId === profile.id);
        return (
          <article key={profile.id} className="agent-profile" aria-label={profile.name}>
            <header><strong>{profile.name}</strong><span>{describeExpiry(profile.expiresAt, now)}</span></header>
            <p>{describeScopes(profile, services)}</p>
            <p>{describeEnvironments(profile, environments)} · up to {profile.maxSteps} actions · {profile.ratePerMin} calls a minute</p>
            <div className="button-row">
              {session
                ? <button type="button" className="button button-secondary" disabled={busy} onClick={() => onEnd(session.sessionId)}>{agentStrings.endSession}</button>
                : <button type="button" className="button button-primary" disabled={busy || profile.expiresAt <= now} onClick={() => onStart(profile)}>{agentStrings.startSession}</button>}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => onRemove(profile)}>Delete</button>
            </div>
            {session && <p className="agent-meta" role="status">Session open · {session.actions} action{session.actions === 1 ? '' : 's'} asked · {session.callsLastMinute} call{session.callsLastMinute === 1 ? '' : 's'} in the last minute</p>}
            {secret && session && secret.sessionId === session.sessionId && (
              <div className="agent-snippet">
                <h4>Use with an assistant</h4>
                <p className="agent-warning" role="note">{secret.warning}</p>
                <textarea readOnly aria-label="Assistant configuration" value={secret.snippet} rows={9} />
                <div className="button-row"><button type="button" className="button button-secondary" onClick={() => onCopy(secret.snippet)}>{agentStrings.copy}</button></div>
                <p className="agent-hint">{agentStrings.sessionNote}</p>
              </div>
            )}
          </article>
        );
      })}
      {editing
        ? <ProfileForm services={services} environments={environments} onSave={(profile) => { setEditing(false); onSave(profile); }} onCancel={() => setEditing(false)} />
        : <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>New profile</button>}
    </div>
  );
}
