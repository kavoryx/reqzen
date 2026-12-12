import { Button } from '../Button.tsx';
import { Icon } from '../Icon/index.tsx';
import type { Environment, TokenType } from '../../types/workspace.ts';
import type { TokenState } from '../../lib/tokenState.ts';

export interface TokenPopoverProps {
  environments: Environment[];
  activeEnvironmentId: string;
  activeEnvironmentName: string;
  onEnvironment: (id: string) => void;
  tokenTypes: TokenType[];
  tokenTypeId: string;
  onTokenType: (id: string) => void;
  /** The masked token field. The value is only ever rendered in a password input. */
  token: string;
  onToken: (value: string) => void;
  state: TokenState;
  /** "All environments" or the names the selected token type is bound to. */
  bindingText: string;
  mismatch: boolean;
  mismatchAllowed: boolean;
  tokenTypeName: string;
  onUseAnyway: () => void;
  busy: boolean;
  status: string;
  onDismissStatus: () => void;
  onGenerate: () => void;
  onCopy: () => void;
  copied: boolean;
  clearClipboard: boolean;
  onClearClipboard: (value: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}

/** Token controls in a popover opened from the context bar. Token strings stay masked; Copy is an explicit click. */
export function TokenPopover(props: TokenPopoverProps) {
  const { state, status } = props;
  const success = status.toLowerCase().includes('ready for') || status.startsWith('Copied');
  return (
    <section id="token-popover" className="token-popover" role="dialog" aria-label="Access token" data-token-popover>
      <div className="token-popover-head">
        <strong>Access token</strong>
        <button type="button" className="icon-button" aria-label="Close access token" onClick={props.onClose}><Icon name="close" /></button>
      </div>
      <label className="global-control-field">
        <span>Environment</span>
        <select value={props.activeEnvironmentId} onChange={(event) => props.onEnvironment(event.target.value)}>
          <option value="">Choose environment</option>
          {props.environments.filter((environment) => environment.enabled !== false).map((environment) => (
            <option key={environment.id || environment.environmentId} value={environment.id || environment.environmentId}>
              {environment.name}{environment.production ? ' · Production' : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="global-control-field">
        <span>Token type</span>
        <select value={props.tokenTypeId} onChange={(event) => props.onTokenType(event.target.value)}>
          <option value="">Paste token manually</option>
          {props.tokenTypes.map((tokenType) => <option key={tokenType.id} value={tokenType.id}>{tokenType.name}</option>)}
        </select>
      </label>
      {props.tokenTypeId && <p className="token-binding">Valid for: <strong>{props.bindingText}</strong></p>}
      {props.mismatch && (
        <div className="token-warning" role="alert">
          <span>Token type <strong>{props.tokenTypeName}</strong> is not linked to <strong>{props.activeEnvironmentName}</strong>.</span>
          {props.mismatchAllowed ? <small>Allowed for this session.</small> : <Button type="button" onClick={props.onUseAnyway}>Use anyway</Button>}
        </div>
      )}
      <label className="global-token-field">
        <span>Environment access token</span>
        <input type="password" autoComplete="off" value={props.token} onChange={(event) => props.onToken(event.target.value)} placeholder={props.activeEnvironmentName ? `Token for ${props.activeEnvironmentName}` : 'Choose an environment'} />
      </label>
      <p className={`token-expiry token-expiry-${state.kind}`} role="status">{state.detail}</p>
      <div className="button-row">
        <Button variant="primary" onClick={props.onGenerate} disabled={props.busy || !props.activeEnvironmentName || !props.tokenTypeId}>{props.busy ? 'Generating…' : 'Generate token'}</Button>
        <Button onClick={props.onCopy} disabled={!props.token}>{props.copied ? 'Copied' : 'Copy token'}</Button>
        <Button onClick={props.onClear} disabled={!props.token}>Clear</Button>
      </div>
      <label className="check-row token-clipboard-option">
        <input type="checkbox" checked={props.clearClipboard} onChange={(event) => props.onClearClipboard(event.target.checked)} />
        <span><strong>Clear the clipboard after 30 seconds</strong><small>Only if it still holds this token.</small></span>
      </label>
      {status && <div className={success ? 'global-token-status success' : 'global-token-status'} role="status"><span>{status}</span><button type="button" aria-label="Dismiss token status" onClick={props.onDismissStatus}><Icon name="close" /></button></div>}
    </section>
  );
}
