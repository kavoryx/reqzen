// Settings › Rule packs (step S47, SEC-N16). Review a pack before installing it, test it, and load one of its rule sets into the scan-rules
// editor. Nothing is installed without the Install button, and an unsigned pack also needs the "I trust this author" box.
import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { api } from '../../api/client.ts';
import { canInstall, installNote, presetId, provenanceLabel, rulePackStrings, testSummary } from './rulePacksModel.ts';
import type { InstalledPack, Inspection, RegistryPack, TestResult } from './rulePacksModel.ts';

type Reply = { ok?: boolean; problems?: string[]; packs?: InstalledPack[]; text?: string; passed?: number; failed?: number; results?: TestResult[]; operationCount?: number; byMethod?: Record<string, number>; sample?: Array<{ method: string; path: string }>; skipped?: number; path?: string };
type Notify = (message: string, severity?: 'success' | 'error' | 'info') => void;

export function RulePacks({ onNotify, onUse }: { onNotify: Notify; onUse: (presetId: string) => void }) {
  const [packs, setPacks] = useState<InstalledPack[]>([]);
  const [review, setReview] = useState<{ text: string; info: Inspection } | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tests, setTests] = useState<Record<string, { passed: number; failed: number; results: TestResult[] }>>({});
  const [folderReport, setFolderReport] = useState<{ id: string; count: number; byMethod: Record<string, number>; sample: Array<{ method: string; path: string }> } | null>(null);
  const [registryUrl, setRegistryUrl] = useState('');
  const [registry, setRegistry] = useState<RegistryPack[] | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => { try { const r = await api.listRulePacks() as Reply; if (alive.current && r.packs) setPacks(r.packs); } catch { /* keep what is shown */ } }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  const run = async (task: () => Promise<unknown>, done: (reply: Reply) => void) => {
    setBusy(true);
    try { const reply = await task() as Reply; if (reply && reply.ok === false) onNotify((reply.problems && reply.problems[0]) || 'That did not work.', 'error'); else done(reply); } catch { onNotify('That did not work. Try again.', 'error'); } finally { setBusy(false); }
  };
  const inspect = async (text: string) => {
    const info = await api.inspectRulePack({ text }) as Inspection;
    setAccepted(false);
    setReview({ text, info });
  };

  return (
    <section className="settings-card rule-packs" aria-label={rulePackStrings.title}>
      <div className="card-title-row"><div><h2>{rulePackStrings.title}</h2><p>{rulePackStrings.intro}</p></div></div>

      <h3>Installed</h3>
      {packs.length === 0 && <p className="rp-note">No packs installed yet.</p>}
      {packs.map((pack) => {
        const prov = provenanceLabel(pack.provenance);
        return (
          <article key={pack.id} className={`rp-pack ${pack.usable ? '' : 'broken'}`} aria-label={pack.name}>
            <header><strong>{pack.name}</strong> <span>{pack.version} · {pack.author}</span><span className={`rp-chip ${pack.provenance.status}`} title={prov.detail}>{prov.label}</span></header>
            {pack.usable ? <p className="rp-note">{pack.frameworks.join(', ')} · {pack.ruleSets.length} rule set{pack.ruleSets.length === 1 ? '' : 's'} · {pack.tests} test{pack.tests === 1 ? '' : 's'}{pack.acceptedUnverified ? ' · installed without verification' : ''}</p> : <p className="rp-problem">{pack.problem}</p>}
            {pack.provenance.fingerprint && <p className="rp-note">Key {pack.provenance.fingerprint}</p>}
            <div className="rp-actions">
              {pack.usable && <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void run(() => api.testRulePack({ id: pack.id }), (r) => { setTests((t) => ({ ...t, [pack.id]: { passed: r.passed || 0, failed: r.failed || 0, results: r.results || [] } })); }); }}>Run its tests</button>}
              {pack.usable && pack.ruleSets.some((s) => s.kind === 'http') && <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void (async () => { const picked = await api.pickFolder() as { ok?: boolean; path?: string }; if (!picked.ok || !picked.path) return; await run(() => api.testRulePackOnFolder({ id: pack.id, folder: picked.path }), (r) => setFolderReport({ id: pack.id, count: r.operationCount || 0, byMethod: r.byMethod || {}, sample: r.sample || [] })); })(); }}>Test on a folder…</button>}
              {pack.usable && pack.ruleSets.filter((s) => s.kind === 'http').slice(0, 1).map((s) => <button key={s.index} type="button" className="button button-secondary" onClick={() => onUse(presetId(pack.id, s.index))}>Load into scan rules</button>)}
              {pack.provenance.status === 'signed-untrusted' && <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void run(() => api.trustRulePackKey({ fingerprint: pack.provenance.fingerprint, label: pack.author }), () => { onNotify('Key trusted.', 'success'); void load(); }); }}>Trust this key</button>}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => {
                void confirmAction({ title: 'Uninstall this rule pack?', what: `Rule pack “${pack.name}” ${pack.version} by ${pack.author}`, where: 'Your scan rules on this computer', consequence: 'The pack is removed and nothing of it is kept. Rule sets loaded from it stop being available.', confirmLabel: 'Uninstall pack', tone: 'destructive' }).then((yes) => {
                  if (yes) void run(() => api.uninstallRulePack({ id: pack.id }), () => { setTests(({ [pack.id]: _t, ...rest }) => rest); onNotify('Uninstalled. Nothing of the pack is kept.', 'info'); void load(); });
                });
              }}>Uninstall</button>
            </div>
            {tests[pack.id] && (
              <div className="rp-results" role="status" aria-label="Test results">
                <strong>{testSummary(tests[pack.id].passed, tests[pack.id].failed)}</strong>
                <ul>{tests[pack.id].results.map((r) => <li key={r.fixture} className={r.ok ? 'ok' : 'bad'}>{r.ok ? 'Passed' : 'Failed'}: {r.fixture} — found {r.found} of {r.expected}{r.missing.length ? `; missing ${r.missing.join(', ')}` : ''}{r.extra.length ? `; unexpected ${r.extra.join(', ')}` : ''}{r.note ? ` (${r.note})` : ''}</li>)}</ul>
              </div>
            )}
            {folderReport && folderReport.id === pack.id && (
              <div className="rp-results" role="status" aria-label="Folder test">
                <strong>Found {folderReport.count} operation{folderReport.count === 1 ? '' : 's'} (nothing was saved)</strong>
                <p className="rp-note">{Object.entries(folderReport.byMethod).map(([m, n]) => `${m} ${n}`).join(' · ') || 'No endpoints matched.'}</p>
                <ul>{folderReport.sample.map((s) => <li key={`${s.method} ${s.path}`}><code>{s.method} {s.path}</code></li>)}</ul>
              </div>
            )}
          </article>
        );
      })}

      <h3>Add a pack</h3>
      <label className="rp-file">Pack file (.json)
        <input type="file" accept=".json,application/json" onChange={(event) => { const file = event.target.files && event.target.files[0]; event.target.value = ''; if (!file) return; if (file.size > 700 * 1024) { onNotify('That file is too large to be a rule pack.', 'error'); return; } void file.text().then((text) => inspect(text)).catch(() => onNotify('The file could not be read.', 'error')); }} />
      </label>
      {review && (
        <article className="rp-review" aria-label="Review pack">
          {review.info.manifest ? <header><strong>{review.info.manifest.name}</strong> <span>{review.info.manifest.version} · {review.info.manifest.author}</span></header> : <header><strong>This is not a usable pack</strong></header>}
          {review.info.manifest && <p className="rp-note">{installNote(review.info)}</p>}
          {review.info.manifest && review.info.provenance && <p><span className={`rp-chip ${review.info.provenance.status}`}>{provenanceLabel(review.info.provenance).label}</span> {provenanceLabel(review.info.provenance).detail}{review.info.provenance.fingerprint ? ` Key ${review.info.provenance.fingerprint}.` : ''}</p>}
          {review.info.manifest && review.info.ruleSets && <p className="rp-note">{review.info.ruleSets.map((s) => `${s.name} (${s.kind === 'graphql' ? 'GraphQL' : 'HTTP'})`).join(', ')} · {review.info.tests} test{review.info.tests === 1 ? '' : 's'}</p>}
          {review.info.problems.length > 0 && <ul className="rp-problems">{review.info.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {review.info.warnings.length > 0 && <ul className="rp-warnings">{review.info.warnings.map((p) => <li key={p}>{p}</li>)}</ul>}
          {review.info.ok && review.info.needsAccept && <label className="check-row"><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /><span><strong>I trust this author</strong><small>Reqzen cannot confirm who wrote this pack.</small></span></label>}
          <div className="rp-actions">
            <button type="button" className="button button-primary" disabled={busy || !canInstall(review.info, accepted)} onClick={() => { void run(() => api.installRulePack({ text: review.text, confirmed: true, acceptUnverified: accepted }), () => { onNotify(`${review.info.manifest ? review.info.manifest.name : 'Pack'} installed.`, 'success'); setReview(null); void load(); }); }}>Install pack</button>
            <button type="button" className="button button-secondary" onClick={() => setReview(null)}>Cancel</button>
          </div>
        </article>
      )}

      <h3>Registry (optional)</h3>
      <p className="rp-note">A registry is a JSON file at an address you type. Reqzen contacts it only when you press Open registry.</p>
      <div className="rp-actions">
        <label>Registry address<input type="url" value={registryUrl} placeholder="https://example.com/rule-packs.json" onChange={(e) => setRegistryUrl(e.target.value)} /></label>
        <button type="button" className="button button-secondary" disabled={busy || !registryUrl.trim()} onClick={() => { void run(() => api.rulePackRegistry({ url: registryUrl.trim() }), (r) => { setRegistry((r.packs || []) as unknown as RegistryPack[]); if (r.skipped) onNotify(`${r.skipped} registry entr${r.skipped === 1 ? 'y was' : 'ies were'} skipped because they were not well formed.`, 'info'); }); }}>Open registry</button>
      </div>
      {registry && (registry.length === 0 ? <p className="rp-note">The registry lists no packs.</p> : (
        <ul className="rp-registry">{registry.map((p) => (
          <li key={p.id}><span><strong>{p.name}</strong> {p.version} · {p.author}<small>{p.description}</small></span>
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void run(() => api.fetchRulePack({ url: p.url, sha256: p.sha256 }), (r) => { void inspect(r.text || ''); }); }}>Review</button></li>
        ))}</ul>
      ))}
    </section>
  );
}
