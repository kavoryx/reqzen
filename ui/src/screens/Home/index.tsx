// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { useCallback, useState } from 'react';
import { Icon } from '../../components/Icon/index.tsx';
import type { Project } from '../../types/workspace.ts';
import { AskBar } from './AskBar.tsx';
import { SampleCard } from './SampleCard.tsx';
import { Checklist } from './Checklist.tsx';
import { checklistVisible } from './checklist.ts';
import type { ChecklistState } from './checklist.ts';
import { DiscoveredProjects } from './DiscoveredProjects.tsx';
import { ReturningDashboard } from './ReturningDashboard.tsx';
import type { ChatRow, FlowRow } from './ReturningDashboard.tsx';
import type { AskAction } from './AskBar.tsx';
import { DropOverlay } from './DropOverlay.tsx';
import { emptyInput, readDropped } from './readDropped.ts';
import type { AskInput } from './readDropped.ts';

export function Welcome({
  busy,
  onOpenSnapshot,
  onLocalScan,
  onGithubScan,
  onNewRequest,
  onSettings,
  onContinue,
  recentName,
  recentSummary = '',
  recentActivity = '',
  hasSnapshot,
  chatAvailable = false,
  onAsk,
  samplePresent = false,
  onSampleStart,
  onSampleRemove,
  checklist,
  onChecklistDismiss,
  onDiscoveredScan,
  onPath,
  onOpenChat,
  homeChats = [],
  homeFlows = [],
  shortcuts = [],
}: {
  busy: boolean;
  onOpenSnapshot: () => void;
  onLocalScan: () => void;
  onGithubScan: (repo?: string) => void;
  onNewRequest: () => void;
  onSettings: () => void;
  onContinue: () => void;
  recentName: string;
  recentSummary?: string;
  recentActivity?: string;
  hasSnapshot: boolean;
  chatAvailable?: boolean;
  onAsk?: (action: AskAction) => void;
  samplePresent?: boolean;
  onSampleStart?: () => void;
  onSampleRemove?: () => void;
  checklist?: ChecklistState;
  onChecklistDismiss?: () => void;
  onDiscoveredScan?: (projects: Project[]) => void;
  onPath?: (path: 'drop') => void;
  onOpenChat?: () => void;
  homeChats?: ChatRow[];
  homeFlows?: FlowRow[];
  shortcuts?: Array<{ keys: string; label: string }>;
}) {
  const [ask, setAsk] = useState<AskInput>(emptyInput);
  const onFiles = useCallback((files: FileList) => { const file = files[0]; if (file) void readDropped(file).then((input) => { onPath?.('drop'); setAsk(input); }); }, [onPath]);
  const act = (action: AskAction) => {
    if (action.type === 'local-scan') onLocalScan();
    else if (action.type === 'github') onGithubScan(action.url);
    else if (onAsk) onAsk(action);
    if (action.type === 'chat' || action.type === 'curl') setAsk(emptyInput);
  };
  return (
    <div className="welcome-page">
      <DropOverlay onInput={(input) => { onPath?.('drop'); setAsk(input); }} disabled={busy} />
      <div className="welcome-glow" aria-hidden="true" />
      <div className="welcome-inner">
        <div className="eyebrow"><span className="eyebrow-line" /> API DISCOVERY, WITHOUT THE SETUP</div>
        <h1>Point at code.<br /><span>Get a working API client.</span></h1>
        <p className="welcome-subtitle">Scan your project, explore its endpoints, and prepare requests in one calm, local&#8209;first workspace.</p>
        {onAsk && <AskBar value={ask} onChange={setAsk} onAction={act} onFiles={onFiles} chatAvailable={chatAvailable} busy={busy} />}
        {onSampleStart && <SampleCard present={samplePresent} busy={busy} onStart={onSampleStart} onRemove={onSampleRemove || (() => undefined)} />}
        {!hasSnapshot && onDiscoveredScan && <DiscoveredProjects busy={busy} onScan={(projects) => onDiscoveredScan(projects)} />}
        {checklist && onChecklistDismiss && checklistVisible(checklist) && <Checklist state={checklist} onDismiss={onChecklistDismiss} />}
        <div className="trust-row">
          <span><b><Icon name="check" size={12} /></b> Local-first</span><span><b><Icon name="check" size={12} /></b> No account</span><span><b><Icon name="check" size={12} /></b> Review before send</span>
        </div>
        {hasSnapshot && recentName && (
          <button className="recent-card" type="button" onClick={onContinue}>
            <span className="recent-icon"><Icon name="catalog" /></span><span><strong>Continue where you left off</strong><small>{recentName}</small>{recentSummary && <small>{recentSummary}</small>}{recentActivity && <small>{recentActivity}</small>}</span><b aria-hidden="true"><Icon name="arrow-right" /></b>
          </button>
        )}
        <div className="start-grid" aria-label="Choose a starting point">
          <button className="start-card start-primary" type="button" disabled={busy} onClick={onLocalScan}>
            <span className="start-icon"><Icon name="scan" /></span><span className="start-label">01 · RECOMMENDED</span><strong>Scan a local project</strong><small>Find APIs from source code on this computer.</small><span className="card-arrow"><Icon name="arrow-right" /></span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={() => onGithubScan()}>
            <span className="start-icon start-icon-blue"><Icon name="arrow-up-right" /></span><span className="start-label">02 · REPOSITORY</span><strong>Scan from GitHub</strong><small>Inspect a public or private repository.</small><span className="card-arrow"><Icon name="arrow-right" /></span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={onOpenSnapshot}>
            <span className="start-icon start-icon-purple"><Icon name="document" /></span><span className="start-label">03 · CATALOG</span><strong>Open a snapshot</strong><small>Continue with a saved Reqzen catalog.</small><span className="card-arrow"><Icon name="arrow-right" /></span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={onNewRequest}>
            <span className="start-icon start-icon-green"><Icon name="plus" /></span><span className="start-label">04 · QUICK START</span><strong>New request</strong><small>Build a request without a catalog.</small><span className="card-arrow"><Icon name="arrow-right" /></span>
          </button>
        </div>
        {hasSnapshot && onOpenChat !== undefined && <ReturningDashboard chats={homeChats} flows={homeFlows} chatAvailable={chatAvailable} onOpenChat={onOpenChat} shortcuts={shortcuts} />}
        <div className="welcome-bottom"><span>{hasSnapshot ? 'Need to adjust environments, tokens, or AI?' : 'Need to configure environments, tokens, or AI first?'}</span><button type="button" onClick={onSettings}>{hasSnapshot ? 'Manage workspace settings' : 'Configure workspace'} <span aria-hidden="true">→</span></button></div>
      </div>
    </div>
  );
}

export function ProjectRow({ project }: { project: Project }) {
  return (
    <div className="project-row">
      <span className="project-icon"><Icon name="folder" /></span>
      <div><strong>{project.name}</strong><small>{project.manifest || project.frameworks?.join(' · ') || project.path}</small></div>
      <span className="project-count">{project.operations || 0} APIs</span>
    </div>
  );
}
