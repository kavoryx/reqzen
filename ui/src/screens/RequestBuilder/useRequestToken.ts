// Extracted from RequestDialog (step S06). Code is unchanged; state and handlers now live in this hook.
import { api } from '../../api/client';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { insecureTokenRequest } from '../../lib/confirmations.ts';
import { arrayOf, errorMessage, record } from '../../bridge';
import type { Environment, TokenType } from '../../types/workspace.ts';
import { useState } from 'react';

export function useRequestToken({ tokenTypes, environment, useAccessToken, token, onToken }: { tokenTypes: TokenType[]; environment: Environment | undefined; useAccessToken: boolean; token: string; onToken: (token: string) => void }) {
  const [selectedTokenTypeId, setSelectedTokenTypeId] = useState('');
  const [generatingToken, setGeneratingToken] = useState(false);
  const [tokenStatus, setTokenStatus] = useState('');
  const generateToken = async () => {
    if (!useAccessToken) return;
    const tokenType = tokenTypes.find((item) => item.id === selectedTokenTypeId);
    if (!tokenType) return;
    if (!environment) {
      setTokenStatus('Choose an environment before generating a token.');
      return;
    }
    setGeneratingToken(true);
    setTokenStatus('');
    try {
      const result = record(await api.fetchToken({
        tokenTypeId: tokenType.id,
        environmentId: environment.environmentId || environment.id,
        url: tokenType.url,
        method: tokenType.method || 'POST',
        headers: tokenType.headers,
        contentType: tokenType.contentType,
        body: tokenType.body,
        tokenField: tokenType.tokenField,
        auth: tokenType.auth,
        basic: tokenType.basic,
        bearer: token,
        confirmWrite: true,
        confirmInsecure: tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && await confirmAction(insecureTokenRequest(tokenType.url)),
        acceptIncomplete: false,
      }));
      const problems = arrayOf<string>(result.problems);
      if (result.ok !== true) {
        setTokenStatus(problems[0] || 'The token could not be generated.');
      } else if (typeof result.token === 'string') {
        onToken(result.token);
        setTokenStatus(`Token generated successfully · ${String(result.tokenLength || result.token.length)} characters`);
      }
    } catch (error) {
      setTokenStatus(errorMessage(error));
    } finally {
      setGeneratingToken(false);
    }
  };
  const copyToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setTokenStatus('Access token copied.');
    } catch {
      setTokenStatus('The access token could not be copied.');
    }
  };

  return { selectedTokenTypeId, setSelectedTokenTypeId, generatingToken, setGeneratingToken, tokenStatus, setTokenStatus, generateToken, copyToken };
}
