// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { ActivationCounters } from './ActivationCounters.tsx';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { discardGuidance } from '../../lib/confirmations.ts';
import { Icon, type IconName } from '../../components/Icon/index.tsx';
import { RulePacks } from './RulePacks.tsx';
import { folderLine, inUseRows, isInUse, type FolderSuggestion, type ScanRulesView } from './scanRulesModel.ts';
import { describeProbe, looksLikeEmbeddingModel, type ModelProbeResult } from '../../lib/aiModels.ts';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { DataPanel } from './DataPanel.tsx';
import { AboutPanel } from './AboutPanel.tsx';
import { ConsentDialog, consentNeeded, type Consent } from '../../components/ConsentDialog.tsx';
import { describeOAuth } from '../../lib/oauth.ts';
import { EnvironmentCookies } from './EnvironmentCookies.tsx';
import { SettingsSearch } from './SettingsSearch.tsx';
import { registry } from '../../settings/registry.ts';
import { countsBySection, searchSettings, settingHash, type SettingResult } from '../../settings/search.ts';
import { Button } from '../../components/Button.tsx';
import { EmptyState } from '../../components/EmptyState.tsx';
import { Field } from '../../components/Field.tsx';
import { defaultPreferences } from '../../constants/preferences.ts';
import { resultError } from '../../lib/results.ts';
import { shortcut, shortcutFromKeyboardEvent } from '../../lib/shortcuts.ts';
import type { ResponseMapping } from '../../requestVariables.mjs';
import type { Operation, Service,  } from '../../types/api.ts';
import type { Preferences, SettingsSection, ShortcutAction } from '../../types/ui.ts';
import type { Environment, TokenType, Variable } from '../../types/workspace.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, FormEvent } from 'react';

/** One line about today's AI use for the AI settings page. Cost is shown only when it is known. */
function usageText(usage: Record<string, unknown>): string {
  const tokens = Number(usage.tokens) || 0;
  const calls = Number(usage.calls) || 0;
  const estimated = Number(usage.estimatedCalls) || 0;
  const cost = tokens === 0 ? 'none yet' : usage.cost === null || usage.cost === undefined ? 'Data unavailable' : Number(usage.cost) === 0 ? 'no charge (local model)' : String(usage.cost);
  return `Used today: ${tokens.toLocaleString('en-US')} tokens in ${calls} AI ${calls === 1 ? 'call' : 'calls'}${estimated > 0 ? ' (token counts are estimates)' : ''}. Cost: ${cost}.`;
}

export function DocumentationProgress({ job }: { job: Record<string, unknown> }) {
  const state = String(job.state || 'idle');
  const total = Number(job.total || 0);
  const done = Math.min(Number(job.done || 0), total);
  const percentage = total > 0 ? Math.round((done / total) * 100) : 0;
  if (state === 'idle' && total === 0) return null;
  return (
    <section className={`documentation-progress documentation-progress-${state}`} aria-live="polite">
      <div className="documentation-progress-head">
        <strong>{state === 'running' ? 'Generating documentation' : state === 'done' ? 'Documentation complete' : state === 'failed' ? 'Documentation failed' : state === 'stopped' ? 'Documentation stopped' : 'Documentation status'}</strong>
        <span>{done} / {total} · {percentage}%</span>
      </div>
      <div className="documentation-progress-bar" role="progressbar" aria-label="Documentation progress" aria-valuemin={0} aria-valuemax={Math.max(total, 1)} aria-valuenow={done}>
        <span style={{ width: `${percentage}%` }} />
      </div>
      {job.reason ? <p>{String(job.reason)}</p> : null}
      <small>{Number(job.fromModel || 0)} AI-written · {Number(job.factual || 0)} factual</small>
    </section>
  );
}

