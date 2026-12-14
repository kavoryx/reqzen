// Returning-user section of Home (step S42, doc 09 section 3.2): recent chats and saved flows, shortcuts, and a slot for alerts once they exist.
// Everything is read from this computer; nothing is sent. Presentational: App passes the data and the actions.
import { homeStrings } from './strings.ts';

export interface ChatRow { sessionId: string; title: string; updatedAt?: number }
export interface FlowRow { id: string; name: string; steps?: number }
export interface Alert { id: string; text: string }

export function ReturningDashboard({ chats, flows, alerts = [], chatAvailable, onOpenChat, shortcuts }: {
  chats: ChatRow[]; flows: FlowRow[]; alerts?: Alert[]; chatAvailable: boolean; onOpenChat: () => void; shortcuts: Array<{ keys: string; label: string }>;
}) {
  return (
    <section className="returning" aria-label={homeStrings.returningTitle}>
      {alerts.length > 0 && (
        <div className="returning-alerts" role="region" aria-label="Alerts">
          <ul>{alerts.map((a) => <li key={a.id}>{a.text}</li>)}</ul>
        </div>
      )}
      <div className="returning-grid">
        {chatAvailable && (
          <div className="returning-card">
            <h2>{homeStrings.flowsTitle}</h2>
            {flows.length === 0 ? <p className="returning-empty">{homeStrings.noFlows}</p> : (
              <ul>{flows.slice(0, 5).map((f) => <li key={f.id}><span>{f.name}</span>{typeof f.steps === 'number' && <small>{f.steps} {f.steps === 1 ? 'step' : 'steps'}</small>}</li>)}</ul>
            )}
            <button type="button" className="button button-secondary" onClick={onOpenChat}>{homeStrings.openChat}</button>
          </div>
        )}
        {chatAvailable && (
          <div className="returning-card">
            <h2>{homeStrings.chatsTitle}</h2>
            {chats.length === 0 ? <p className="returning-empty">{homeStrings.noChats}</p> : (
              <ul>{chats.slice(0, 5).map((c) => <li key={c.sessionId}><span>{c.title}</span></li>)}</ul>
            )}
          </div>
        )}
        <div className="returning-card">
          <h2>{homeStrings.shortcutsTitle}</h2>
          <ul className="returning-shortcuts">{shortcuts.map((s) => <li key={s.keys}><kbd>{s.keys}</kbd> <span>{s.label}</span></li>)}</ul>
        </div>
      </div>
    </section>
  );
}
