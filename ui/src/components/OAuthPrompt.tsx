// Shown while an OAuth sign-in is waiting for the user: the redirect address, or the device code and where to enter it.
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { readPrompt, type OAuthPromptEvent } from '../lib/oauth.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';

export function OAuthPrompt() {
  const [prompt, setPrompt] = useState<OAuthPromptEvent | null>(null);
  useEffect(() => api.onOAuthPrompt((value) => {
    const next = readPrompt(value);
    if (!next) return;
    setPrompt(next.kind === 'done' ? null : next);
  }), []);
  if (!prompt || prompt.kind === 'done') return null;
  const cancel = () => { void api.cancelOAuth({ tokenTypeId: prompt.tokenTypeId, environmentId: prompt.environmentId }); setPrompt(null); };
  return (
    <Dialog title="Signing in" detail={prompt.kind === 'device' ? 'Approve this device in your browser.' : 'Finish signing in in your browser.'} onClose={cancel} className="oauth-prompt">
      <div className="dialog-form" role="status" aria-live="polite">
        {prompt.kind === 'redirect' ? (
          <>
            <p>Waiting for you to sign in{prompt.authorizeHost ? ` at ${prompt.authorizeHost}` : ''}. Reqzen is listening only on this computer, for one answer.</p>
            <p>Redirect address: <code>{prompt.redirectUri}</code></p>
            <p className="token-test-hint">It stops waiting after two minutes.</p>
          </>
        ) : (
          <>
            <p>Go to <code>{prompt.verificationUri}</code> and enter this code:</p>
            <p className="oauth-code" aria-label="Device code">{prompt.userCode}</p>
            <p className="token-test-hint">Reqzen checks for your approval automatically.</p>
          </>
        )}
        <div className="dialog-actions"><Button type="button" onClick={cancel}>Cancel sign-in</Button></div>
      </div>
    </Dialog>
  );
}
