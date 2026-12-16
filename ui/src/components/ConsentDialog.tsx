// The consent dialog for hosted AI providers (step S68). The wording comes from the main process with a version, so a changed
// text is asked again. Nothing is recorded unless the person presses the agree button for the version they saw.
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { errorMessage, record } from '../bridge';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';

export type Consent = { needed: boolean; version: number; title: string; body: string; legalDraft: string; subjectName: string };

/** Asks the main process whether this provider still needs an answer. Resolves null when no answer is needed. */
export async function consentNeeded(subject: string): Promise<Consent | null> {
  const result = record(await api.consentStatus({ kind: 'hosted-ai', subject }));
  return result.ok === true && result.needed === true ? (result as unknown as Consent) : null;
}

export function ConsentDialog({ subject, consent, onDone }: { subject: string; consent: Consent; onDone: (agreed: boolean) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setError(''), [consent.version]);
  const agree = async () => {
    setBusy(true);
    try {
      const result = record(await api.consentAccept({ kind: 'hosted-ai', subject, version: consent.version }));
      if (result.ok !== true) throw new Error(String(result.problem || 'Could not record your answer.'));
      onDone(true);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog title={consent.title} detail={`Provider: ${consent.subjectName}`} variant="sheet" className="consent-dialog" onClose={() => onDone(false)}>
      <p data-testid="consent-body">{consent.body}</p>
      <p className="legal-draft" role="note"><small>{consent.legalDraft}</small></p>
      {error && <p role="alert" className="field-error">{error}</p>}
      <div className="dialog-actions"><Button data-autofocus="" onClick={() => onDone(false)}>Use a local model instead</Button><Button variant="primary" disabled={busy} onClick={() => { void agree(); }}>I agree</Button></div>
    </Dialog>
  );
}
