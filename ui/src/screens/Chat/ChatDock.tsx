import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon/index.tsx';
import { api } from '../../api/client.ts';
import { MessageLog } from './Message.tsx';
import { CandidateCards } from './CandidateCards.tsx';
import { InputsForm } from './InputsForm.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { RunTimeline } from './RunTimeline.tsx';
import { FlowsPanel } from './FlowsPanel.tsx';
import type { ChatCard, ChatStatus, ChatView, FlowSummary, StoredStep } from './types.ts';

type Reply = { ok?: boolean; problems?: string[]; session?: ChatView; step?: StoredStep; flows?: FlowSummary[] } | null;
const SLASH: Record<string, string> = { find: 'find', plan: 'plan', run: 'run', explain: 'explain' };
const ANNOUNCE: Record<string, string> = { question: 'A question needs your answer.', choice: 'Choose an API.', inputs: 'Review the inputs.', approval: 'Review and approve the plan.', run: 'The plan is running.', result: 'The run finished.' };
const WIDTH_KEY = 'reqzen.chat.width';

function savedWidth(): number {
  try { const value = Number(window.localStorage.getItem(WIDTH_KEY)); return value >= 320 && value <= 720 ? value : 400; } catch { return 400; }
}

// The chat dock (doc 07 section 8). It only asks: every plan, digest and checkpoint lives in the main process. Nothing is sent without
// the Approve button on the approval card.
export function ChatDock({ open, onClose, activeEnvironmentId, token, useAccessToken, onOpenStep, onOpenSettings, draft = '', onDraftUsed, onAsked }: {
  draft?: string; onDraftUsed?: () => void; onAsked?: () => void;
  open: boolean; onClose: () => void; activeEnvironmentId: string; token: string; useAccessToken: boolean;
  onOpenStep: (step: StoredStep) => void; onOpenSettings: () => void;
}) {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [view, setView] = useState<ChatView | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [flows, setFlows] = useState<FlowSummary[] | null>(null);
  const [flowError, setFlowError] = useState('');
  const [flowsOpen, setFlowsOpen] = useState(false);
  const [width, setWidth] = useState(savedWidth);
  const dock = useRef<HTMLElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  // Text handed over from the Home ask bar is placed in the message box for review. It is never sent until the user presses Send.
  useEffect(() => { if (open && draft) { setText(draft); onDraftUsed?.(); } }, [open, draft, onDraftUsed]);
  const sessionRef = useRef('');
  sessionRef.current = view?.sessionId || '';

  const apply = useCallback((reply: Reply): boolean => {
    if (reply && reply.ok !== false && reply.session) { setView(reply.session); setError(''); return true; }
    setError((reply && reply.problems && reply.problems[0]) || 'That did not work. Try again.');
    return false;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    void (async () => {
      const result = await api.chatStatus() as ChatStatus & { ok?: boolean };
      if (!alive) return;
      setStatus(result);
      if (result.enabled && !sessionRef.current) apply(await api.startChat({ environmentId: activeEnvironmentId, useAccessToken }) as Reply);
    })();
    const off = api.onChatEvent((payload) => {
      const event = payload as { sessionId?: string; session?: ChatView };
      if (event && event.session && event.sessionId === sessionRef.current) setView(event.session);
    });
    return () => { alive = false; off(); };
  }, [open, activeEnvironmentId, apply, useAccessToken]);

  // The message box takes focus once the conversation exists (it is disabled until then, and a disabled box cannot be focused).
  const ready = view !== null && (!status || status.enabled);
  // Only while no card is waiting for the user: a card (such as the approval card) sets its own focus, and a new conversation started
  // from a saved flow opens straight on one.
  const idle = view !== null && view.card === null;
  useEffect(() => { if (open && ready && idle) composer.current?.focus(); }, [open, ready, idle, view?.sessionId]);

  // After each new card, focus moves to its heading (the approval card sets its own default focus).
  const cardKey = view?.card ? `${view.card.type}:${'digest' in view.card ? view.card.digest : ''}` : '';
  useEffect(() => {
    if (!open || !view?.card || view.card.type === 'approval') return;
    dock.current?.querySelector<HTMLElement>('[data-chat-focus]')?.focus();
  }, [cardKey, open, view?.card]);

  const act = useCallback(async (run: () => Promise<unknown>) => {
    setBusy(true);
    try { return apply(await run() as Reply); } finally { setBusy(false); }
  }, [apply]);

  const send = async () => {
    const raw = text.trim();
    if (!raw || !view) return;
    const slash = /^\/(\w+)\s*(.*)$/.exec(raw);
    let outgoing = raw;
    if (slash) {
      if (slash[1] === 'settings') { setText(''); onOpenSettings(); return; }
      if (!SLASH[slash[1]]) { setError(`Unknown command /${slash[1]}. Use /find, /plan, /run, /explain or /settings.`); return; }
      outgoing = `${SLASH[slash[1]]} ${slash[2]}`.trim();
    }
    setText('');
    const sent = await act(() => api.sendChat({ sessionId: view.sessionId, text: outgoing }));
    if (sent) onAsked?.();
    composer.current?.focus();
  };

  const loadFlows = async () => {
    const reply = await api.listChatFlows() as Reply;
    if (reply && reply.ok !== false && reply.flows) { setFlows(reply.flows); setFlowError(''); } else setFlowError((reply && reply.problems && reply.problems[0]) || 'Flows could not be loaded.');
  };
  const flowAction = async (run: () => Promise<unknown>, after?: (reply: Reply) => void) => {
    setBusy(true);
    try {
      const reply = await run() as Reply;
      if (reply && reply.ok !== false) { setFlowError(''); after?.(reply); await loadFlows(); } else setFlowError((reply && reply.problems && reply.problems[0]) || 'That did not work.');
    } finally { setBusy(false); }
  };

  const startNew = async () => { setView(null); await act(() => api.startChat({ environmentId: activeEnvironmentId, useAccessToken })); composer.current?.focus(); };

  const resize = (next: number) => { const clamped = Math.max(320, Math.min(720, next)); setWidth(clamped); try { window.localStorage.setItem(WIDTH_KEY, String(clamped)); } catch { /* the width is only a convenience */ } };

  useEffect(() => {
    if (!open) return undefined;
    document.body.classList.add('chat-open');
    document.documentElement.style.setProperty('--chat-width', `${width}px`);
    return () => { document.body.classList.remove('chat-open'); document.documentElement.style.removeProperty('--chat-width'); };
  }, [open, width]);

  if (!open) return null;
  const card: ChatCard | null = view?.card || null;
  const sid = view?.sessionId || '';
  const tokenAvailable = token.trim() !== '' && useAccessToken;
  const running = view?.state === 'executing' || view?.state === 'narrating';
  return (
    <aside
      ref={dock}
      className="chat-dock"
      role="complementary"
      aria-label="Chat"
      style={{ width }}
      onKeyDown={(event) => { if (event.key === 'Escape' && !running) { event.stopPropagation(); onClose(); } }}
    >
      <div
        className="chat-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize chat"
        aria-valuemin={320}
        aria-valuemax={720}
        aria-valuenow={width}
        tabIndex={0}
        onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); resize(width + 24); } else if (event.key === 'ArrowRight') { event.preventDefault(); resize(width - 24); } }}
        onPointerDown={(event) => {
          const startX = event.clientX; const startWidth = width;
          const move = (e: PointerEvent) => resize(startWidth + (startX - e.clientX));
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        }}
      />
      <header className="chat-header">
        <h2>Chat</h2>
        <div className="chat-header-actions">
          <button type="button" className="button button-secondary" aria-pressed={flowsOpen} onClick={() => { const next = !flowsOpen; setFlowsOpen(next); if (next) void loadFlows(); }}>Flows</button>
          <button type="button" className="button button-secondary" onClick={() => { void startNew(); }} disabled={busy || running}>New</button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close chat"><span aria-hidden="true"><Icon name="close" /></span></button>
        </div>
      </header>
      {status && !status.enabled && <p className="chat-banner" role="status">The chat agent is turned off.</p>}
      {status && status.enabled && (!status.online || view?.offline) && (
        <p className="chat-banner" role="status">No AI model is reachable, so I search by keywords and you build the plan yourself. {status.reason}</p>
      )}
      {view?.notes.map((note) => <p key={note} className="chat-banner" role="status">{note}</p>)}
      <div className="chat-body">
        {flowsOpen && <FlowsPanel
          flows={flows || []}
          busy={busy}
          error={flowError}
          onClose={() => setFlowsOpen(false)}
          onRename={(flow, name) => { void flowAction(() => api.renameChatFlow({ flowId: flow.id, name })); }}
          onDelete={(flow) => { void flowAction(() => api.deleteChatFlow({ flowId: flow.id })); }}
          onRun={(flow, values) => { void flowAction(() => api.runChatFlow({ flowId: flow.id, values, environmentId: view?.environmentId || activeEnvironmentId, useAccessToken }), (reply) => { if (reply && reply.session) { setView(reply.session); setFlowsOpen(false); } }); }}
        />}
        {view && <MessageLog messages={view.messages} />}
        {view && view.messages.length === 0 && !card && <p className="chat-empty">Describe what you want to do, for example “list the orders, then cancel the first one”. Nothing is sent until you approve a plan.</p>}
        {error && <p className="chat-error" role="alert">{error}</p>}
        <p className="sr-only" role="status" aria-live="polite">{card ? ANNOUNCE[card.type] || '' : ''}</p>
        {card?.type === 'question' && <div className="chat-card"><h3 tabIndex={-1} data-chat-focus>One question</h3><p>{card.question}</p></div>}
        {card?.type === 'choice' && <CandidateCards goals={card.goals} error={card.error} busy={busy} onChoose={(goalId, operationId) => { void act(() => api.chooseChat({ sessionId: sid, goalId, operationId })); }} onChange={(goalId) => { void act(() => api.changeChatChoice({ sessionId: sid, goalId })); }} />}
        {card?.type === 'inputs' && <InputsForm card={card} busy={busy} onSet={(stepId, name, value) => { void act(() => api.setChatInput({ sessionId: sid, stepId, name, value })); }} onConfirm={(stepId, input) => { void act(() => api.confirmChatBinding({ sessionId: sid, stepId, input })); }} onEnvironment={(environmentId, productionOptIn) => { void act(() => api.setChatEnvironment({ sessionId: sid, environmentId, useAccessToken, productionOptIn })); }} />}
        {card?.type === 'approval' && <ApprovalCard card={card} busy={busy} tokenAvailable={tokenAvailable} onAllowProduction={() => { void act(() => api.setChatEnvironment({ sessionId: sid, environmentId: card.environment ? card.environment.environmentId : '', useAccessToken, productionOptIn: true })); }} onCancel={() => { void act(() => api.cancelChat({ sessionId: sid })); }} onApprove={({ digest, confirmations, confirmEnvironment, useToken }) => { void act(() => api.approveChat({ sessionId: sid, digest, confirmations, confirmEnvironment, ...(useToken ? { token } : {}) })); }} />}
        {(card?.type === 'run' || card?.type === 'result') && <RunTimeline steps={card.steps} stateName={view?.state || ''} error={card.type === 'run' ? card.error : ''} result={card.type === 'result' ? card : null} busy={busy} flow={{ can: (card.type === 'result' || card.type === 'run') && card.canSaveFlow, inputs: card.flowInputs, error: flowError, onSave: (name, parameterize) => { void flowAction(() => api.saveChatFlow({ sessionId: sid, name, parameterize }), () => { setError(''); setFlowsOpen(true); }); } }} onOpen={(stepId) => { void (async () => { const reply = await api.openChatStep({ sessionId: sid, stepId }) as Reply; if (reply && reply.ok !== false && reply.step) onOpenStep(reply.step); else setError((reply && reply.problems && reply.problems[0]) || 'That step could not be opened.'); })(); }} onClose={() => { void startNew(); }} />}
        {(card?.type === 'choice' || card?.type === 'inputs') && <div className="chat-actions"><button type="button" className="button button-secondary" onClick={() => { void act(() => api.cancelChat({ sessionId: sid })); }}>Cancel</button></div>}
      </div>
      <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label htmlFor="chat-composer-input" className="sr-only">Message</label>
        <textarea
          id="chat-composer-input"
          ref={composer}
          rows={2}
          value={text}
          maxLength={4000}
          disabled={!view || !!status && !status.enabled}
          placeholder="What do you want to do? Try /find, /plan, /run or /explain"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}
        />
        <button type="submit" className="button button-primary" disabled={!text.trim() || busy || !view}>Send</button>
      </form>
    </aside>
  );
}