export function Settings({
  onActivation,
  section,
  onSection,
  onNotify,
  focusSetting = null,
  chatEnabled = false,
  preferences,
  onPreferences,
  services,
  incompleteOperations,
  environments,
  variables,
  confirmations,
  onAddEnvironment,
  onEditEnvironment,
  onDeleteEnvironment,
  onReorderEnvironments,
  onAddVariable,
  onEditVariable,
  onDeleteVariable,
  onConfirmation,
  docsSettings,
  aiKey,
  onAiKey,
  aiStatus,
  onSaveAi,
  onTestAi,
  tokenTypes,
  onAddToken,
  onAddOAuth,
  onEditToken,
  onDeleteToken,
  scanRulesText,
  scanRulesProblems = [],
  scanRulesView = null,
  scanPreset,
  onScanPreset,
  onScanRulesText,
  onSaveScanRules,
  onResetScanRules,
  docJob,
  documentationMode,
  onDocumentationMode,
  keptClones,
  onDeleteClone,
  onScanClone,
  onStopDocs,
  onGenerateDocs,
  hasSnapshot,
  onCopyExternalPrompt,
  onExportExternalCatalog,
  onImportExternalSnapshot,
  busy,
}: {
  onActivation?: (view: Record<string, unknown>) => void;
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
  /** A setting to open and focus (from a deep link or the command palette). `nonce` makes repeat requests count. */
  focusSetting?: { id: string; nonce: number } | null;
  chatEnabled?: boolean;
  preferences: Preferences;
  onPreferences: (patch: Partial<Preferences>) => void;
  services: Service[];
  incompleteOperations: Operation[];
  environments: Environment[];
  variables: Variable[];
  confirmations: Array<Record<string, unknown>>;
  onAddEnvironment: () => void;
  onEditEnvironment: (environment: Environment) => void;
  onDeleteEnvironment: (environment: Environment) => void;
  onReorderEnvironments: (ids: string[]) => Promise<void>;
  onAddVariable: () => void;
  onEditVariable: (variable: Variable) => void;
  onDeleteVariable: (variable: Variable) => void;
  onConfirmation: (id: string, method: string, checked: boolean) => void;
  docsSettings: Record<string, unknown>;
  aiKey: string;
  onAiKey: (key: string) => void;
  aiStatus: string;
  onSaveAi: (event: FormEvent<HTMLFormElement>) => void;
  onTestAi: () => void;
  tokenTypes: TokenType[];
  onAddToken: () => void;
  onAddOAuth: () => void;
  onEditToken: (token: TokenType) => void;
  onDeleteToken: (token: TokenType) => void;
  scanRulesText: string;
  scanRulesProblems?: string[];
  scanRulesView?: ScanRulesView | null;
  scanPreset: string;
  onScanPreset: (presetId: string) => void;
  onScanRulesText: (text: string) => void;
  onSaveScanRules: () => void;
  onResetScanRules: (presetId?: string) => void;
  docJob: Record<string, unknown>;
  documentationMode: 'automatic' | 'manual';
  onDocumentationMode: (mode: 'automatic' | 'manual') => void;
  keptClones: string[];
  onDeleteClone: (clone: string) => void;
  onScanClone: (clone: string) => void;
  onStopDocs: () => void;
  onGenerateDocs: () => void;
  hasSnapshot: boolean;
  onCopyExternalPrompt: (kind: 'source' | 'enrich') => void;
  onExportExternalCatalog: () => void;
  onImportExternalSnapshot: () => void;
  busy: boolean;
}) {
  const [provider, setProvider] = useState(String(docsSettings.provider || 'local'));
  const profileSensitive = docsSettings.profileSensitive === true;
  const [providerBaseUrl, setProviderBaseUrl] = useState(String(docsSettings.baseUrl || ''));
  const [providerModel, setProviderModel] = useState(String(docsSettings.chatModel ?? docsSettings.model ?? ''));
  const [embeddingModel, setEmbeddingModel] = useState(String(docsSettings.embeddingModel || ''));
  const [dailyBudget, setDailyBudget] = useState(String(Math.max(0, Math.floor(Number(docsSettings.dailyTokenBudget) || 0))));
  const [modelChecks, setModelChecks] = useState<{ chat: { tone: 'ok' | 'error'; text: string } | null; embedding: { tone: 'ok' | 'error'; text: string } | null }>({ chat: null, embedding: null });
  const [checkingModels, setCheckingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const setScanPreset = onScanPreset;
  const [detected, setDetected] = useState<{ folder: string; projects: FolderSuggestion[]; notes: string[] } | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [searchInstructions, setSearchInstructions] = useState(preferences.apiSearch.instructions);
  const [historyStatus, setHistoryStatus] = useState('');
  const [responseMappings, setResponseMappings] = useState<ResponseMapping[]>([]);
  const [mappingError, setMappingError] = useState('');
  const [draggedEnvironment, setDraggedEnvironment] = useState('');
  const [environmentDropTarget, setEnvironmentDropTarget] = useState('');
  const [environmentOrderError, setEnvironmentOrderError] = useState('');
  const searchInstructionsRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setSearchInstructions(preferences.apiSearch.instructions);
  }, [preferences.apiSearch.instructions]);
  useEffect(() => {
    if (section !== 'variables') return;
    let active = true;
    api.listResponseMappings().then((result) => {
      if (active) setResponseMappings(arrayOf<ResponseMapping>(record(result).mappings));
    }).catch((error: unknown) => {
      if (active) setMappingError(errorMessage(error));
    });
    return () => { active = false; };
  }, [section]);
  useEffect(() => {
    setProvider(String(docsSettings.provider || 'local'));
    setProviderBaseUrl(String(docsSettings.baseUrl || ''));
    setProviderModel(String(docsSettings.chatModel ?? docsSettings.model ?? ''));
    setEmbeddingModel(String(docsSettings.embeddingModel || ''));
    setDailyBudget(String(Math.max(0, Math.floor(Number(docsSettings.dailyTokenBudget) || 0))));
    setModelChecks({ chat: null, embedding: null });
    setAvailableModels([]);
    setModelsError('');
  }, [docsSettings.baseUrl, docsSettings.model, docsSettings.chatModel, docsSettings.embeddingModel, docsSettings.provider, docsSettings.dailyTokenBudget]);
  const [pendingConsent, setPendingConsent] = useState<{ provider: string; consent: Consent } | null>(null);
  const changeProvider = (next: string) => {
    if (next !== 'local' && next !== String(docsSettings.provider || 'local')) {
      // A hosted provider receives redacted questions, so the person agrees to the current wording before it can be chosen.
      void consentNeeded(next).then((needed) => { if (needed) setPendingConsent({ provider: next, consent: needed }); else applyProvider(next); }).catch(() => undefined);
      return;
    }
    applyProvider(next);
  };
  const applyProvider = (next: string) => {
    const currentProvider = String(docsSettings.provider || 'local');
    setProvider(next);
    setProviderBaseUrl(currentProvider === next
      ? String(docsSettings.baseUrl || '')
      : next === 'local' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:11434/v1');
    setProviderModel(currentProvider === next ? String(docsSettings.chatModel ?? docsSettings.model ?? '') : '');
    setEmbeddingModel(currentProvider === next ? String(docsSettings.embeddingModel || '') : '');
    setModelChecks({ chat: null, embedding: null });
    setAvailableModels([]);
    setModelsError('');
  };
  const loadAvailableModels = async () => {
    setLoadingModels(true);
    setModelsError('');
    try {
      const result = record(await api.listModels({
        provider,
        baseUrl: providerBaseUrl,
        model: providerModel,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const models = arrayOf<string>(result.models);
      setAvailableModels(models);
      if (models.length === 0) {
        setModelsError('The server responded, but it has no installed models.');
      }
      // The chat model is never chosen for the user: the first model in the list may be an embedding model, and a model that
      // was saved but is not listed stays visible as "saved" so nothing changes without a click.
    } catch (error) {
      setAvailableModels([]);
      setModelsError(errorMessage(error));
    } finally {
      setLoadingModels(false);
    }
  };
  // Tiny fixed test requests to the chosen models. `only` limits the check to one slot (used when a model is picked).
  const checkModels = async (only?: 'chat' | 'embedding', chosenChat = providerModel, chosenEmbedding = embeddingModel) => {
    setCheckingModels(true);
    try {
      const next = { chat: only === 'embedding' ? modelChecks.chat : null, embedding: only === 'chat' ? modelChecks.embedding : null } as typeof modelChecks;
      if (only !== 'embedding' && chosenChat) {
        const reply = record(await api.probeModel({ provider, baseUrl: providerBaseUrl, model: chosenChat, wants: 'both' }));
        const problem = resultError(reply);
        next.chat = problem ? { tone: 'error', text: problem } : describeProbe(chosenChat, record(reply.result) as unknown as ModelProbeResult, 'chat');
      }
      if (only !== 'chat' && chosenEmbedding && provider !== 'claude') {
        const reply = record(await api.probeModel({ provider, baseUrl: providerBaseUrl, model: chosenEmbedding, wants: 'embedding' }));
        const problem = resultError(reply);
        next.embedding = problem ? { tone: 'error', text: problem } : describeProbe(chosenEmbedding, record(reply.result) as unknown as ModelProbeResult, 'embedding');
      }
      setModelChecks(next);
    } catch (error) {
      setModelChecks({ chat: { tone: 'error', text: errorMessage(error) }, embedding: null });
    } finally {
      setCheckingModels(false);
    }
  };
  const chatChoices = availableModels.filter((model) => !looksLikeEmbeddingModel(model));
  const hiddenEmbeddingModels = availableModels.filter((model) => looksLikeEmbeddingModel(model));
  useEffect(() => {
    if (section === 'ai' && provider === 'local' && providerBaseUrl) void loadAvailableModels();
  }, [section, provider, providerBaseUrl]);
  const insertSearchHint = (label: string, example: string) => {
    const editor = searchInstructionsRef.current;
    if (!editor) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const separator = start > 0 && !searchInstructions.slice(0, start).endsWith('\n') ? '\n' : '';
    const snippet = `${separator}${label}: ${example}`;
    const next = `${searchInstructions.slice(0, start)}${snippet}${searchInstructions.slice(end)}`;
    setSearchInstructions(next);
    window.requestAnimationFrame(() => {
      editor.focus();
      const cursor = start + snippet.length;
      editor.setSelectionRange(cursor, cursor);
    });
  };
  // --- Settings search (S18): registry search, deep links, focus and pulse ---
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [pendingSetting, setPendingSetting] = useState<string | null>(null);
  const searchResults = useMemo(() => searchSettings(searchQuery, undefined, 20), [searchQuery]);
  const allSearchResults = useMemo(() => searchSettings(searchQuery, undefined, 500), [searchQuery]);
  const sectionCounts = useMemo(() => countsBySection(allSearchResults), [allSearchResults]);
  const searching = searchQuery.trim().length > 0;
  const hasUnsavedGuidance = searchInstructions !== preferences.apiSearch.instructions;
  const openSetting = async (result: SettingResult) => {
    if (result.entry.section !== section && section === 'api-search' && hasUnsavedGuidance && !(await confirmAction(discardGuidance()))) return;
    if (result.entry.section !== section && section === 'api-search' && hasUnsavedGuidance) setSearchInstructions(preferences.apiSearch.instructions);
    setSearchQuery('');
    try { window.history.replaceState(null, '', settingHash(result.entry)); } catch { /* a hash is a convenience, not a requirement */ }
    onSection(result.entry.section);
    setPendingSetting(result.entry.anchor);
  };
  const openAnchor = (anchor: string) => {
    const entry = registry.find((item) => item.anchor === anchor);
    if (!entry) return;
    try { window.history.replaceState(null, '', settingHash(entry)); } catch { /* optional */ }
    onSection(entry.section);
    setPendingSetting(entry.anchor);
  };
  useEffect(() => {
    if (focusSetting) setPendingSetting(focusSetting.id);
  }, [focusSetting]);
  useEffect(() => {
    if (!pendingSetting) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`.settings-content [data-setting-id="${pendingSetting}"]`);
      if (!target) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
      const focusable = target.matches('input, select, textarea, button, a[href]') ? target : target.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, button:not([disabled])');
      focusable?.focus({ preventScroll: true });
      target.classList.add('setting-pulse');
      window.setTimeout(() => target.classList.remove('setting-pulse'), 1300);
      setPendingSetting(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingSetting, section]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [rulePacksEnabled, setRulePacksEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    void api.rulePacksStatus().then((s) => { if (alive) setRulePacksEnabled((s as { enabled?: boolean }).enabled === true); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const nav: Array<{ id: SettingsSection; title: string; caption: string; icon: IconName }> = [
    { id: 'appearance', title: 'Appearance', caption: 'Theme and accent', icon: 'contrast' },
    { id: 'shortcuts', title: 'Keyboard shortcuts', caption: 'Customize key commands', icon: 'command' },
    { id: 'api-search', title: 'API search', caption: 'Intent and entity hints', icon: 'search' },
    { id: 'contracts', title: 'API contracts', caption: 'Incomplete contract approval', icon: 'document-check' },
    { id: 'environments', title: 'Environments', caption: 'Hosts and confirmations', icon: 'globe' },
    { id: 'tokens', title: 'Token types', caption: 'Authentication setups', icon: 'key' },
    { id: 'variables', title: 'Variables', caption: 'Reusable values', icon: 'variables' },
    { id: 'ai', title: 'AI model and provider', caption: 'Optional assistance', icon: 'sparkle' },
    { id: 'scan-rules', title: 'Scan rules', caption: 'Source annotations', icon: 'sliders' },
    { id: 'documentation', title: 'Documentation', caption: 'Generated descriptions', icon: 'document' },
    { id: 'privacy', title: 'Privacy and data', caption: 'Local data and safeguards', icon: 'shield' },
  ];
  // `data` is not user-reorderable, so it is always last and does not touch the saved settingsOrder preference.
  const dataNav: { id: SettingsSection; title: string; caption: string; icon: IconName } = { id: 'data', title: 'Data', caption: 'Backups and restore', icon: 'database' };
  // Rule packs (step S47) are behind the `rulepacks` flag, so the page is not in the list until it is on. Like Data, it is not reorderable.
  const packsNav: { id: SettingsSection; title: string; caption: string; icon: IconName } = { id: 'rule-packs', title: 'Rule packs', caption: 'Community scan rules', icon: 'package' };
  const aboutNav: { id: SettingsSection; title: string; caption: string; icon: IconName } = { id: 'about', title: 'About', caption: 'Version and updates', icon: 'info' };
  const guardInput = (key: 'depth' | 'fields' | 'aliases') => (
    <input
      type="number"
      min={1}
      max={100000}
      step={1}
      value={preferences.graphqlGuards[key]}
      onChange={(event) => {
        const value = Math.floor(Number(event.target.value));
        if (Number.isFinite(value) && value >= 1 && value <= 100000) onPreferences({ graphqlGuards: { ...preferences.graphqlGuards, [key]: value } });
      }}
    />
  );
  const orderedNav = [...preferences.settingsOrder
    .map((id) => nav.find((item) => item.id === id))
    .filter((item): item is typeof nav[number] => Boolean(item)), ...(rulePacksEnabled ? [packsNav] : []), dataNav, aboutNav];
  const reorderSettings = (source: SettingsSection, target: SettingsSection) => {
    if (source === target) return;
    const next = [...preferences.settingsOrder];
    const from = next.indexOf(source);
    const to = next.indexOf(target);
    if (from < 0 || to < 0) return;
    next.splice(from, 1);
    next.splice(to, 0, source);
    onPreferences({ settingsOrder: next });
  };
  const moveSettings = (id: SettingsSection, offset: -1 | 1) => {
    const index = preferences.settingsOrder.indexOf(id);
    const target = preferences.settingsOrder[index + offset];
    if (index >= 0 && target) reorderSettings(id, target);
  };
  const startSettingsDrag = (event: ReactDragEvent<HTMLButtonElement>, id: SettingsSection) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };
  const dropSettingsItem = (event: ReactDragEvent<HTMLButtonElement>, target: SettingsSection) => {
    event.preventDefault();
    const source = event.dataTransfer.getData('text/plain') as SettingsSection;
    if (preferences.settingsOrder.includes(source)) reorderSettings(source, target);
  };
  const persistEnvironmentOrder = async (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    const ids = environments.map((environment) => environment.environmentId || environment.id || '').filter(Boolean);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, sourceId);
    setEnvironmentOrderError('');
    try {
      await onReorderEnvironments(ids);
    } catch (error) {
      setEnvironmentOrderError(errorMessage(error));
    }
  };
  const moveEnvironment = (id: string, offset: -1 | 1) => {
    const index = environments.findIndex((environment) => (environment.environmentId || environment.id) === id);
    const target = environments[index + offset];
    if (target) void persistEnvironmentOrder(id, target.environmentId || target.id || '');
  };
  const methodsRows = (environment: Environment) => {
    const environmentId = environment.environmentId || environment.id || '';
    const row = confirmations.find((item) => item.environmentId === environmentId);
    const settings = record(row?.methods);
    return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => (
      <label className="method-confirm" key={method}><input type="checkbox" checked={settings[method] === true} onChange={(event) => onConfirmation(environmentId, method, event.target.checked)} /><span>{method}</span></label>
    ));
  };
  return (
    <div className="settings-page">
      {pendingConsent && <ConsentDialog subject={pendingConsent.provider} consent={pendingConsent.consent} onDone={(agreed) => { const next = pendingConsent.provider; setPendingConsent(null); if (agreed) applyProvider(next); }} />}
      <div className="page-heading settings-heading"><div><p className="breadcrumb">WORKSPACE <span>/</span> SETTINGS</p><h1>Settings</h1><p className="page-description">Make Reqzen work the way you do.</p></div></div>
      <SettingsSearch query={searchQuery} onQuery={setSearchQuery} results={searchResults} onSelect={openSetting} inputRef={searchInputRef} chatEnabled={chatEnabled} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <p className="settings-nav-hint">Drag sections to reorder. Use Alt + ↑ or Alt + ↓ with the keyboard.</p>
          {orderedNav.map((item) => <button
            key={item.id}
            className={`${section === item.id ? 'active' : ''}${searching && !sectionCounts[item.id] ? ' no-match' : ''}`.trim()}
            type="button"
            draggable
            aria-current={section === item.id ? 'page' : undefined}
            onClick={() => onSection(item.id)}
            onDragStart={(event) => startSettingsDrag(event, item.id)}
            onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
            onDrop={(event) => dropSettingsItem(event, item.id)}
            onKeyDown={(event) => {
              if (!event.altKey) return;
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                moveSettings(item.id, event.key === 'ArrowUp' ? -1 : 1);
              }
            }}
          ><span className="settings-drag-handle" aria-hidden="true"><Icon name="grip" /></span><span className="settings-nav-icon"><Icon name={item.icon} /></span><span><strong>{item.title}</strong><small>{item.caption}</small></span>{searching && <span className="settings-count" aria-label={`${sectionCounts[item.id] ?? 0} matches`}>{sectionCounts[item.id] ?? 0}</span>}<span className="settings-chevron"><Icon name="chevron-right" /></span></button>)}
        </nav>
        <div className="settings-content">
          {section === 'appearance' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Appearance</h2><p>Comfortable to read in every light.</p></div></div>
              <Field group settingId="appearance.theme" label="Theme"><div className="segmented-control" role="group" aria-label="Theme">
                {(['system', 'light', 'dark'] as const).map((mode) => <button type="button" key={mode} className={preferences.mode === mode ? 'selected' : ''} aria-pressed={preferences.mode === mode} onClick={() => onPreferences({ mode })}>{mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}</button>)}
              </div></Field>
              <Field group settingId="appearance.accent" label="Accent colour" hint="Colour is used for focus, primary actions, and selection.">
                <div className="palette-choices">
                  {(['system', 'blue', 'teal', 'violet', 'amber', 'graphite'] as const).map((palette) => <button key={palette} type="button" className={`palette-choice palette-${palette} ${preferences.palette === palette ? 'selected' : ''}`} aria-pressed={preferences.palette === palette} onClick={() => onPreferences({ palette })}><span />{palette === 'blue' ? 'Ocean blue' : palette === 'system' ? 'Follow system' : palette[0].toUpperCase() + palette.slice(1)}</button>)}
                </div>
              </Field>
              <Field group settingId="appearance.density" label="Density" hint="Compact makes controls and rows shorter so more fits on screen. Text stays the same size.">
                <div className="segmented-control" role="group" aria-label="Density">
                  {(['comfortable', 'compact'] as const).map((density) => <button type="button" key={density} className={preferences.density === density ? 'selected' : ''} aria-pressed={preferences.density === density} aria-label={density === 'comfortable' ? 'Comfortable' : 'Compact'} onClick={() => onPreferences({ density })}>{density === 'comfortable' ? 'Comfortable' : 'Compact'}</button>)}
                </div>
              </Field>
              <label data-setting-id="appearance.notify" className="check-row">
                <input type="checkbox" checked={preferences.notifyWhenDone} onChange={(event) => onPreferences({ notifyWhenDone: event.target.checked })} />
                <span><strong>Notify me when work finishes</strong><small>Shows a system notification when a scan, flow or long request finishes while Reqzen is in the background. It says only what finished, never names, addresses or results. Progress also shows on the Dock or taskbar icon.</small></span>
              </label>
              <div data-setting-id="appearance.text-size" className="text-size-setting">
                <div><strong>Text and interface size</strong><p>Uses your system font. Scaling also enlarges controls for readability.</p></div>
                <div className="text-size-controls" role="group" aria-label="Text and interface size">
                  <Button type="button" aria-label="Decrease text size" disabled={preferences.textScale <= 80} onClick={() => onPreferences({ textScale: preferences.textScale - 10 })}>A<Icon name="minus" size={12} /></Button>
                  <output aria-live="polite">{preferences.textScale}%</output>
                  <Button type="button" aria-label="Increase text size" disabled={preferences.textScale >= 150} onClick={() => onPreferences({ textScale: preferences.textScale + 10 })}>A<Icon name="plus" size={12} /></Button>
                  <Button type="button" onClick={() => onPreferences({ textScale: 100 })} disabled={preferences.textScale === 100}>Reset</Button>
                </div>
              </div>
            </section>
          )}
          {section === 'shortcuts' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Keyboard shortcuts</h2><p>Select a command and press a new key combination.</p></div><Button data-setting-id="shortcuts.reset" onClick={() => onPreferences({ shortcuts: { ...defaultPreferences.shortcuts } })}>Reset defaults</Button></div>
              <div className="shortcut-editor">
                {([
                  ['command', 'Open command palette'],
                  ['settings', 'Open settings'],
                  ['find', 'Find in page'],
                  ['snapshot', 'Open snapshot'],
                  ['newRequest', 'New request'],
                  ['send', 'Send current request'],
                ] as const).map(([action, label]) => (
                  <label data-setting-id={`shortcuts.${action}`} className="shortcut-editor-row" key={action}>
                    <span>{label}</span>
                    <input
                      readOnly
                      value={shortcut(api.platform, preferences.shortcuts[action])}
                      aria-label={`${label} shortcut`}
                      onKeyDown={(event) => {
                        event.preventDefault();
                        const value = shortcutFromKeyboardEvent(event.nativeEvent);
                        if (!value) return;
                        const duplicate = (Object.entries(preferences.shortcuts) as Array<[ShortcutAction, string]>)
                          .some(([other, shortcutValue]) => other !== action && shortcutValue === value);
                        if (duplicate) {
                          event.currentTarget.setCustomValidity('That shortcut is already assigned.');
                          event.currentTarget.reportValidity();
                          return;
                        }
                        event.currentTarget.setCustomValidity('');
                        onPreferences({ shortcuts: { ...preferences.shortcuts, [action]: value } });
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="privacy-note">Use a letter, number, comma, or Enter with optional Ctrl, Command, Alt, or Shift. Escape remains reserved for closing panels.</div>
            </section>
          )}
          {section === 'api-search' && (
            <section className="settings-card">
              <div className="card-title-row">
                <div><h2>API search hints</h2><p>Describe how natural-language searches should understand your API catalog.</p></div>
                <Button data-setting-id="api-search.reset" type="button" onClick={() => {
                  setSearchInstructions(defaultPreferences.apiSearch.instructions);
                  onPreferences({ apiSearch: { ...defaultPreferences.apiSearch } });
                }}>Reset defaults</Button>
              </div>
              <div className="search-hint-guide">
                <div><strong>Write natural guidance</strong><span>Use short, specific statements. The editor is free-form and preserves normal cursor, selection, and keyboard editing behavior.</span></div>
                <div data-setting-id="api-search.insert-chips" className="search-hint-keywords" role="group" aria-label="Insert a search hint keyword">
                  <span>Insert:</span>
                  <button type="button" onClick={() => insertSearchHint('Action', 'Treat “find”, “fetch”, and “get” as the same request.')}>Action</button>
                  <button type="button" onClick={() => insertSearchHint('Entity', '“customer” refers to the account resource.')}>Entity</button>
                  <button type="button" onClick={() => insertSearchHint('Version', 'Prefer v2 unless another version is requested.')}>Version</button>
                  <button type="button" onClick={() => insertSearchHint('Context', 'For billing searches, use the Payments service.')}>Context</button>
                  <button type="button" onClick={() => insertSearchHint('Aliases', 'vehicle, automobile, car')}>Aliases</button>
                </div>
              </div>
              <Field settingId="api-search.guidance" label="Search guidance" hint="Action, entity, version, context, and aliases are suggested labels—not a required format.">
                <textarea
                  ref={searchInstructionsRef}
                  className="search-hints-editor"
                  rows={10}
                  maxLength={6000}
                  value={searchInstructions}
                  aria-label="API search guidance"
                  aria-describedby="api-search-scope api-search-count"
                  onChange={(event) => setSearchInstructions(event.target.value)}
                />
              </Field>
              <div className="search-hint-actions">
                <span id="api-search-count" className="search-hint-count">{searchInstructions.length.toLocaleString()} / 6,000 characters</span>
                <div className="button-row">
                  <Button data-setting-id="api-search.discard" type="button" disabled={searchInstructions === preferences.apiSearch.instructions} onClick={() => setSearchInstructions(preferences.apiSearch.instructions)}>Discard changes</Button>
                  <Button data-setting-id="api-search.save" type="button" variant="primary" disabled={searchInstructions === preferences.apiSearch.instructions} onClick={() => onPreferences({ apiSearch: { instructions: searchInstructions } })}>Save guidance</Button>
                </div>
              </div>
              <div id="api-search-scope" className="privacy-note">Search stays within the selected service, or All services. Method, version, and entity matching always use the catalog. For reliable local alias matching, keep an “Equivalent entity names:” section with comma- or equals-separated groups; other free-form guidance improves AI-assisted ranking when enabled.</div>
            </section>
          )}
          {section === 'contracts' && (
            <>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Request Builder parameters</h2><p>Path and query parameters are always available. Header and body parameters stay disabled by default.</p></div></div>
                <label data-setting-id="contracts.header-parameters" className="check-row">
                  <input
                    type="checkbox"
                    checked={preferences.showHeaderParameters}
                    onChange={(event) => onPreferences({ showHeaderParameters: event.target.checked })}
                  />
                  <span><strong>Show header parameters</strong><small>Enable declared header inputs in the Request Builder. Request-body parameters remain hidden; edit the body directly instead.</small></span>
                </label>
                <label data-setting-id="contracts.max-open-tabs" className="settings-number">
                  <span><strong>Open tabs limit</strong><small>How many requests can stay open as tabs (2 to 50). At the limit, the oldest tab without unsent edits is replaced.</small></span>
                  <input
                    type="number" min={2} max={50} step={1} value={preferences.maxOpenTabs}
                    onChange={(event) => {
                      const value = Math.floor(Number(event.target.value));
                      if (Number.isFinite(value) && value >= 2 && value <= 50) onPreferences({ maxOpenTabs: value });
                    }}
                  />
                </label>
              </section>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>GraphQL cost warnings</h2><p>The Request Builder warns, before sending, when a GraphQL query goes above these limits. The warning never blocks sending.</p></div></div>
                <div className="settings-number-grid">
                  <label data-setting-id="contracts.graphql-depth" className="settings-number">
                    <span><strong>Maximum depth</strong><small>Levels of nested fields.</small></span>
                    {guardInput('depth')}
                  </label>
                  <label data-setting-id="contracts.graphql-fields" className="settings-number">
                    <span><strong>Maximum fields</strong><small>Total fields the query asks for, fragments included.</small></span>
                    {guardInput('fields')}
                  </label>
                  <label data-setting-id="contracts.graphql-aliases" className="settings-number">
                    <span><strong>Maximum aliases</strong><small>Fields renamed with an alias, which repeat work.</small></span>
                    {guardInput('aliases')}
                  </label>
                </div>
              </section>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Incomplete API contracts</h2><p>Approve all services at once, or choose only the services you trust.</p></div></div>
                <label data-setting-id="contracts.approve-all" className="check-row contract-all-row">
                  <input
                    type="checkbox"
                    checked={preferences.acceptAllIncompleteContracts}
                    onChange={(event) => onPreferences({
                      acceptAllIncompleteContracts: event.target.checked,
                      acceptedIncompleteServices: event.target.checked ? [] : preferences.acceptedIncompleteServices,
                    })}
                  />
                  <span><strong>Approve incomplete contracts for all APIs</strong><small>This approval still verifies enabled environments, required parameters, and request destinations.</small></span>
                </label>
                <div data-setting-id="contracts.service-approval" className="contract-service-list">
                  {services.map((service) => {
                    const incompleteCount = incompleteOperations.filter((operation) =>
                      operation.serviceId === service.serviceId || operation.serviceName === service.name).length;
                    const key = service.serviceId || service.name;
                    return (
                      <label className="contract-service-row" key={key}>
                        <input
                          type="checkbox"
                          disabled={preferences.acceptAllIncompleteContracts}
                          checked={preferences.acceptAllIncompleteContracts || preferences.acceptedIncompleteServices.includes(key)}
                          onChange={(event) => onPreferences({
                            acceptedIncompleteServices: event.target.checked
                              ? [...new Set([...preferences.acceptedIncompleteServices, key])]
                              : preferences.acceptedIncompleteServices.filter((value) => value !== key),
                          })}
                        />
                        <span><strong>{service.name}</strong><small>{incompleteCount ? `${incompleteCount} API${incompleteCount === 1 ? '' : 's'} with an incomplete contract` : 'Contract complete'}</small></span>
                      </label>
                    );
                  })}
                  {services.length === 0 && <EmptyState title="No services loaded" text="Open or scan an API catalog to manage service approvals." />}
                </div>
              </section>
            </>
          )}
          {section === 'environments' && (
            <>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Environments</h2><p>Drag to reorder. Requests are limited to the selected enabled environment's exact origin.</p></div><Button data-setting-id="environments.add" variant="primary" onClick={onAddEnvironment}><Icon name="plus" /> Add environment</Button></div>
                {environmentOrderError && <p className="field-error" role="alert">{environmentOrderError}</p>}
                {environments.length ? environments.map((environment, index) => {
                  const id = environment.id || environment.environmentId || '';
                  return (
                  <div
                    className={`environment-card ${environmentDropTarget === id ? 'drop-target' : ''}`}
                    key={id}
                    onDragOver={(event) => { event.preventDefault(); setEnvironmentDropTarget(id); }}
                    onDrop={(event) => {
                      event.preventDefault();
                      void persistEnvironmentOrder(draggedEnvironment || event.dataTransfer.getData('text/plain'), id);
                      setDraggedEnvironment('');
                      setEnvironmentDropTarget('');
                    }}
                  >
                    <div data-setting-id="environments.edit-remove" className="environment-card-head"><span className={`environment-avatar ${environment.production ? 'is-prod' : ''}`}>{environment.name.slice(0, 1).toUpperCase()}</span><div className="environment-card-name"><strong>{environment.name}{environment.production && <span className="prod-badge">PROD</span>}</strong><code>{environment.baseUrl}</code><small>{environment.yours ? 'Your environment' : environment.overridden ? 'Snapshot environment · address overridden' : 'From snapshot'}</small></div><div className="environment-card-actions">{environment.yours && <><button type="button" className="text-button" onClick={() => onEditEnvironment(environment)}>Edit</button><button type="button" className="text-button text-danger" onClick={() => onDeleteEnvironment(environment)}>Remove</button></>}</div></div>
                    <div data-setting-id="environments.reorder" className="environment-order-controls">
                      <button
                        type="button"
                        className="environment-drag-handle"
                        draggable
                        aria-label={`Drag ${environment.name} to reorder`}
                        onDragStart={(event) => {
                          setDraggedEnvironment(id);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', id);
                        }}
                        onDragEnd={() => { setDraggedEnvironment(''); setEnvironmentDropTarget(''); }}
                        title="Drag to reorder"
                      ><Icon name="grip" /></button>
                      <button type="button" className="icon-button" aria-label={`Move ${environment.name} up`} disabled={index === 0} onClick={() => moveEnvironment(id, -1)}><Icon name="arrow-up" /></button>
                      <button type="button" className="icon-button" aria-label={`Move ${environment.name} down`} disabled={index === environments.length - 1} onClick={() => moveEnvironment(id, 1)}><Icon name="arrow-down" /></button>
                    </div>
                    <div data-setting-id="environments.ask-before-sending" className="confirmation-settings"><strong>Ask before sending</strong><div>{methodsRows(environment)}</div><small className={environment.production ? 'confirmation-note is-production' : 'confirmation-note'}>{environment.production ? 'Production safety: keep confirmations on for write requests unless your team accepts the risk.' : 'Confirmations apply before the selected HTTP methods are sent.'}</small></div>
                    <EnvironmentCookies environmentId={id} environmentName={environment.name} />
                  </div>
                ); }) : <EmptyState title="No environments yet" text="Add a base address to prepare requests. Requests will never be sent automatically." action={<Button onClick={onAddEnvironment}>Add environment</Button>} />}
              </section>
            </>
          )}
          {section === 'variables' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Variables</h2><p>Use reusable values in request inputs.</p></div><Button data-setting-id="variables.add" variant="primary" onClick={onAddVariable}><Icon name="plus" /> Add variable</Button></div>
              {variables.length ? <div className="variable-list">{variables.map((variable) => <div className="variable-row" key={variable.id}><code>{`{{${variable.name}}}`}</code><span>{variable.value ? 'Shared value saved' : 'Environment-specific values saved'}</span><button className="text-button" type="button" onClick={() => onEditVariable(variable)}>Edit</button><button className="text-button text-danger" type="button" onClick={() => onDeleteVariable(variable)}>Remove</button></div>)}</div> : <EmptyState title="No variables yet" text="Add a variable for values you reuse across API requests." action={<Button onClick={onAddVariable}>Add variable</Button>} />}
              {responseMappings.length > 0 && (
                <div className="history-settings-panel">
                  <div data-setting-id="variables.response-mappings"><h3>Automatic response updates</h3><p>Values update only after the source API succeeds in the selected environment.</p></div>
                  {responseMappings.map((mapping) => (
                    <div className="variable-row" key={mapping.id}>
                      <code>{variables.find((variable) => variable.id === mapping.variableId)?.name || 'Removed variable'}</code>
                      <span>{mapping.operationId} · {mapping.segments.join('.')} · {environments.find((environment) => (environment.environmentId || environment.id) === mapping.environmentId)?.name || 'Unavailable environment'}{mapping.lastError ? ` · ${mapping.lastError}` : ''}</span>
                      <button type="button" className="text-button text-danger" onClick={() => {
                        void api.deleteResponseMapping(mapping.id).then((result) => {
                          const problem = resultError(result);
                          if (problem) throw new Error(problem);
                          setResponseMappings((current) => current.filter((item) => item.id !== mapping.id));
                          setMappingError('');
                        }).catch((error: unknown) => setMappingError(errorMessage(error)));
                      }}>Remove mapping</button>
                    </div>
                  ))}
                </div>
              )}
              {mappingError && <p className="field-error" role="alert">{mappingError}</p>}
            </section>
          )}
          {section === 'tokens' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Token types</h2><p>Reusable access-token setup for API environments.</p></div><div className="card-title-actions"><Button data-setting-id="tokens.add" variant="primary" onClick={onAddToken}><Icon name="plus" /> Add token type</Button><Button onClick={onAddOAuth}><Icon name="plus" /> Add OAuth sign-in</Button></div></div>
              <label data-setting-id="tokens.use-by-default" className="check-row">
                <input
                  type="checkbox"
                  checked={preferences.useAccessTokenByDefault}
                  onChange={(event) => onPreferences({ useAccessTokenByDefault: event.target.checked })}
                />
                <span><strong>Use access token by default</strong><small>New requests start with Access Token (Bearer). Disable this to start them with No Access Token. Authentication can still be changed for each request.</small></span>
              </label>
              {tokenTypes.length ? <div data-setting-id="tokens.list" className="token-list">{tokenTypes.map((token) => (
                <div className="token-card" key={token.id}>
                  <span className="environment-avatar">{token.name.slice(0, 1).toUpperCase()}</span>
                  <div className="token-card-main"><strong>{token.name}</strong><code>{token.mode === 'oauth' ? (token.oauth?.tokenUrl || '') : (token.url || (token.operation?.pathTemplate || 'Saved API token operation'))}</code><small>{token.mode === 'oauth' ? describeOAuth(token) : `${token.method || 'API'} · ${token.auth === 'none' ? 'No access-token auth' : token.auth === 'bearer' ? 'Bearer access token' : 'Basic access token'}`}</small></div>
                  <div className="environment-card-actions"><button type="button" className="text-button" onClick={() => onEditToken(token)}>Edit</button><button type="button" className="text-button text-danger" onClick={() => onDeleteToken(token)}>Remove</button></div>
                </div>
              ))}</div> : <EmptyState title="No token types" text="Add a token endpoint or saved API operation to generate credentials for a request." action={<Button onClick={onAddToken}>Add token type</Button>} />}
            </section>
          )}
          {section === 'ai' && (
            <>
              <form className="settings-card" onSubmit={onSaveAi}>
                <div className="card-title-row"><div><h2>AI model and provider</h2><p>AI is optional. Basic scanning and request building work without it.</p></div><span className="optional-chip">OPTIONAL</span></div>
                <div className="ai-workflow-settings">
                  <div className="card-title-row"><div><h3>AI workflow controls</h3><p>Choose which features may contact the configured model. Offline search and deterministic field recognition always remain available.</p></div></div>
                  <label data-setting-id="ai.catalog-suggestions" className="check-row"><input name="aiSearch" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).search !== false} /><span><strong>Catalog suggestions</strong><small>Allow the AI agents to rerank search candidates. Local search remains active when disabled.</small></span></label>
                  <label data-setting-id="ai.request-planning" className="check-row"><input name="aiRequestPlanning" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).requestPlanning !== false} /><span><strong>Request planning</strong><small>Allow an applied request document to suggest path, query, header, and body values.</small></span></label>
                  <label data-setting-id="ai.documentation-generation" className="check-row"><input name="aiDocumentation" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).documentation !== false} /><span><strong>Documentation generation</strong><small>Allow documentation agents to use model output. Factual contract descriptions remain a separate fallback.</small></span></label>
                  <Field settingId="ai.planning-instructions" label="Request planning instructions" hint="Optional workspace rules appended to each request-planning prompt. Do not include secrets.">
                    <textarea name="requestPlanningInstructions" rows={4} defaultValue={String(docsSettings.requestPlanningInstructions || '')} placeholder="Prefer existing variable placeholders. Leave uncertain values blank." />
                  </Field>
                </div>
                <Field settingId="ai.provider" label="Provider"><select name="provider" value={provider} onChange={(event) => changeProvider(event.target.value)}><option value="local">Local model (Ollama)</option><option value="openai" disabled={profileSensitive}>OpenAI-compatible</option><option value="claude" disabled={profileSensitive}>Claude API</option></select>{profileSensitive && <span className="field-hint" role="note" data-testid="profile-sensitive-note">This profile is marked sensitive, so only a model on this computer can be used.</span>}</Field>
                {provider === 'local' && <>
                  <Field settingId="ai.ollama-url" label="Local Ollama server URL" hint="Use a loopback URL on this computer."><input name="baseUrl" value={providerBaseUrl || 'http://127.0.0.1:11434'} onChange={(event) => { setProviderBaseUrl(event.target.value); setAvailableModels([]); }} placeholder="http://127.0.0.1:11434" /></Field>
                  <Field settingId="ai.installed-model" label="Chat model" hint={hiddenEmbeddingModels.length > 0 ? `Embedding models (${hiddenEmbeddingModels.join(', ')}) are not listed here because they cannot chat.` : undefined}><select name="model" value={providerModel} onChange={(event) => { setProviderModel(event.target.value); if (event.target.value) void checkModels('chat', event.target.value); else setModelChecks((previous) => ({ ...previous, chat: null })); }}><option value="">Choose a chat model</option>{chatChoices.map((model) => <option value={model} key={model}>{model}</option>)}{providerModel && !chatChoices.includes(providerModel) && <option value={providerModel}>{providerModel} · saved</option>}</select></Field>
                  <Field settingId="ai.embedding-model" label="Embedding model" hint="Optional. Makes catalog search smarter. Without one, search uses keywords only."><select name="embeddingModel" value={embeddingModel} onChange={(event) => { setEmbeddingModel(event.target.value); if (event.target.value) void checkModels('embedding', providerModel, event.target.value); else setModelChecks((previous) => ({ ...previous, embedding: null })); }}><option value="">None (keywords only)</option>{availableModels.map((model) => <option value={model} key={model}>{model}</option>)}{embeddingModel && !availableModels.includes(embeddingModel) && <option value={embeddingModel}>{embeddingModel} · saved</option>}</select></Field>
                  <div className="button-row"><Button data-setting-id="ai.load-models" type="button" onClick={() => { void loadAvailableModels(); }} disabled={loadingModels || !providerBaseUrl.trim()}>{loadingModels ? 'Loading models…' : 'Load installed models'}</Button></div>
                  {modelsError && <p className="field-error" role="status">{modelsError}</p>}
                </>}
                {provider === 'openai' && <>
                  <Field settingId="ai.openai-base-url" label="OpenAI-compatible API base URL"><input name="baseUrl" value={providerBaseUrl} onChange={(event) => { setProviderBaseUrl(event.target.value); setAvailableModels([]); }} placeholder="https://api.example.com/v1" /></Field>
                  <Field settingId="ai.model-id" label="Chat model ID"><input name="model" list="available-ai-models" value={providerModel} onChange={(event) => { setProviderModel(event.target.value); setModelChecks((previous) => ({ ...previous, chat: null })); }} placeholder="Model identifier" /></Field>
                  <Field settingId="ai.embedding-model-remote" label="Embedding model ID" hint="Optional. Leave empty to search by keywords only."><input name="embeddingModel" list="available-ai-models" value={embeddingModel} onChange={(event) => { setEmbeddingModel(event.target.value); setModelChecks((previous) => ({ ...previous, embedding: null })); }} placeholder="Embedding model identifier" /></Field>
                  <datalist id="available-ai-models">{availableModels.map((model) => <option value={model} key={model} />)}</datalist>
                  <div className="button-row"><Button data-setting-id="ai.load-models-remote" type="button" onClick={() => { void loadAvailableModels(); }} disabled={loadingModels || !providerBaseUrl.trim()}>{loadingModels ? 'Loading models…' : 'Load available models'}</Button></div>
                  {modelsError && <p className="field-error" role="status">{modelsError}</p>}
                </>}
                {provider === 'claude' && <input type="hidden" name="baseUrl" value="" />}
                {provider === 'claude' && <input type="hidden" name="model" value="" />}
                {provider !== 'local' && <Field settingId="ai.api-key" label="API key" hint="Held in memory only. Re-enter it after restarting Reqzen."><input type="password" autoComplete="off" value={aiKey} onChange={(event) => onAiKey(event.target.value)} placeholder={docsSettings.hasKey ? 'Key set for this session' : 'Not saved'} /></Field>}
                <p className="setting-moved" data-testid="docs-settings-link">Automatic descriptions and their instructions are set on the <button type="button" className="link-button" onClick={() => openAnchor('documentation.generate-after-scan')}>Documentation page</button>.</p>
                {docsSettings.modelsMigrated === 'embedding-moved' && <p className="field-error" role="status" data-testid="ai-models-migrated">The model you had saved only creates embeddings, so it was moved to the Embedding model. Choose a chat model, then save.</p>}
                {provider !== 'claude' && <div className="button-row"><Button data-setting-id="ai.check-model" type="button" onClick={() => { void checkModels(); }} disabled={checkingModels || (!providerModel && !embeddingModel)}>{checkingModels ? 'Checking…' : 'Check model'}</Button></div>}
                {modelChecks.chat && <p className={modelChecks.chat.tone === 'error' ? 'field-error' : 'model-status'} role={modelChecks.chat.tone === 'error' ? 'alert' : 'status'} data-testid="ai-chat-check">{modelChecks.chat.text}</p>}
                {modelChecks.embedding && <p className={modelChecks.embedding.tone === 'error' ? 'field-error' : 'model-status'} role={modelChecks.embedding.tone === 'error' ? 'alert' : 'status'} data-testid="ai-embedding-check">{modelChecks.embedding.text}</p>}
                {arrayOf<string>(record(docsSettings.aiHealth).messages).length > 0 && <p className="setting-moved" data-testid="ai-health">{arrayOf<string>(record(docsSettings.aiHealth).messages).join(' ')}</p>}
                <label data-setting-id="ai.daily-budget" className="settings-number">
                  <span><strong>Daily token budget</strong><small>0 means no limit. When today's AI use reaches it, AI features pause until tomorrow.</small></span>
                  <input type="number" name="dailyTokenBudget" min={0} max={1000000000} step="any" value={dailyBudget} onChange={(event) => setDailyBudget(event.target.value)} />
                </label>
                <p className="model-status" data-testid="ai-usage">{usageText(record(docsSettings.aiUsage))}</p>
                {aiStatus && <p className="model-status"><span className="status-dot" />{aiStatus}</p>}
                <div className="button-row"><Button data-setting-id="ai.check-connection" type="button" onClick={onTestAi} disabled={busy}>Check saved connection</Button><Button data-setting-id="ai.save" variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button></div>
              </form>
            </>
          )}
          {section === 'documentation' && (
            <form className="settings-card" onSubmit={onSaveAi}>
              <input type="hidden" name="provider" value={String(docsSettings.provider || 'local')} />
              <input type="hidden" name="baseUrl" value={String(docsSettings.baseUrl || '')} />
              <input type="hidden" name="model" value={String(docsSettings.model || '')} />
              <div className="card-title-row"><div><h2>Documentation</h2><p>Choose what Reqzen writes after a scan or manual run.</p></div></div>
              <div data-setting-id="documentation.mode" className="segmented-control" role="group" aria-label="Documentation mode">
                <button type="button" className={documentationMode === 'automatic' ? 'selected' : ''} aria-pressed={documentationMode === 'automatic'} onClick={() => onDocumentationMode('automatic')}>Automatic</button>
                <button type="button" className={documentationMode === 'manual' ? 'selected' : ''} aria-pressed={documentationMode === 'manual'} onClick={() => onDocumentationMode('manual')}>Manual</button>
              </div>
              {documentationMode === 'automatic' ? <>
                <label data-setting-id="documentation.generate-after-scan" className="check-row"><input name="generateAfterScan" type="checkbox" defaultChecked={docsSettings.generateAfterScan !== false} /><span><strong>Write descriptions after scanning</strong><small>Draft API descriptions after a successful scan.</small></span></label>
                <Field settingId="documentation.after-scan-instructions" label="After-scan instructions"><textarea name="afterScanInstructions" rows={7} defaultValue={String(docsSettings.afterScanInstructions || '')} placeholder="Optional instructions for generated API descriptions" /></Field>
              </> : <>
                <div className="documentation-status manual-status">
                  <span className={`status-dot ${docJob.state === 'running' ? 'running' : ''}`} />
                  <div><strong>{docJob.state === 'running' ? `Writing documentation · ${String(docJob.done || 0)} / ${String(docJob.total || 0)}` : 'Manual documentation run'}</strong><small>{docJob.state === 'running' ? 'Descriptions are being generated for the current catalog.' : 'Generate descriptions for APIs in the currently loaded catalog.'}</small></div>
                  {docJob.state === 'running' ? <Button type="button" onClick={onStopDocs}>Stop</Button> : <Button data-setting-id="documentation.generate-now" type="button" variant="primary" onClick={onGenerateDocs}>Generate now</Button>}
                </div>
                <DocumentationProgress job={docJob} />
                <Field settingId="documentation.manual-instructions" label="Manual-run instructions"><textarea name="instructions" rows={7} defaultValue={String(docsSettings.instructions || '')} placeholder="Optional instructions for documentation drafts" /></Field>
              </>}
              <div className="privacy-note">Documentation generation uses the AI provider selected in AI model and provider. Review generated text before sharing.</div>
              <div className="scan-secondary-panel">
                <h3>Use an external AI tool</h3>
                <p>Copy a prompt to generate a snapshot from source, or export the current catalog and enrich it externally. Save the complete JSON response and import it as a snapshot.</p>
                <p>Prompts use your saved manual instructions and the active Scan Rules so an external tool identifies APIs consistently. Snapshot exports can include selected environments, token types, and variables. Review all source and catalog data before sharing.</p>
                <div className="external-workflows">
                  <div className="external-workflow">
                    <strong>Start from source</strong>
                    <span>Use with a tool that can inspect your project.</span>
                    <Button data-setting-id="documentation.copy-source-prompt" type="button" onClick={() => onCopyExternalPrompt('source')}>Copy source prompt</Button>
                  </div>
                  <div className="external-workflow">
                    <strong>Enrich this catalog</strong>
                    <span>Export your catalog and provide it with the prompt.</span>
                    <div className="button-row">
                      <Button data-setting-id="documentation.copy-enrichment-prompt" type="button" onClick={() => onCopyExternalPrompt('enrich')}>Copy enrichment prompt</Button>
                      <Button data-setting-id="documentation.export-catalog" type="button" disabled={!hasSnapshot} onClick={onExportExternalCatalog}>Export catalog</Button>
                    </div>
                  </div>
                </div>
                <div className="external-import"><span>Have a generated snapshot?</span><Button data-setting-id="documentation.import-snapshot" type="button" onClick={onImportExternalSnapshot}>Import snapshot</Button></div>
              </div>
              <div className="button-row"><Button data-setting-id="documentation.configure-ai" type="button" onClick={() => onSection('ai')}>Configure AI provider</Button><Button data-setting-id="documentation.save" variant="primary" type="submit" disabled={busy}>Save documentation settings</Button></div>
            </form>
          )}
          {section === 'rule-packs' && rulePacksEnabled && <RulePacks onNotify={onNotify} onUse={(id) => { onResetScanRules(id); onSection('scan-rules'); }} />}
          {section === 'scan-rules' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Scan rules</h2><p>Choose a framework preset or edit annotation and route rules.</p></div></div>
              <Field
                settingId="scan-rules.mode"
                label="Scan mode"
                hint={preferences.scanMode === 'chosen'
                  ? 'Only the rules chosen below are used, for every project.'
                  : 'Each project is scanned with every rule that fits it: REST frameworks and GraphQL in one scan. Rules you add below are used in addition to the built-in rules.'}
              >
                <select value={preferences.scanMode} onChange={(event) => onPreferences({ scanMode: event.target.value === 'chosen' ? 'chosen' : 'automatic' })}>
                  <option value="automatic">Automatic (recommended)</option>
                  <option value="chosen">Only the rules I choose</option>
                </select>
              </Field>
              <Field
                settingId="scan-rules.rescan"
                label="When the same projects are scanned again"
                hint={preferences.rescanMode === 'replace'
                  ? 'The new scan replaces the older scan of the same projects and keeps its name. Favorites, collections and History stay.'
                  : 'Every scan is kept as its own source, so you can compare them. Remove old ones from the Sources list.'}
              >
                <select value={preferences.rescanMode} onChange={(event) => onPreferences({ rescanMode: event.target.value === 'replace' ? 'replace' : 'keep' })}>
                  <option value="keep">Keep both scans (default)</option>
                  <option value="replace">Replace the older scan</option>
                </select>
              </Field>
              <div data-setting-id="scan-rules.in-use" className="scan-in-use" role="status" aria-label="Scan rules in use">
                <h3>Rules in use</h3>
                {inUseRows(scanRulesView).length === 0 && <p>Loading the saved rules...</p>}
                <ul>
                  {inUseRows(scanRulesView).map((row) => (
                    <li key={row.kind} data-rules-kind={row.kind}><strong>{row.label}:</strong> <span data-rules-name>{row.name}</span> <small>{row.status}</small></li>
                  ))}
                </ul>
              </div>
              <div data-setting-id="scan-rules.detect" className="scan-detect">
                <Button disabled={detecting} onClick={async () => {
                  setDetecting(true);
                  try {
                    const picked = await api.pickFolder();
                    if (!picked.ok || !picked.path) return;
                    const result = record(await api.suggestScanRules({ folder: picked.path }));
                    if (result.ok !== true) { onNotify(arrayOf<string>(result.problems).join(' ') || 'The folder could not be inspected.', 'error'); return; }
                    setDetected({ folder: picked.path, projects: arrayOf<FolderSuggestion>(result.projects), notes: arrayOf<string>(result.notes) });
                  } catch (error) {
                    onNotify(`Could not inspect the folder: ${errorMessage(error)}`, 'error');
                  } finally {
                    setDetecting(false);
                  }
                }}><Icon name="search" /> Detect rules from a project folder</Button>
                {detected && (
                  <div className="scan-detect-result" role="status" aria-label="Detected scan rules">
                    {detected.projects.length === 0 && <p>No API projects were found in that folder.</p>}
                    <ul>
                      {detected.projects.map((project: FolderSuggestion) => (
                        <li key={project.path || project.name}>
                          <span>{folderLine(project)}</span>
                          {project.graphql && !project.graphql.matchesCurrent && <Button onClick={() => { onResetScanRules(project.graphql ? project.graphql.presetId : ''); }}>Load {project.graphql.name}</Button>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <div data-setting-id="scan-rules.presets" className="scan-preset-grid" role="radiogroup" aria-label="Source scanning approach">
                {[
                  ['spring', 'Spring', 'Java annotations'],
                  ['nestjs', 'NestJS', 'TypeScript decorators'],
                  ['fastapi', 'FastAPI', 'Python routes'],
                  ['express', 'Express', 'JavaScript / TypeScript'],
                  ['flask', 'Flask', 'Python routes'],
                  ['django', 'Django', 'Python URL patterns'],
                  ['graphql-dgs', 'GraphQL · DGS', 'Spring Boot, Netflix DGS'],
                  ['graphql-spring', 'GraphQL · Spring', 'Spring for GraphQL'],
                  ['graphql-nestjs', 'GraphQL · NestJS', 'TypeScript resolvers'],
                  ['graphql-kotlin', 'GraphQL · Kotlin', 'Best effort'],
                  ['graphql-sdl', 'GraphQL · schema only', 'Any server'],
                ].map(([id, title, detail]) => (
                  <button type="button" key={id} role="radio" aria-checked={scanPreset === id} className={`scan-preset ${scanPreset === id ? 'selected' : ''}`} onClick={() => setScanPreset(id)}>
                    <strong>{title}</strong><span>{detail}</span>
                    {isInUse(scanRulesView, id) && <em className="scan-preset-inuse">In use</em>}
                  </button>
                ))}
              </div>
              <div className="scan-rule-toolbar">
                <Field settingId="scan-rules.framework-preset" label="Framework preset"><select value={scanPreset} onChange={(event) => setScanPreset(event.target.value)}><option value="spring">Spring MVC · Java</option><option value="nestjs">NestJS · TypeScript</option><option value="fastapi">FastAPI · Python</option><option value="express">Express · JavaScript</option><option value="flask">Flask · Python</option><option value="django">Django · Python</option><option value="graphql-dgs">GraphQL · Netflix DGS</option><option value="graphql-spring">GraphQL · Spring for GraphQL</option><option value="graphql-nestjs">GraphQL · NestJS</option><option value="graphql-kotlin">GraphQL · Kotlin (best effort)</option><option value="graphql-sdl">GraphQL · schema files only</option></select></Field>
                <div className="button-row">
                  <Button data-setting-id="scan-rules.load-preset" onClick={() => onResetScanRules(scanPreset)}>Load preset</Button>
                  <Button data-setting-id="scan-rules.add-custom-rule" onClick={() => onScanRulesText(JSON.stringify({
                    name: 'My custom framework',
                    fileExtensions: ['.custom'],
                    skipFilePattern: '',
                    skipPathPattern: '(^|/)(src/test|test|tests|__tests__)/',
                    classMarkers: ['Resource'],
                    basePathAnnotation: 'Resource',
                    mappings: [{ annotation: 'Get', method: 'GET' }, { annotation: 'Post', method: 'POST' }],
                    defaultMethod: 'GET',
                    methodArgument: null,
                    pathArguments: ['path', 'value'],
                    pathParamStyle: 'braces',
                    parameters: [],
                    deprecatedMarkers: ['Deprecated'],
                    visibilityMarkers: [{ annotation: 'Hidden', visibility: 'HIDDEN' }, { annotation: 'InternalApi', visibility: 'HIDDEN' }],
                    versionPattern: '(?:^|/)(v\\d+(?:\\.\\d+)?)(?=/|$)',
                  }, null, 2))}><Icon name="plus" /> Add custom rule</Button>
                </div>
              </div>
              <Field settingId="scan-rules.json" label="Rule set JSON" hint="Built-in Python and JavaScript route scanning remains available alongside custom rules. A set with &quot;kind&quot;: &quot;graphql&quot; is saved separately and never replaces the REST rules.">
                <textarea className="code-editor" rows={18} spellCheck={false} value={scanRulesText} onChange={(event) => onScanRulesText(event.target.value)} />
              </Field>
              {scanRulesProblems.length > 0 && <ul className="rule-problems" role="alert" aria-label="Rule set problems">{scanRulesProblems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
              <div className="button-row"><Button data-setting-id="scan-rules.save" variant="primary" onClick={onSaveScanRules} disabled={busy || !scanRulesText.trim()}>Save scan rules</Button></div>
              <div className="scan-secondary-panel">
                <div className="card-title-row"><div><h3>Documentation</h3><p>Automatic and manual API descriptions.</p></div></div>
                <div className="documentation-status">
                  <span className={`status-dot ${docJob.state === 'running' ? 'running' : ''}`} />
                  <div><strong>{docJob.state === 'running' ? `Writing documentation · ${String(docJob.done || 0)} / ${String(docJob.total || 0)}` : docJob.state === 'failed' ? 'Documentation run failed' : 'Documentation ready'}</strong><small>{String(docJob.reason || 'Use the configured AI provider to describe APIs.')}</small></div>
                  {docJob.state === 'running' ? <Button onClick={onStopDocs}>Stop</Button> : <Button onClick={() => openAnchor('documentation.generate-now')}>Open Documentation settings</Button>}
                </div>
                <DocumentationProgress job={docJob} />
              </div>
              {keptClones.length > 0 && (
                <div className="scan-secondary-panel">
                  <div className="card-title-row"><div data-setting-id="scan-rules.kept-clones"><h3>Kept cloned projects</h3><p>Local copies from completed scans.</p></div></div>
                  {keptClones.map((clone) => <div className="kept-clone-row" key={clone}><code>{clone}</code><div className="button-row"><button type="button" className="text-button" onClick={() => onScanClone(clone)}>Scan</button><button type="button" className="text-button text-danger" onClick={() => onDeleteClone(clone)}>Delete</button></div></div>)}
                </div>
              )}
            </section>
          )}
          {section === 'data' && <DataPanel onNotify={onNotify} />}
          {section === 'about' && <AboutPanel onNotify={onNotify} />}
          {section === 'privacy' && (
            <section className="settings-card privacy-settings">
              <div className="card-title-row"><div><h2>Privacy and data</h2><p>Reqzen is designed to keep you in control of your code and requests.</p></div></div>
              <div className="history-settings-panel">
                <div className="card-title-row"><div><h3>Request history</h3><p>Known credentials are masked, but other private data may remain. Local history is not encrypted.</p></div></div>
                <label data-setting-id="privacy.remember-last-execution" className="check-row history-restore-setting">
                  <input
                    type="checkbox"
                    checked={preferences.requestHistory.restoreLastExecution}
                    onChange={(event) => onPreferences({
                      requestHistory: {
                        ...preferences.requestHistory,
                        restoreLastExecution: event.target.checked,
                      },
                    })}
                  />
                  <span><strong>Remember last execution</strong><small>Restore each API’s last request inputs and displayed response when you return. Sensitive request inputs remain redacted.</small></span>
                </label>
                <label data-setting-id="privacy.restore-session" className="check-row">
                <input type="checkbox" checked={preferences.restoreLastSession} onChange={(event) => onPreferences({ restoreLastSession: event.target.checked })} />
                <span><strong>Restore my open requests when Reqzen starts</strong><small>Brings back your open tabs and any edits you had not sent yet, even after a crash. Secrets are never kept: access tokens and sensitive fields are left out.</small></span>
              </label>
                <div className="form-grid history-settings-grid">
                  <Field settingId="privacy.storage" label="Storage">
                    <select value={preferences.requestHistory.mode} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, mode: event.target.value as 'local' | 'session' },
                    })}>
                      <option value="local">On this computer</option>
                      <option value="session">This session only</option>
                    </select>
                  </Field>
                  <Field settingId="privacy.keep-for" label="Keep for">
                    <select value={preferences.requestHistory.retentionDays} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, retentionDays: Number(event.target.value) },
                    })}>
                      <option value={7}>7 days</option>
                      <option value={30}>30 days</option>
                      <option value={90}>90 days</option>
                      <option value={365}>1 year</option>
                    </select>
                  </Field>
                  <Field settingId="privacy.max-entries" label="Maximum entries">
                    <select value={preferences.requestHistory.maxEntries} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, maxEntries: Number(event.target.value) },
                    })}>
                      <option value={100}>100</option>
                      <option value={500}>500</option>
                      <option value={1000}>1,000</option>
                      <option value={2000}>2,000</option>
                    </select>
                  </Field>
                </div>
                <div className="button-row">
                  <Button data-setting-id="privacy.clear-history" type="button" variant="danger" onClick={() => {
                    setHistoryStatus('');
                    void confirmAction({ title: 'Clear all request history?', what: 'Every saved and session run in the request history', where: 'This computer', consequence: 'All local and session request history is permanently removed. This cannot be undone.', confirmLabel: 'Clear all saved runs', tone: 'destructive' }).then((yes) => {
                      if (!yes) return;
                      void api.clearRequestHistory({}).then((result) => setHistoryStatus(resultError(result) || 'Request history cleared.')).catch((error: unknown) => setHistoryStatus(errorMessage(error)));
                    });
                  }}>Clear request history…</Button>
                </div>
                {historyStatus && <p className="field-hint">{historyStatus}</p>}
              </div>
              <ActivationCounters onChanged={onActivation} onNotify={onNotify} />
              <div className="privacy-point"><span>01</span><div><strong>Local-first by default</strong><p>Scans run on this computer. GitHub scanning only contacts GitHub; request calls only run after you choose Send.</p></div></div>
              <div className="privacy-point"><span>02</span><div><strong>Credentials are protected</strong><p>Request tokens stay in memory for the current session. Known credentials are redacted from AI prompts and request responses.</p></div></div>
              <div className="privacy-point"><span>03</span><div><strong>Requests are checked</strong><p>HTTP and HTTPS destinations are bound to the selected enabled environment. Sensitive HTTP, production, write methods, and incomplete contracts may require extra confirmation.</p></div></div>
              <div className="privacy-note">Environment and variable values are stored locally. Protect your operating-system account and review exports before sharing.</div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
