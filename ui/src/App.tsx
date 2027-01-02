import { asSettingsSection } from './lib/settingsSections.ts';
import { deriveAccent, parseSystemAccent } from './lib/accent.ts';
import { restoreTemplates } from './lib/dynamicTemplates.ts';
import { policyFields } from './state/requestPolicy.ts';
import { signingFor } from './state/requestAuth.ts';
import { buildSearchCandidates, searchOperations, warmSearchCandidates } from './lib/catalogSearch.ts';
import { luminance, parseHex } from './lib/contrast.ts';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ConfirmDialog, ConfirmHost, confirmAction } from './components/ConfirmDialog/index.tsx';
import { insecureRequest, insecureTokenRequest } from './lib/confirmations.ts';
import { Icon } from './components/Icon/index.tsx';
import { emptyUndo, isEditableTarget, record as recordUndo, redoLast, undoLast, type UndoState } from './state/undo.ts';
import { HelpPanel } from './help/HelpPanel.tsx';
import { ProfileChip } from './profiles/ProfileChip.tsx';
import { loadProfiles } from './profiles/switch.ts';
import { PROFILES_CHANGED, showProfileChip, type ProfileState } from './profiles/model.ts';
import { TabBar } from './components/TabBar/index.tsx';
import { closeTab as closeTabState, closeTabs as closeTabsState, draftsEqual, emptyTabs, fromSession, markClean as markTabClean, moveTabBefore, openTab as openTabState, operationTabTitle, setDraft as setTabDraft, tabLimit, tabsToClose, toSession, type CloseMode, type TabDraft, type TabsState } from './state/tabs.ts';
import { arrayOf, errorMessage, record, type Platform } from './bridge';
import { api } from './api/client';
import { describeRecent } from './lib/recent.ts';
import { bindingKey, bindingLabel, bindingMismatch, describeToken } from './lib/tokenState.ts';
import { parseSettingHash, searchSettings, settingHash } from './settings/search.ts';
import type { SettingEntry } from './settings/types.ts';
import { ContextBar } from './components/ContextBar/index.tsx';
import { TokenPopover } from './components/ContextBar/TokenPopover.tsx';
import { Toast } from './components/Toast.tsx';
import type { TokenDraft } from './components/TokenTypeDialog.tsx';
import { OAuthTypeDialog } from './components/OAuthTypeDialog.tsx';
import { OAuthPrompt } from './components/OAuthPrompt.tsx';
import { insecureOAuthAddress, type OAuthDraft } from './lib/oauth.ts';
import { useNotice } from './state/useNotice.ts';
import { resolveVariables, type ResponseMapping } from './requestVariables.mjs';
import { initialEditor, presetText, readView, scanRulesNote, suggestionPrompt, suggestionsFrom, type ScanRulesView } from './screens/Settings/scanRulesModel.ts';
import { inApiSearchScope, matchesApiSearchIntent, rankApiSearch, requestValuesFromDocument, updateRequestValuesFromDocument } from './apiSearch.mjs';
import { methods } from './constants/http.ts';
import { defaultPreferences, defaultSettingsOrder } from './constants/preferences.ts';
import { parseCurlCommand } from './lib/curl.ts';
import { connectedText } from './lib/aiModels.ts';
import type { PaginationDescriptor, SendOptions } from './lib/graphql/pagination.ts';
import { scannedOperationsFor, type SchemaFetchResult } from './lib/graphql/drift.ts';
import { customRequestContentType, customRequestHeaderText, emptyRequestBody, legacyRequestBody, parseCustomRequestHeaders, requestBodyFromHistory, requestBodyFromOperation, requestBodyText, resolveRequestBodyVariables } from './lib/requestBody.ts';
import { requestResultFailed, resultError } from './lib/results.ts';
import { matchesShortcut, shortcut } from './lib/shortcuts.ts';
import { apiFieldsFor, libraryItem, libraryItemKey, libraryItemLabel, parseSnapshot, requestBuilderParameters, matchesRecent, routeUrl, sameLibraryItem } from './lib/snapshot.ts';
import type { ApiFieldDefinition, CustomFieldDefinition, Operation, Snapshot } from './types/api.ts';
import type { RecentApi, RequestBodyDefinition, RequestExecutionDraft, RequestHistoryEntry } from './types/request.ts';
import type { LibraryTab, Preferences, SettingsSection, ShortcutAction, View, RegistryCommand } from './types/ui.ts';
import type { Environment, Library, LibraryItem, Project, TokenType, Variable, WorkspaceSnapshot } from './types/workspace.ts';
import { MethodBadge } from './components/Badge.tsx';
import { Button } from './components/Button.tsx';
import { CustomFieldDialog } from './components/CustomFieldDialog.tsx';
import { Dialog } from './components/Dialog.tsx';
import { Field } from './components/Field.tsx';
import { FullTextPreview } from './components/FullTextPreview.tsx';
import { NavButton } from './components/NavButton.tsx';
import { ShareSnapshotDialog } from './components/ShareSnapshotDialog.tsx';
import { ShortcutRow } from './components/ShortcutRow.tsx';
import { TokenTypeDialog } from './components/TokenTypeDialog.tsx';
import { useDismissDetailsMenus } from './hooks/useDismissDetailsMenus.ts';
import { Catalog } from './screens/Catalog/index.tsx';
import { ProjectRow, Welcome } from './screens/Home/index.tsx';
import { SampleTour } from './screens/Home/SampleTour.tsx';
import { applyTourEvent, clearTour, dismissTour, emptyTour, loadTour, saveTour } from './screens/Home/tour.ts';
import type { TourEvent, TourState, TourStep } from './screens/Home/tour.ts';
import { SAMPLE_NAME, sampleStrings } from './screens/Home/strings.ts';
import { applyChecklistEvent, counterEvent, dismissChecklist, loadChecklist, saveChecklist } from './screens/Home/checklist.ts';
import type { ActivityEvent, ChecklistState } from './screens/Home/checklist.ts';
import type { ChatRow, FlowRow } from './screens/Home/ReturningDashboard.tsx';
import { SnapshotMergeDialog } from './screens/Library/SnapshotMergeDialog.tsx';
import { Collections } from './screens/Library/index.tsx';
import { RequestBodyEditor } from './screens/RequestBuilder/RequestBodyEditor.tsx';
import { RequestDialog } from './screens/RequestBuilder/index.tsx';
import { Settings } from './screens/Settings/index.tsx';
import { ChatDock } from './screens/Chat/ChatDock.tsx';
import { AgentsDialog } from './screens/Agents/index.tsx';
import { ReadinessDialog } from './screens/Readiness/index.tsx';
import { StreamDialog } from './screens/RequestBuilder/stream/StreamDialog.tsx';
import { onSubscriptionRequest, setStreamsAvailable } from './screens/RequestBuilder/stream/handoff.ts';
import type { SubscriptionDraft } from './screens/RequestBuilder/stream/handoff.ts';
import type { StoredStep } from './screens/Chat/types.ts';

function graphqlQueryOf(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const value = body as { mode?: unknown; query?: unknown };
  return value.mode === 'graphql' && typeof value.query === 'string' ? value.query.trim() : '';
}

function App() {
  const desktop = api;
  useDismissDetailsMenus();
  const platform: Platform = desktop.platform;
  // Settings can open in its own window (macOS, flag `settingswindow`): the same page, started on Settings.
  const settingsWindowQuery = useMemo(() => new URLSearchParams(window.location.search), []);
  const isSettingsWindow = settingsWindowQuery.get('window') === 'settings';
  // A second window of the same workspace keeps its own tabs and drafts; only the first window saves them (step S71).
  const isSecondaryWindow = settingsWindowQuery.get('window') === 'secondary';
  const [view, setView] = useState<View>(isSettingsWindow ? 'settings' : 'home');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() => asSettingsSection(settingsWindowQuery.get('section')));
  const [focusSetting, setFocusSetting] = useState<{ id: string; nonce: number } | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [workspaceSnapshots, setWorkspaceSnapshots] = useState<WorkspaceSnapshot[]>([]);
  const [activeSnapshotId, setActiveSnapshotId] = useState('');
  const [snapshotName, setSnapshotName] = useState('');
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [library, setLibrary] = useState<Library>({ favourites: [], collections: [], hiddenApis: [] });
  const [recentApis, setRecentApis] = useState<RecentApi[]>([]);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('collections');
  const [variables, setVariables] = useState<Variable[]>([]);
  const [customRequests, setCustomRequests] = useState<Array<Record<string, unknown>>>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [confirmations, setConfirmations] = useState<Array<Record<string, unknown>>>([]);
  const [selectedOperation, setSelectedOperation] = useState<Operation | null>(null);
  const [activeEnvironmentId, setActiveEnvironmentId] = useState('');
  const [search, setSearch] = useState('');
  const [aiSearchIds, setAiSearchIds] = useState<string[]>([]);
  const [aiSearchBusy, setAiSearchBusy] = useState(false);
  const [aiSearchMessage, setAiSearchMessage] = useState('');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [selectedService, setSelectedService] = useState('');
  const { notice, noticeClosing, setNoticePaused, notify, dismissNotice } = useNotice();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [activeCommand, setActiveCommand] = useState(0);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [help, setHelp] = useState<{ query: string; code: string } | null>(null);
  const [profiles, setProfiles] = useState<ProfileState | null>(null);
  useEffect(() => {
    const load = () => { void loadProfiles().then(setProfiles); };
    load();
    window.addEventListener(PROFILES_CHANGED, load);
    return () => window.removeEventListener(PROFILES_CHANGED, load);
  }, []);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [agentsEnabled, setAgentsEnabled] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [readinessEnabled, setReadinessEnabled] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [streamsEnabled, setStreamsEnabled] = useState(false);
  const [streamsOpen, setStreamsOpen] = useState(false);
  const [subscriptionDraft, setSubscriptionDraft] = useState<SubscriptionDraft | null>(null);
  const [agentsPending, setAgentsPending] = useState(0);
  const [chatDraft, setChatDraft] = useState('');
  const pendingCurl = useRef('');
  const mainRef = useRef<HTMLElement>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findMatch, setFindMatch] = useState({ active: 0, total: 0 });
  const findTimerRef = useRef<number | null>(null);
  const [localProjects, setLocalProjects] = useState<Project[] | null>(null);
  const [githubProjectState, setGithubProjectState] = useState<{
    repo: string;
    path: string;
    token: string;
    branch: string;
    mode: 'clone' | 'api';
    keepClone: boolean;
    generateDocs: boolean;
    projects: Project[];
  } | null>(null);
  const [environmentEditor, setEnvironmentEditor] = useState<Environment | null>(null);
  const [variableEditor, setVariableEditor] = useState<Variable | null>(null);
  const [confirmationPrompt, setConfirmationPrompt] = useState<{
    operation: Operation;
    url: string;
    headers: Record<string, string>;
    body: RequestBodyDefinition;
    environmentId: string;
    environmentName: string;
    insecure: boolean;
    token: string;
    useAccessToken: boolean;
    acceptIncomplete: boolean;
    required: boolean;
    executionDraft: RequestExecutionDraft;
  } | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [tokensByEnvironment, setTokensByEnvironment] = useState<Record<string, string>>({});
  const [globalTokenTypeId, setGlobalTokenTypeId] = useState('');
  const [globalTokenBusy, setGlobalTokenBusy] = useState(false);
  const [globalTokenStatus, setGlobalTokenStatus] = useState('');
  const [requestEnvironmentId, setRequestEnvironmentId] = useState('');
  const [requestToken, setRequestToken] = useState('');
  const [requestUseAccessToken, setRequestUseAccessToken] = useState(defaultPreferences.useAccessTokenByDefault);
  const [response, setResponse] = useState<Record<string, unknown> | null>(null);
  const responsesByRequest = useRef(new Map<string, Record<string, unknown>>());
  const currentRequestKey = useRef('');
  currentRequestKey.current = selectedOperation ? JSON.stringify([activeSnapshotId, selectedOperation.operationId]) : '';
  const [requestDocument, setRequestDocument] = useState('');
  const [requestValues, setRequestValues] = useState<Record<string, string>>({});
  const [requestPlanningBusy, setRequestPlanningBusy] = useState(false);
  const [requestHeaders, setRequestHeaders] = useState('');
  const [requestBody, setRequestBody] = useState<RequestBodyDefinition>(emptyRequestBody());
  const [acceptIncomplete, setAcceptIncomplete] = useState(false);
  // Open requests as tabs (step S70). `tabsRef` is the latest value for callbacks; `cleanDrafts` is each tab's "nothing unsent" reference.
  const [tabs, setTabs] = useState<TabsState>(emptyTabs);
  const tabsRef = useRef<TabsState>(emptyTabs);
  tabsRef.current = tabs;
  const cleanDrafts = useRef(new Map<string, TabDraft>());
  const rebaseline = useRef(false);
  const graphqlBaselinePending = useRef(false);
  const [sessionReady, setSessionReady] = useState(false);
  const undoState = useRef<UndoState>(emptyUndo);
  const saveTimer = useRef<number | null>(null);
  const [restoredNotice, setRestoredNotice] = useState<{ tabs: number; unsent: number } | null>(null);
  const [collectionEditor, setCollectionEditor] = useState<string | null>(null);
  const [customRequestEditor, setCustomRequestEditor] = useState(false);
  const [customRequestId, setCustomRequestId] = useState('');
  const [customRequestMode, setCustomRequestMode] = useState<'form' | 'curl'>('form');
  const [curlCommand, setCurlCommand] = useState('');
  const [customRequestDraft, setCustomRequestDraft] = useState({
    name: '',
    method: 'GET',
    url: '',
    auth: 'none',
    body: emptyRequestBody(),
  });
  const [customRequestHeaders, setCustomRequestHeaders] = useState('');
  const [customRequestEnvironmentId, setCustomRequestEnvironmentId] = useState('');
  const [customRequestToken, setCustomRequestToken] = useState('');
  const [customRequestTokenTypeId, setCustomRequestTokenTypeId] = useState('');
  const [customRequestTokenBusy, setCustomRequestTokenBusy] = useState(false);
  const [customRequestTokenStatus, setCustomRequestTokenStatus] = useState('');
  const [customRequestTestBusy, setCustomRequestTestBusy] = useState(false);
  const [customRequestTestResult, setCustomRequestTestResult] = useState<Record<string, unknown> | null>(null);
  const [customRequestConfirmation, setCustomRequestConfirmation] = useState('');
  const [customRequestConfirmationRequired, setCustomRequestConfirmationRequired] = useState(false);
  const [localProjectSelection, setLocalProjectSelection] = useState<string[]>([]);
  // Parts of a project ("rest", "graphql") the person unticked in the project preview, by project key.
  const [localStackSkips, setLocalStackSkips] = useState<Record<string, string[]>>({});
  const [docsSettings, setDocsSettings] = useState<Record<string, unknown>>({});
  const [tokenTypes, setTokenTypes] = useState<TokenType[]>([]);
  const [tokenEditor, setTokenEditor] = useState<TokenType | null>(null);
  const [shareSnapshotOpen, setShareSnapshotOpen] = useState(false);
  const [snapshotMergeOpen, setSnapshotMergeOpen] = useState(false);
  const [customFieldEditorOpen, setCustomFieldEditorOpen] = useState(false);
  const [scanRulesText, setScanRulesText] = useState('');
  const [scanRulesProblems, setScanRulesProblems] = useState<string[]>([]);
  // The chosen preset lives here, not in the Settings screen, so it survives leaving and re-opening Settings.
  const [scanRulesView, setScanRulesView] = useState<ScanRulesView | null>(null);
  const [scanPreset, setScanPreset] = useState('spring');
  const scanRulesDirty = useRef(false);
  const [aiStatus, setAiStatus] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [docJob, setDocJob] = useState<Record<string, unknown>>({ state: 'idle' });
  const [docProgressVisible, setDocProgressVisible] = useState(false);
  const [keptClones, setKeptClones] = useState<string[]>([]);
  const [scanRefresh, setScanRefresh] = useState(false);
  const [documentationMode, setDocumentationMode] = useState<'automatic' | 'manual'>('automatic');
  const [closeRequest, setCloseRequest] = useState(false);
  const [snapshotRemoveId, setSnapshotRemoveId] = useState<string | null>(null);
  // The source being renamed (a scan or an opened file) and the name typed so far.
  const [sourceRename, setSourceRename] = useState<{ id: string; name: string; problem: string } | null>(null);
  const [accessTokenOpen, setAccessTokenOpen] = useState(false);
  const [tokenExpiryByEnvironment, setTokenExpiryByEnvironment] = useState<Record<string, number>>({});
  const [bindingOverrides, setBindingOverrides] = useState<string[]>([]);
  const [bindingPrompt, setBindingPrompt] = useState<{ typeName: string; environmentName: string; proceed: () => void } | null>(null);
  const [clearClipboard, setClearClipboard] = useState(false);
  const [tokenClock, setTokenClock] = useState(() => Date.now());
  const announcedProduction = useRef(new Set<string>());
  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
  const [workspaceSide, setWorkspaceSide] = useState<'left' | 'right'>('left');
  const [workspaceWidth, setWorkspaceWidth] = useState(232);
  const searchRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const commandRef = useRef<HTMLInputElement>(null);
  const requestSendRef = useRef<(() => void) | null>(null);
  const runCommandRef = useRef<(id: string) => void>(() => undefined);
  const [commandList, setCommandList] = useState<RegistryCommand[]>([]);
  // Problems the GraphQL builder lists; sending (button or shortcut) waits until they are fixed.
  const graphqlBlockersRef = useRef<string[]>([]);
  const pagingRef = useRef<PaginationDescriptor | null>(null);
  const introspectRef = useRef(false);
  const dataRunRef = useRef<{ dataId: string; stopOnFailure: boolean } | null>(null);
  const [schemaResults, setSchemaResults] = useState<Record<string, SchemaFetchResult>>({});
  const activeRunIdRef = useRef('');
  const handleGraphqlBlockers = useCallback((problems: string[]) => { graphqlBlockersRef.current = problems; }, []);
  const findSelectionRef = useRef({ start: 0, end: 0 });
  const requestPlanningSequence = useRef(0);
  const requestRestoreSequence = useRef(0);
  /** The restore sequence in which the person last chose an environment themselves; a late restore from History must not undo that choice. */
  const requestEnvironmentPicked = useRef(-1);
  const overflowRef = useRef<HTMLDivElement>(null);
  const aiSearchSequence = useRef(0);
  const latestSearch = useRef(search);
  const latestSnapshot = useRef(snapshot);
  latestSearch.current = search;
  latestSnapshot.current = snapshot;

  useEffect(() => {
    if (!docProgressVisible || docJob.state === 'running') return;
    const timer = window.setTimeout(() => setDocProgressVisible(false), docJob.state === 'failed' ? 12000 : 6000);
    return () => window.clearTimeout(timer);
  }, [docProgressVisible, docJob.state]);

  useEffect(() => {
    if (!globalTokenStatus || globalTokenBusy) return;
    const timer = window.setTimeout(() => setGlobalTokenStatus(''), 12000);
    return () => window.clearTimeout(timer);
  }, [globalTokenStatus, globalTokenBusy]);

  const applySnapshot = useCallback((text: string, name: string, id = '', navigate = true) => {
    const parsed = parseSnapshot(text);
    setSnapshot(parsed);
    setSnapshotName(name);
    setActiveSnapshotId(id);
    setSelectedService(parsed.services[0]?.serviceId || '');
    setSelectedOperation(null);
    setAiSearchIds([]);
    if (navigate) setView('catalog');
  }, []);

  const refreshWorkspaceSnapshots = useCallback(async () => {
    const data = record(await desktop.listSnapshots());
    const list = arrayOf<WorkspaceSnapshot>(data.snapshots);
    const activeId = String(data.activeId || '');
    setWorkspaceSnapshots(list);
    setActiveSnapshotId(activeId);
    const active = list.find((item) => item.id === activeId);
    if (active && typeof active.name === 'string' && active.name) setSnapshotName(active.name);
  }, [desktop]);

  // Agent access (step S43) is behind the `mcp` flag. While it is on, a waiting action shows as a count on the Agents button.
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const status = await desktop.mcpStatus() as { enabled?: boolean; pending?: number };
        if (!alive) return;
        setAgentsEnabled(status.enabled === true);
        setAgentsPending(status.enabled === true ? status.pending || 0 : 0);
        if (status.enabled === true) timer = window.setTimeout(() => { void poll(); }, 3000);
      } catch { if (alive) setAgentsEnabled(false); }
    };
    void poll();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [desktop]);

  // Agent readiness (step S46) is behind the `readiness` flag; it is asked once, there is nothing to poll.
  useEffect(() => {
    let alive = true;
    void desktop.readinessStatus().then((status) => { if (alive) setReadinessEnabled((status as { enabled?: boolean }).enabled === true); }).catch(() => { if (alive) setReadinessEnabled(false); });
    return () => { alive = false; };
  }, [desktop]);

  // The GraphQL builder hands a subscription to the Streams dialog (step S64). The dialog opens filled in and waits for Connect.
  useEffect(() => onSubscriptionRequest((draft) => { setSubscriptionDraft(draft); setStreamsOpen(true); }), []);

  // Streams (step S62) are behind the `protocols` flag; asked once.
  useEffect(() => {
    let alive = true;
    void desktop.streamStatus().then((status) => { if (alive) { const on = (status as { enabled?: boolean }).enabled === true; setStreamsEnabled(on); setStreamsAvailable(on); } }).catch(() => { if (alive) { setStreamsEnabled(false); setStreamsAvailable(false); } });
    return () => { alive = false; };
  }, [desktop]);

  // Sample workspace (step S41). The tour counts only while the sample is the open snapshot, and only real events complete its steps.
  const [sampleState, setSampleState] = useState({ present: false, running: false });
  const [tour, setTour] = useState<TourState>(loadTour);
  const sampleActive = snapshotName === SAMPLE_NAME;
  const sampleActiveRef = useRef(false);
  sampleActiveRef.current = sampleActive;
  const fireTour = useCallback((event: TourEvent) => {
    if (sampleActiveRef.current) setTour((current) => applyTourEvent(current, event));
  }, []);
  useEffect(() => { saveTour(tour); }, [tour]);

  // One path for every real event: the sample tour (only while the sample is open), the getting-started checklist, and the opt-in counters.
  const [checklist, setChecklist] = useState<ChecklistState>(loadChecklist);
  useEffect(() => { saveChecklist(checklist); }, [checklist]);
  const [activation, setActivation] = useState<Record<string, unknown>>({ enabled: false });
  const activationOnRef = useRef(false);
  activationOnRef.current = activation.enabled === true;
  useEffect(() => {
    let alive = true;
    void (async () => { try { const result = record(await desktop.getActivation()); if (alive && result.ok !== false) setActivation(result); } catch { /* counters stay off */ } })();
    return () => { alive = false; };
  }, [desktop]);
  const emit = useCallback((event: ActivityEvent) => {
    if (event.type !== 'scan') fireTour(event);
    setChecklist((current) => applyChecklistEvent(current, event));
    const name = counterEvent(event);
    if (name && activationOnRef.current) void desktop.recordActivation({ event: name }).catch(() => undefined);
  }, [desktop, fireTour]);
  const markPath = useCallback((path: 'sample' | 'scan' | 'open' | 'github' | 'ask' | 'drop') => {
    if (activationOnRef.current) void desktop.recordActivation({ event: 'path', path }).catch(() => undefined);
  }, [desktop]);
  const [homeChats, setHomeChats] = useState<ChatRow[]>([]);
  const [homeFlows, setHomeFlows] = useState<FlowRow[]>([]);
  useEffect(() => {
    if (view !== 'home') return undefined;
    let alive = true;
    void (async () => {
      try {
        const result = record(await desktop.sampleStatus());
        if (alive && result.ok !== false) setSampleState({ present: result.present === true, running: result.running === true });
      } catch { /* the sample is optional; Home still works without it */ }
    })();
    return () => { alive = false; };
  }, [desktop, view]);
  useEffect(() => {
    if (view !== 'home' || !snapshot || !chatEnabled) return undefined;
    let alive = true;
    void (async () => {
      try {
        const [chats, flows] = await Promise.all([desktop.listChats(), desktop.listChatFlows()]);
        if (!alive) return;
        setHomeChats(arrayOf<ChatRow>(record(chats).sessions));
        setHomeFlows(arrayOf<FlowRow>(record(flows).flows));
      } catch { /* the dashboard still shows its other parts */ }
    })();
    return () => { alive = false; };
  }, [chatEnabled, desktop, snapshot, view]);

  const refreshRecentApis = useCallback(async () => {
    const result = record(await desktop.listRecentApis({ limit: 100 }));
    setRecentApis(arrayOf<RecentApi>(result.entries));
  }, [desktop]);

  const refreshSettingsData = useCallback(async () => {
    const [envResult, variableResult, confirmationResult, libraryResult, requestResult, tokenResult, scanResult] = await Promise.all([
      desktop.listEnvironments(),
      desktop.listVariables(),
      desktop.listConfirmations(),
      desktop.getLibrary(),
      desktop.listCustomRequests(),
      desktop.listTokenTypes(),
      desktop.getScanRules(),
    ]);
    const envData = record(envResult);
    const yours = arrayOf<Environment>(envData.yours).map((environment) => ({
      ...environment,
      environmentId: environment.environmentId || environment.id,
      yours: true,
    }));
    const overrides = record(envData.overrides);
    const hidden = new Set(arrayOf<string>(envData.hidden));
    const builtIns = (snapshot?.environments || [])
      .filter((environment) => environment.environmentId && !hidden.has(environment.environmentId))
      .map((environment) => {
        const override = record(overrides[environment.environmentId || '']);
        return {
          ...environment,
          ...(typeof override.baseUrl === 'string' ? { baseUrl: override.baseUrl, overridden: true } : {}),
          yours: false,
        };
      });
    const order = arrayOf<string>(envData.order);
    const positions = new Map(order.map((id, index) => [id, index]));
    const nextEnvironments = [...builtIns, ...yours].sort((left, right) =>
      (positions.get(left.id || left.environmentId || '') ?? Number.MAX_SAFE_INTEGER)
      - (positions.get(right.id || right.environmentId || '') ?? Number.MAX_SAFE_INTEGER));
    setEnvironments(nextEnvironments);
    if (!activeEnvironmentId || !nextEnvironments.some((environment) =>
      (environment.id || environment.environmentId) === activeEnvironmentId)) {
      setActiveEnvironmentId(nextEnvironments.find((environment) => environment.enabled !== false)?.id
        || nextEnvironments.find((environment) => environment.enabled !== false)?.environmentId
        || '');
    }
    setVariables(arrayOf<Variable>(record(variableResult).variables));
    setConfirmations(arrayOf<Record<string, unknown>>(record(confirmationResult).environments));
    const libraryData = record(record(libraryResult).library);
    setLibrary({
      favourites: arrayOf<LibraryItem>(libraryData.favourites),
      collections: arrayOf<Library['collections'][number]>(libraryData.collections),
      hiddenApis: arrayOf<LibraryItem>(libraryData.hiddenApis),
    });
    setCustomRequests(arrayOf<Record<string, unknown>>(record(requestResult).requests));
    setTokenTypes(arrayOf<TokenType>(record(tokenResult).types));
    const view = readView(scanResult);
    if (view) {
      setScanRulesView(view);
      // What was saved is shown again every time, unless the user is in the middle of editing it.
      if (!scanRulesDirty.current) {
        const editor = initialEditor(view);
        setScanRulesText(editor.text);
        setScanPreset(editor.presetId);
      }
    }
  }, [activeEnvironmentId, desktop, snapshot]);

  // The window material (vibrancy, Mica or none) decides whether the top bar and sidebar are see-through.
  useEffect(() => {
    const apply = (material: { kind?: string } | undefined) => {
      const kind = material?.kind === 'vibrancy' || material?.kind === 'mica' ? material.kind : 'none';
      document.documentElement.dataset.material = kind;
    };
    document.documentElement.dataset.material = 'none';
    desktop.getMaterial().then(apply).catch(() => apply(undefined));
    return desktop.onMaterialChanged(apply);
  }, [desktop]);

  // "Follow system" accent: the operating system's colour, moved just far enough to be readable in this theme.
  const [systemAccent, setSystemAccent] = useState<string | null>(null);
  useEffect(() => {
    if (preferences.palette !== 'system') return undefined;
    desktop.getSystemAccent().then((value) => setSystemAccent(value?.color ?? null)).catch(() => setSystemAccent(null));
    return desktop.onSystemAccentChanged((value) => setSystemAccent(value?.color ?? null));
  }, [desktop, preferences.palette]);
  useEffect(() => {
    const root = document.documentElement;
    const names = ['--accent', '--accent-hover', '--accent-soft', '--accent-ring', '--on-accent'];
    const clear = () => names.forEach((name) => root.style.removeProperty(name));
    const apply = () => {
      const system = preferences.palette === 'system' ? parseSystemAccent(systemAccent) : null;
      if (!system) { clear(); return; }
      const surface = parseHex(getComputedStyle(root).getPropertyValue('--surface').trim());
      if (!surface) { clear(); return; }
      const dark = luminance(surface) < 0.5;
      const derived = deriveAccent(system, surface, dark);
      root.style.setProperty('--accent', derived.accent);
      root.style.setProperty('--accent-hover', derived.hover);
      root.style.setProperty('--accent-soft', derived.soft);
      root.style.setProperty('--accent-ring', derived.ring);
      root.style.setProperty('--on-accent', derived.onAccent);
    };
    // The theme attribute is set by the effect below; wait one frame so --surface already has this theme's value.
    const frame = window.requestAnimationFrame(apply);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => { window.cancelAnimationFrame(frame); media.removeEventListener('change', apply); clear(); };
  }, [preferences.palette, preferences.mode, systemAccent]);

  useEffect(() => {
    document.documentElement.dataset.platform = platform;
    if (isSettingsWindow) document.documentElement.dataset.window = "settings";
    document.documentElement.dataset.palette = preferences.palette;
    document.documentElement.dataset.density = preferences.density;
    document.documentElement.dataset.theme = preferences.mode;
  }, [platform, preferences]);

  useEffect(() => {
    refreshRecentApis().catch(() => setRecentApis([]));
  }, [refreshRecentApis, response]);

  useEffect(() => {
    let active = true;
    Promise.all([desktop.getPreferences(), desktop.lastSnapshot(), desktop.getDocs(), desktop.modelStatus()])
      .then(async ([preferenceResult, lastSnapshot, docsResult, modelResult]) => {
        const workspaceResult = await desktop.listSnapshots();
        if (!active) return;
        const saved = record(record(preferenceResult).preferences);
        const mode = ['system', 'light', 'dark'].includes(String(saved.mode))
          ? saved.mode as Preferences['mode']
          : defaultPreferences.mode;
        const palette = ['blue', 'teal', 'violet', 'amber', 'graphite', 'system'].includes(String(saved.palette))
          ? saved.palette as Preferences['palette']
          : defaultPreferences.palette;
        const density = saved.density === 'compact' ? 'compact' : defaultPreferences.density;
        const columnWidths = Array.isArray(saved.columnWidths)
          && saved.columnWidths.length === 5
          && saved.columnWidths.every((width) => typeof width === 'number' && Number.isInteger(width) && width >= 60 && width <= 1200)
          ? saved.columnWidths as number[]
          : null;
        const textScale = typeof saved.textScale === 'number' && Number.isInteger(saved.textScale) && saved.textScale >= 80 && saved.textScale <= 150 && saved.textScale % 10 === 0 ? saved.textScale : 100;
        const savedShortcuts = record(saved.shortcuts);
        const savedSearch = record(saved.apiSearch);
        const savedHistory = record(saved.requestHistory);
        const savedSidebar = record(saved.sidebar);
        const shortcuts = Object.fromEntries(Object.entries(defaultPreferences.shortcuts).map(([action, fallback]) =>
          [action, typeof savedShortcuts[action] === 'string' ? String(savedShortcuts[action]) : fallback])) as Record<ShortcutAction, string>;
        const savedSettingsOrder = arrayOf<string>(saved.settingsOrder);
        const settingsOrder = savedSettingsOrder.length === defaultSettingsOrder.length
          && new Set(savedSettingsOrder).size === defaultSettingsOrder.length
          && savedSettingsOrder.every((id) => defaultSettingsOrder.includes(id as SettingsSection))
          ? savedSettingsOrder as SettingsSection[]
          : [...defaultSettingsOrder];
        setPreferences({
          mode,
          palette,
          density,
          wrapText: saved.wrapText === true,
          columnWidths,
          textScale,
          shortcuts,
          acceptAllIncompleteContracts: saved.acceptAllIncompleteContracts === true,
          acceptedIncompleteServices: arrayOf<string>(saved.acceptedIncompleteServices),
          showHeaderParameters: saved.showHeaderParameters === true,
          // These were not restored before, so a restart showed the defaults and the next change to any setting wrote them back.
          maxOpenTabs: Number.isInteger(saved.maxOpenTabs) && Number(saved.maxOpenTabs) >= 2 && Number(saved.maxOpenTabs) <= 50 ? Number(saved.maxOpenTabs) : defaultPreferences.maxOpenTabs,
          scanMode: saved.scanMode === 'chosen' ? 'chosen' : 'automatic',
          rescanMode: saved.rescanMode === 'replace' ? 'replace' : 'keep',
          useAccessTokenByDefault: typeof saved.useAccessTokenByDefault === 'boolean'
            ? saved.useAccessTokenByDefault
            : defaultPreferences.useAccessTokenByDefault,
          notifyWhenDone: saved.notifyWhenDone !== false,
          restoreLastSession: saved.restoreLastSession !== false,
          apiSearch: {
            instructions: typeof savedSearch.instructions === 'string'
              ? savedSearch.instructions
              : defaultPreferences.apiSearch.instructions,
          },
          requestHistory: {
            mode: savedHistory.mode === 'session' ? 'session' : 'local',
            retentionDays: typeof savedHistory.retentionDays === 'number' && savedHistory.retentionDays >= 1
              ? savedHistory.retentionDays
              : defaultPreferences.requestHistory.retentionDays,
            maxEntries: typeof savedHistory.maxEntries === 'number' && savedHistory.maxEntries >= 10
              ? savedHistory.maxEntries
              : defaultPreferences.requestHistory.maxEntries,
            restoreLastExecution: typeof savedHistory.restoreLastExecution === 'boolean'
              ? savedHistory.restoreLastExecution
              : defaultPreferences.requestHistory.restoreLastExecution,
          },
          sidebar: {
            favouritesCollapsed: savedSidebar.favouritesCollapsed === true,
            recentCollapsed: savedSidebar.recentCollapsed === true,
          },
          graphqlGuards: (() => {
            const savedGuards = record(saved.graphqlGuards);
            const pick = (key: 'depth' | 'fields' | 'aliases') => {
              const value = savedGuards[key];
              return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : defaultPreferences.graphqlGuards[key];
            };
            return { depth: pick('depth'), fields: pick('fields'), aliases: pick('aliases') };
          })(),
          settingsOrder,
        });
        void desktop.setTextScale(textScale).then((result) => {
          const problem = resultError(result);
          if (problem) throw new Error(problem);
        }).catch((error: unknown) => notify(`Could not apply text size: ${errorMessage(error)}`, 'error'));
        const workspace = record(workspaceResult);
        setWorkspaceSnapshots(arrayOf<WorkspaceSnapshot>(workspace.snapshots));
        const restoredId = lastSnapshot && 'id' in lastSnapshot ? lastSnapshot.id : '';
        setActiveSnapshotId(String(workspace.activeId || restoredId || ''));
        const model = record(modelResult);
        setAiAvailable(model.available === true);
        if (model.available === true) setAiStatus(connectedText(String(model.model || ''), record(record(docsResult).aiHealth)));
        void desktop.setWindowAppearance(mode).catch((error: unknown) =>
          notify(`Could not update the window appearance: ${errorMessage(error)}`, 'error'));
        setDocsSettings(record(docsResult));
        const restoreProblem = lastSnapshot && 'problem' in lastSnapshot ? lastSnapshot.problem : '';
        if (restoreProblem) {
          setView('home');
          notify(restoreProblem, 'error');
        } else if (lastSnapshot && 'text' in lastSnapshot) {
          try {
            applySnapshot(lastSnapshot.text, lastSnapshot.name, lastSnapshot.id);
          } catch (error) {
            setSnapshot(null);
            setView('home');
            notify(`The saved snapshot could not be restored: ${errorMessage(error)}`, 'error');
          }
        }
      })
      .catch((error: unknown) => notify(`Could not load saved app data: ${errorMessage(error)}`, 'error'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [applySnapshot, desktop, notify]);

  useEffect(() => {
    refreshSettingsData().catch((error: unknown) => notify(`Could not load workspace settings: ${errorMessage(error)}`, 'error'));
  }, [refreshSettingsData, snapshot]);

  // Another window may have changed environments, variables or confirmations: read them again when this window comes forward,
  // so a request is never sent against a stale environment. The Settings window also follows section changes from the main window.
  useEffect(() => {
    const offWorkspace = desktop.onWorkspaceChanged(() => {
      refreshSettingsData().catch(() => undefined);
    });
    const offSection = desktop.onSettingsSection((section) => setSettingsSection(asSettingsSection(section)));
    return () => { offWorkspace(); offSection(); };
  }, [desktop, refreshSettingsData]);

  useEffect(() => {
    if (!overflowOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(event.target as Node)) setOverflowOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverflowOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', onEscape);
    };
  }, [overflowOpen]);

  useEffect(() => desktop.onFindResult((value) => {
    const result = record(value);
    setFindMatch({ active: Number(result.active || 0), total: Number(result.total || 0) });
    window.setTimeout(() => {
      const input = findInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const { start, end } = findSelectionRef.current;
      input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length));
    }, 0);
  }), [desktop]);

  useEffect(() => {
    let active = true;
    const refreshDocState = async () => {
      try {
        const [job, clones] = await Promise.all([desktop.getDocJob(), desktop.listKeptClones()]);
        if (!active) return;
        const nextJob = record(job);
        setDocJob(nextJob);
        if (nextJob.state === 'running' && docJob.state !== 'running') setDocProgressVisible(true);
        if (nextJob.state !== 'running') {
          const docs = record(await desktop.getDocs());
          if (active) setDocsSettings(docs);
        }
        setKeptClones(arrayOf<string>(record(clones).paths));
      } catch (error) {
        if (active) notify(`Could not refresh documentation status: ${errorMessage(error)}`, 'error');
      }
    };
    void refreshDocState();
    const timer = window.setInterval(() => {
      if (docJob.state === 'running') void refreshDocState();
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [desktop, docJob.state, notify]);

  useEffect(() => {
    const unsubscribeSettings = desktop.onSettingsOpen(() => {
      setView('settings');
      setSettingsSection('appearance');
    });
    const unsubscribeFind = desktop.onFindOpen(() => {
      setFindOpen(true);
      window.setTimeout(() => document.getElementById('find-input')?.focus(), 0);
    });
    const unsubscribeClose = desktop.onCloseRequest(() => {
      if (commandOpen) setCommandOpen(false);
      else if (confirmationPrompt) setConfirmationPrompt(null);
      else if (selectedOperation || environmentEditor || variableEditor || localProjects || githubProjectState) {
        setSelectedOperation(null);
        setEnvironmentEditor(null);
        setVariableEditor(null);
        setLocalProjects(null);
        setGithubProjectState(null);
      } else setCloseRequest(true);
    });
    return () => {
      unsubscribeSettings();
      unsubscribeFind();
      unsubscribeClose();
    };
  }, [commandOpen, confirmationPrompt, desktop, environmentEditor, githubProjectState, localProjects, selectedOperation, variableEditor]);

  // Commands (step S50): labels and shortcut text come from the registry in the main process, and the few facts
  // that enable or disable menu items are reported back so the application menu matches the screen.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try { const result = await desktop.listCommands() as { commands?: RegistryCommand[] }; if (alive && Array.isArray(result.commands)) setCommandList(result.commands); } catch { /* the registry is optional for the page */ }
    })();
    return () => { alive = false; };
  }, [desktop, preferences.shortcuts]);

  const requestIsOpen = Boolean(selectedOperation);
  const snapshotIsLoaded = Boolean(snapshot);
  useEffect(() => {
    try { void Promise.resolve(desktop.setCommandState({ requestOpen: requestIsOpen, snapshotLoaded: snapshotIsLoaded, chatEnabled })).catch(() => undefined); } catch { /* older bridge */ }
  }, [chatEnabled, desktop, requestIsOpen, snapshotIsLoaded]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try { const status = await desktop.chatStatus() as { enabled?: boolean }; if (alive) setChatEnabled(status.enabled === true); } catch { if (alive) setChatEnabled(false); }
    })();
    return () => { alive = false; };
  }, [desktop]);

  useEffect(() => {
    // One place that runs a command, whether it came from a key press or from the application menu (step S50).
    const runCommand = (id: string) => {
      switch (id) {
        case 'palette.toggle': setCommandOpen((open) => !open); break;
        case 'app.settings': openSettings('appearance'); break;
        case 'find.open':
          setFindOpen(true);
          window.setTimeout(() => document.getElementById('find-input')?.focus(), 0);
          break;
        case 'request.new': setCustomRequestEditor(true); break;
        case 'snapshot.open':
          void desktop.openSnapshot().then((opened) => {
            if (opened) {
              applySnapshot(opened.text, opened.name, opened.id);
              const skipped = opened.skipped || [];
              notify(skipped.length ? `Opened ${opened.name}. Skipped imports: ${skipped.join(' ')}` : `Opened ${opened.name}.`, skipped.length ? 'info' : 'success');
              void refreshWorkspaceSnapshots();
            }
          }).catch((error: unknown) => notify(`The snapshot could not be opened: ${errorMessage(error)}`, 'error'));
          break;
        case 'request.send': if (selectedOperation) requestSendRef.current?.(); break;
        case 'chat.toggle': if (chatEnabled) setChatOpen((open) => !open); break;
        case 'nav.home': setView('home'); break;
        case 'snapshot.remove': if (activeSnapshotId) setSnapshotRemoveId(activeSnapshotId); break;
        case 'help.open': setHelp({ query: '', code: '' }); break;
        case 'help.shortcuts': setShortcutsOpen(true); break;
        default: break;
      }
    };
    runCommandRef.current = runCommand;
    const unsubscribeCommand = desktop.onCommand(runCommand);
    const listener = (event: KeyboardEvent) => {
      if (matchesShortcut(event, preferences.shortcuts.command)) {
        event.preventDefault();
        runCommand('palette.toggle');
      } else if (matchesShortcut(event, preferences.shortcuts.settings)) {
        event.preventDefault();
        runCommand('app.settings');
      } else if (matchesShortcut(event, preferences.shortcuts.find)) {
        event.preventDefault();
        runCommand('find.open');
      } else if (matchesShortcut(event, preferences.shortcuts.newRequest)) {
        event.preventDefault();
        runCommand('request.new');
      } else if (matchesShortcut(event, preferences.shortcuts.snapshot)) {
        event.preventDefault();
        runCommand('snapshot.open');
      } else if (matchesShortcut(event, preferences.shortcuts.send) && selectedOperation) {
        event.preventDefault();
        runCommand('request.send');
      } else if ((event.key === 'F1' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) || (event.key === '/' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey)) {
        // Help (S73): F1, or Command or Control and "/". The menu item only shows the key; the page handles it, as for the other page commands.
        event.preventDefault();
        runCommand('help.open');
      } else if (event.key === 'Escape') {
        if (commandOpen) setCommandOpen(false);
        else if (findOpen) {
          setFindOpen(false);
          void desktop.stopFind();
        } else if (confirmationPrompt) setConfirmationPrompt(null);
        else if (selectedOperation) setSelectedOperation(null);
        else if (overflowOpen) setOverflowOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        runCommand('nav.home');
      } else if (chatEnabled && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        runCommand('chat.toggle');
      }
    };
    window.addEventListener('keydown', listener);
    return () => { unsubscribeCommand(); window.removeEventListener('keydown', listener); };
  }, [applySnapshot, chatEnabled, commandOpen, confirmationPrompt, desktop, findOpen, notify, overflowOpen, preferences.shortcuts, refreshWorkspaceSnapshots, selectedOperation, shortcutsOpen, snapshot]);

  useEffect(() => {
    if (commandOpen) {
      setCommandQuery('');
      setActiveCommand(0);
      window.setTimeout(() => commandRef.current?.focus(), 0);
    }
  }, [commandOpen]);

  useEffect(() => () => {
    if (findTimerRef.current !== null) window.clearTimeout(findTimerRef.current);
  }, []);

  useEffect(() => {
    if (customRequestEditor && !customRequestId) {
      setCustomRequestMode('form');
      setCurlCommand('');
      setCustomRequestDraft({ name: '', method: 'GET', url: '', auth: 'none', body: emptyRequestBody() });
      setCustomRequestHeaders('');
      setCustomRequestEnvironmentId(activeEnvironmentId);
      setCustomRequestToken(tokensByEnvironment[activeEnvironmentId] || '');
      setCustomRequestTokenTypeId('');
      setCustomRequestTokenStatus('');
      setCustomRequestTestResult(null);
      setCustomRequestConfirmation('');
      setCustomRequestConfirmationRequired(false);
      if (pendingCurl.current) { setCustomRequestMode('curl'); setCurlCommand(pendingCurl.current); pendingCurl.current = ''; }
    }
  }, [customRequestEditor, customRequestId]);

  // A screen opens at its top, so a scroll position from the previous screen is not carried over.
  useEffect(() => { mainRef.current?.scrollTo?.(0, 0); }, [view]);

  useEffect(() => {
    requestPlanningSequence.current++;
    setRequestPlanningBusy(false);
  }, [selectedOperation?.operationId]);

  useEffect(() => setActiveCommand(0), [commandQuery]);

  const activeEnvironment = environments.find((environment) =>
    (environment.id || environment.environmentId) === activeEnvironmentId);
  const tokenEnvironmentKey = activeEnvironment?.environmentId || activeEnvironment?.id || activeEnvironmentId || 'workspace';
  const token = tokensByEnvironment[tokenEnvironmentKey] || '';
  const setToken = useCallback((value: string) => {
    setTokensByEnvironment((current) => ({ ...current, [tokenEnvironmentKey]: value }));
  }, [tokenEnvironmentKey]);
  const environmentNames = useMemo(() => Object.fromEntries(environments.map((item) => [item.id || item.environmentId || '', item.name])), [environments]);
  const tokenState = describeToken({ token, expiresAt: tokenExpiryByEnvironment[tokenEnvironmentKey], now: tokenClock });
  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(() => setTokenClock(Date.now()), 30000);
    setTokenClock(Date.now());
    return () => window.clearInterval(timer);
  }, [token]);
  const selectedGlobalTokenType = tokenTypes.find((item) => item.id === globalTokenTypeId);
  const allowBinding = useCallback((typeId: string, environmentId: string) => setBindingOverrides((current) => current.includes(bindingKey(typeId, environmentId)) ? current : [...current, bindingKey(typeId, environmentId)]), []);
  const globalBindingMismatch = bindingMismatch(selectedGlobalTokenType, tokenEnvironmentKey);
  const globalBindingAllowed = bindingOverrides.includes(bindingKey(globalTokenTypeId, tokenEnvironmentKey));
  // Switching to a production environment explains once per session that writes ask for confirmation.
  const switchEnvironment = (id: string) => {
    setActiveEnvironmentId(id);
    // An open request follows the environment switch, so its address and token never show a different environment than the one chosen.
    if (selectedOperation) {
      const chosen = environments.find((item) => (item.id || item.environmentId) === id);
      requestEnvironmentPicked.current = requestRestoreSequence.current;
      setRequestEnvironmentId(id);
      setRequestToken(tokensByEnvironment[chosen?.environmentId || chosen?.id || id] || '');
    }
    emit({ type: 'environment', environmentId: id });
    const next = environments.find((item) => (item.id || item.environmentId) === id);
    if (next?.production && !announcedProduction.current.has(id)) {
      announcedProduction.current.add(id);
      notify(`${next.name} is a production environment. Write requests will ask for confirmation.`, 'info');
    }
  };
  const recentDetail = useMemo(() => {
    const stored = workspaceSnapshots.find((item) => item.id === activeSnapshotId);
    const environment = environments.find((item) => (item.id || item.environmentId) === activeEnvironmentId);
    return describeRecent({
      operationCount: stored?.operationCount ?? snapshot?.operations.length,
      serviceCount: stored?.serviceCount ?? snapshot?.services.length,
      createdAt: stored?.createdAt,
      environmentName: environment?.name,
    });
  }, [activeEnvironmentId, activeSnapshotId, environments, snapshot, workspaceSnapshots]);
  const documentedOperations = useMemo(() => {
    const generatedDocs = record(docsSettings.docs);
    return (snapshot?.operations || []).map((operation) => {
      const generated = record(operation.revisionId ? generatedDocs[operation.revisionId] : undefined);
      const description = typeof generated.description === 'string' ? generated.description : '';
      const summary = typeof generated.summary === 'string' ? generated.summary : '';
      const generatedSource: Operation['documentationSource'] = generated.source === 'local' || generated.source === 'openai' || generated.source === 'claude' || generated.source === 'template'
        ? generated.source
        : undefined;
      return {
        ...operation,
        description: operation.description || description,
        summary: operation.summary || summary,
        documentationSource: operation.description ? 'spec' as const : generatedSource,
      };
    });
  }, [docsSettings.docs, snapshot]);
  const scopedOperations = useMemo(() => {
    const visibleOperations = documentedOperations.filter((operation) =>
      !library.hiddenApis.some((item) => sameLibraryItem(item, libraryItem(operation))));
    if (!selectedService) return visibleOperations;
    const selectedName = snapshot?.services.find((service) => service.serviceId === selectedService)?.name;
    return visibleOperations.filter((operation) =>
      inApiSearchScope(operation, selectedService, selectedName));
  }, [documentedOperations, library.hiddenApis, selectedService, snapshot?.services]);
  const searchCandidates = useMemo(() => buildSearchCandidates(scopedOperations, snapshot?.customFieldDefinitions || []), [scopedOperations, snapshot?.customFieldDefinitions]);

  const runAiSearch = useCallback(async (question = search) => {
    const normalized = question.trim();
    if (!normalized || !snapshot) return;
    const sequence = ++aiSearchSequence.current;
    setAiSearchBusy(true);
    setAiSearchMessage('');
    try {
      const ranked = rankApiSearch(normalized, searchCandidates, preferences.apiSearch).map((entry) => entry.candidate);
      const rankedIds = new Set(ranked.map((candidate) => candidate.id));
      const allowed = searchCandidates.filter((candidate) => matchesApiSearchIntent(normalized, candidate, preferences.apiSearch));
      const candidates = [...ranked, ...allowed.filter((candidate) => !rankedIds.has(candidate.id))].slice(0, 40);
      const raw = record(await desktop.askAgents({
        question: normalized,
        candidates,
        instructions: preferences.apiSearch.instructions,
      }));
      if (sequence !== aiSearchSequence.current || normalized !== latestSearch.current.trim() || snapshot !== latestSnapshot.current) return;
      const problem = resultError(raw);
      if (problem) throw new Error(problem);
      setAiSearchIds(arrayOf<string>(raw.ids));
      if (typeof raw.message === 'string' && raw.message) setAiSearchMessage(raw.message);
      if (raw.action !== 'search') notify(String(raw.message || 'AI could not search this request.'), 'info');
    } catch (error) {
      if (sequence !== aiSearchSequence.current || normalized !== latestSearch.current.trim() || snapshot !== latestSnapshot.current) return;
      setAiSearchIds([]);
      notify(`AI search is unavailable; showing regular matches. ${errorMessage(error)}`, 'info');
    } finally {
      if (sequence === aiSearchSequence.current) setAiSearchBusy(false);
    }
  }, [desktop, notify, preferences.apiSearch, search, searchCandidates, snapshot]);

  useEffect(() => {
    aiSearchSequence.current++;
    setAiSearchIds([]);
    setAiSearchMessage('');
    setAiSearchBusy(false);
    const queryTerms = search.trim().split(/\s+/).filter(Boolean);
    const looksLikeRequest = /\b(create|add|update|edit|delete|remove|get|fetch|find|retrieve|list|show|send|upload|download)\b/i.test(search)
      && queryTerms.length >= 3;
    if (!aiAvailable || record(docsSettings.aiFeatures).search !== true || !looksLikeRequest || !snapshot) {
      return;
    }
    const timer = window.setTimeout(() => { void runAiSearch(search); }, 900);
    return () => window.clearTimeout(timer);
  }, [aiAvailable, docsSettings.aiFeatures, runAiSearch, search, snapshot]);

  useEffect(() => warmSearchCandidates(searchCandidates), [searchCandidates]);
  const filteredOperations = useMemo(
    () => searchOperations(scopedOperations, searchCandidates, search, preferences.apiSearch, aiSearchIds),
    [aiSearchIds, preferences.apiSearch, scopedOperations, searchCandidates, search],
  );

  useEffect(() => {
    if (!selectedOperation?.revisionId) return;
    const generated = record(record(docsSettings.docs)[selectedOperation.revisionId]);
    if (typeof generated.description !== 'string' || selectedOperation.description === generated.description) return;
    setSelectedOperation({ ...selectedOperation, description: generated.description });
  }, [docsSettings.docs, selectedOperation]);

  const runOperation = useCallback(async (
    operation: Operation,
    url: string,
    headers: Record<string, string>,
    body: RequestBodyDefinition,
    environmentId: string,
    environmentName: string,
    confirmedName = '',
    accept = false,
    requestToken = '',
    useAccessToken = true,
    confirmInsecure = false,
    executionDraft?: RequestExecutionDraft,
  ) => {
    const requestKey = JSON.stringify([activeSnapshotId, operation.operationId]);
    const runId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `run-${Date.now()}-${Math.random()}`;
    activeRunIdRef.current = runId;
    const paginate = pagingRef.current;
    pagingRef.current = null;
    const introspect = introspectRef.current;
    introspectRef.current = false;
    const dataRun = dataRunRef.current;
    dataRunRef.current = null;
    setBusy(true);
    try {
      const runInput = {
        runId,
        ...(paginate && !introspect ? { paginate } : {}),
        method: operation.httpMethod,
        url,
        headers,
        body,
        environmentId,
        environmentName,
        confirmEnvironment: confirmedName,
        confirmWrite: false,
        acceptIncomplete: accept,
        token: requestToken,
        noAuth: !useAccessToken,
        operation,
        confirmInsecure,
        ...policyFields(),
        ...(signingFor() ? { signing: signingFor() } : {}),
        ...(tokenTypes.find((item) => item.id === globalTokenTypeId)?.mode === 'oauth' && useAccessToken ? { oauthTokenTypeId: globalTokenTypeId } : {}),
        ...(!introspect && preferences.requestHistory.restoreLastExecution && executionDraft
          ? { draft: executionDraft }
          : {}),
      };
      if (introspect) {
        // Fetch schema: the main process sends the standard introspection query through the same pipeline and compares the result.
        const serviceKey = `${activeSnapshotId}|${operation.serviceId || ''}|${environmentId}`;
        const fetched = record(await desktop.introspectGraphql({
          run: runInput,
          serviceKey,
          scanned: snapshot?.services.find((service) => service.serviceId === operation.serviceId)?.graphqlSchema ?? null,
          operations: scannedOperationsFor(snapshot?.operations ?? [], operation.serviceId),
        })) as unknown as SchemaFetchResult;
        setSchemaResults((previous) => ({ ...previous, [serviceKey]: fetched }));
        if (fetched.cancelled) notify('Request cancelled.', 'info');
        else if (fetched.ok) notify('Schema fetched.', 'success');
        else notify((fetched.problems && fetched.problems[0]) || 'The schema could not be fetched.', 'error');
        return;
      }
      if (dataRun) {
        // One request per data row, in the main process; each row goes through the same guarded send.
        const started = record(await desktop.startDataRun({ run: runInput, dataId: dataRun.dataId, stopOnFailure: dataRun.stopOnFailure }));
        if (started.ok === true) notify(`Running ${String(started.total)} rows.`, 'info');
        else notify(arrayOf<string>(started.problems)[0] || 'The data run could not start.', 'error');
        return;
      }
      const result = record(await desktop.runRequest(runInput));
      if (typeof result.oauthToken === 'string') {
        // The main process refreshed the sign-in just before sending; keep the box and the expiry in step.
        setToken(result.oauthToken);
        setTokenExpiryByEnvironment((current) => {
          const { [tokenEnvironmentKey]: _previous, ...rest } = current;
          return typeof result.oauthExpiresAt === 'number' ? { ...rest, [tokenEnvironmentKey]: result.oauthExpiresAt } : rest;
        });
      }
      responsesByRequest.current.set(requestKey, result);
      if (currentRequestKey.current === requestKey) setResponse(result);
      if (currentRequestKey.current === requestKey) markActiveTabClean();
      const message = resultError(result);
      const status = typeof result.status === 'number' ? result.status : null;
      if (result.cancelled === true) {
        notify('Request cancelled.', 'info');
        return;
      }
      const mappingWarnings = arrayOf<string>(result.mappingWarnings);
      if (mappingWarnings.length > 0) {
        notify(`The request completed, but response variables could not be updated: ${mappingWarnings.join(' ')}${typeof result.historyWarning === 'string' ? ` ${result.historyWarning}` : ''}`, 'error');
      } else if (typeof result.historyWarning === 'string') {
        notify(`${message || (status !== null ? `HTTP ${status}.` : 'Request finished.')} ${result.historyWarning}`, 'error');
      } else if (message) {
        notify(message, 'error');
      } else if (status !== null && status >= 200 && status < 300) {
        emit({ type: 'send', status });
        notify(`Request completed with HTTP ${String(status)}.`, 'success');
      } else {
        notify(`Request failed with HTTP ${String(result.status ?? 'unknown')}.`, 'error');
      }
    } catch (error) {
      notify(`The request could not be sent: ${errorMessage(error)}`, 'error');
    } finally {
      if (activeRunIdRef.current === runId) activeRunIdRef.current = '';
      setBusy(false);
    }
  }, [activeSnapshotId, desktop, emit, notify, preferences.requestHistory.restoreLastExecution, snapshot]);

  const cancelRunningRequest = useCallback(() => {
    const runId = activeRunIdRef.current;
    if (runId) void desktop.cancelRequest({ runId });
  }, [desktop]);

  const sendSelectedRequest = useCallback(async (options?: SendOptions) => {
    if (!selectedOperation) return;
    // Fetch-all applies to this send only; a confirmation prompt that follows keeps it until the run starts.
    pagingRef.current = options?.fetchAll && options.paginate ? options.paginate : null;
    introspectRef.current = options?.introspect === true;
    dataRunRef.current = options?.dataRun ?? null;
    const introspecting = options?.introspect === true;
    // Fetch schema sends a read-only introspection query, whatever operation is open; the prompt below checks that, not the open document.
    const effectiveBody: RequestBodyDefinition = introspecting
      ? { ...emptyRequestBody(), mode: 'graphql', query: 'query IntrospectionQuery { __schema { queryType { name } } }', variables: '{}' }
      : options?.variables !== undefined && requestBody.mode === 'graphql'
        ? { ...requestBody, variables: options.variables }
        : requestBody;
    if (!options?.introspect && graphqlBlockersRef.current.length > 0) {
      notify(`Fix the GraphQL request first: ${graphqlBlockersRef.current[0]}`, 'error');
      return;
    }
    const requestEnvironment = environments.find((environment) =>
      (environment.id || environment.environmentId) === requestEnvironmentId);
    const environmentName = requestEnvironment?.name || '';
    const environmentId = requestEnvironment?.environmentId || requestEnvironment?.id || '';
    if (!requestEnvironment || !environmentName) {
      notify('Choose an enabled environment before sending a request.', 'error');
      return;
    }
    const effectiveRequestToken = requestUseAccessToken ? requestToken : '';
    // A token type bound to other environments must be confirmed before its token is sent here (SEC-N06).
    const tokenTypeInUse = tokenTypes.find((item) => item.id === globalTokenTypeId);
    if (effectiveRequestToken && bindingMismatch(tokenTypeInUse, environmentId) && !bindingOverrides.includes(bindingKey(globalTokenTypeId, environmentId))) {
      setBindingPrompt({ typeName: tokenTypeInUse?.name || '', environmentName, proceed: () => { allowBinding(globalTokenTypeId, environmentId); window.setTimeout(() => requestSendRef.current?.(), 0); } });
      return;
    }
    const params = requestBuilderParameters(selectedOperation, preferences.showHeaderParameters);
    const missing = params.find((parameter) => parameter.required && !requestValues[parameter.name]?.trim());
    if (missing) {
      notify(`Enter a value for the required ${missing.in} parameter “${missing.name}”.`, 'error');
      return;
    }
    let url = '';
    const headers: Record<string, string> = {};
    let body: RequestBodyDefinition = emptyRequestBody();
    try {
      const [variableResult, mappingResult] = await Promise.all([desktop.listVariables(), desktop.listResponseMappings()]);
      const saved = arrayOf<Variable>(record(variableResult).variables);
      const mappings = arrayOf<ResponseMapping>(record(mappingResult).mappings);
      const environmentId = requestEnvironment.environmentId || requestEnvironment.id || '';
      const resolve = (text: string, jsonBody = false) =>
        resolveVariables(text, saved, environmentId, mappings, activeSnapshotId, jsonBody, effectiveRequestToken);
      const pathValues = Object.fromEntries(params.filter((parameter) => parameter.in === 'path')
        .map((parameter) => [parameter.name, resolve(requestValues[parameter.name] || '')]));
      url = routeUrl(selectedOperation, requestEnvironment, pathValues);
      const query = new URLSearchParams();
      for (const parameter of params.filter((item) => item.in === 'query')) {
        const value = resolve(requestValues[parameter.name] || '');
        if (value) query.set(parameter.name, value);
      }
      const queryString = query.toString();
      if (queryString) url += `${url.includes('?') ? '&' : '?'}${queryString}`;
      url = restoreTemplates(url);
      for (const parameter of params.filter((item) => item.in === 'header')) {
        const value = resolve(requestValues[parameter.name] || '');
        if (value) headers[parameter.name] = value;
      }
      for (const line of requestHeaders.split(/\r?\n/)) {
        const separator = line.indexOf(':');
        if (separator > 0) headers[line.slice(0, separator).trim()] = resolve(line.slice(separator + 1).trim());
      }
      body = resolveRequestBodyVariables(effectiveBody, (text) => resolve(text, effectiveBody.format === 'json'));
    } catch (error) {
      notify(`Could not prepare request variables: ${errorMessage(error)}`, 'error');
      return;
    }
    try {
      const confirmation = await desktop.confirmationRequired({ environmentName, method: selectedOperation.httpMethod, operation: { protocol: selectedOperation.protocol, operationType: introspecting ? 'query' : selectedOperation.operationType }, body: effectiveBody });
      const contractNeedsConfirmation = selectedOperation.schemaComplete === false && !acceptIncomplete;
      const sensitiveRequest = (!requestUseAccessToken ? false : !!effectiveRequestToken)
        || signingFor() !== null
        || Object.keys(headers).some((name) => /authorization|cookie|token|key|secret/i.test(name))
        || /token|password|secret|api.?key/i.test(requestBodyText(body));
      const insecure = url.startsWith('http:') && sensitiveRequest;
      const executionDraft: RequestExecutionDraft = {
        environmentId,
        useAccessToken: requestUseAccessToken,
        acceptIncomplete,
        values: { ...requestValues },
        document: requestDocument,
        headers: requestHeaders,
        body: effectiveBody,
      };
      if (confirmation.required || contractNeedsConfirmation || insecure) {
        setConfirmText('');
        setConfirmationPrompt({
          operation: selectedOperation,
          url,
          headers,
          body,
          environmentId,
          environmentName,
          insecure,
          token: effectiveRequestToken,
          useAccessToken: requestUseAccessToken,
          acceptIncomplete: contractNeedsConfirmation || acceptIncomplete,
          required: confirmation.required,
          executionDraft,
        });
        return;
      }
    } catch (error) {
      notify(`Could not check the environment confirmation settings: ${errorMessage(error)}`, 'error');
      return;
    }
    await runOperation(selectedOperation, url, headers, body, environmentId, environmentName, '', acceptIncomplete,
      effectiveRequestToken, requestUseAccessToken, false, {
        environmentId,
        useAccessToken: requestUseAccessToken,
        acceptIncomplete,
        values: { ...requestValues },
        document: requestDocument,
        headers: requestHeaders,
        body: effectiveBody,
      });
  }, [acceptIncomplete, activeSnapshotId, allowBinding, bindingOverrides, desktop, environments, globalTokenTypeId, notify, preferences.showHeaderParameters, requestBody, requestDocument, requestEnvironmentId, requestHeaders, requestToken, requestUseAccessToken, requestValues, runOperation, selectedOperation, tokenTypes]);

  useEffect(() => {
    requestSendRef.current = () => { void sendSelectedRequest(); };
  }, [sendSelectedRequest]);

  const openSnapshot = async () => {
    setBusy(true);
    try {
      const opened = await desktop.openSnapshot();
      if (opened) {
        applySnapshot(opened.text, opened.name, opened.id);
        emit({ type: 'scan' });
        markPath('open');
        await refreshWorkspaceSnapshots();
        const skipped = opened.skipped || [];
        notify(skipped.length ? `Opened ${opened.name}. Skipped imports: ${skipped.join(' ')}` : `Opened ${opened.name}.`, skipped.length ? 'info' : 'success');
      }
    } catch (error) {
      notify(`The snapshot could not be opened: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const stopDocumentation = async () => {
    setDocJob((current) => ({ ...current, state: 'stopped', reason: 'Stopped by user.' }));
    setDocProgressVisible(true);
    try {
      const result = record(await desktop.stopDocJob());
      setDocJob(result);
      notify('Documentation generation stopped.', 'info');
    } catch (error) {
      notify(`Documentation could not be stopped: ${errorMessage(error)}`, 'error');
    }
  };

  const selectSnapshot = async (id: string) => {
    if (id === activeSnapshotId) return;
    setBusy(true);
    try {
      const raw = record(await desktop.selectSnapshot(id));
      const problem = resultError(raw);
      if (problem) throw new Error(problem);
      const selected = record(raw.snapshot);
      if (typeof selected.text !== 'string' || typeof selected.name !== 'string') throw new Error('The snapshot could not be opened.');
      applySnapshot(selected.text, selected.name, String(selected.id || id));
      await refreshWorkspaceSnapshots();
    } catch (error) {
      notify(`Could not switch snapshots: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const startSample = async () => {
    setBusy(true);
    try {
      const result = record(await desktop.startSample());
      if (result.ok === false) throw new Error(String(arrayOf<string>(result.problems)[0] || sampleStrings.failed));
      const opened = record(result.snapshot);
      if (typeof opened.text !== 'string') throw new Error(sampleStrings.failed);
      applySnapshot(opened.text, SAMPLE_NAME, String(opened.id || ''));
      emit({ type: 'scan' });
      markPath('sample');
      await refreshWorkspaceSnapshots();
      setSampleState({ present: true, running: true });
      setTour((current) => (current.dismissed ? { ...current, dismissed: false } : current));
      notify(sampleStrings.opened, 'success');
    } catch (error) {
      notify(`${sampleStrings.failed} ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeSample = async () => {
    setBusy(true);
    try {
      const wasActive = snapshotName === SAMPLE_NAME;
      const result = record(await desktop.removeSample());
      if (result.ok === false) throw new Error(String(arrayOf<string>(result.problems)[0] || sampleStrings.failed));
      await refreshWorkspaceSnapshots();
      if (wasActive) {
        const nextId = String(result.activeId || '');
        const selected = nextId ? record(await desktop.selectSnapshot(nextId)) : null;
        const data = selected ? record(selected.snapshot) : null;
        if (data && typeof data.text === 'string' && typeof data.name === 'string') applySnapshot(data.text, data.name, nextId, false);
        else { setSnapshot(null); setSnapshotName(''); setActiveSnapshotId(''); setSelectedOperation(null); }
        setView('home');
      }
      setSampleState({ present: false, running: false });
      clearTour();
      setTour(emptyTour);
      notify(sampleStrings.removed, 'success');
    } catch (error) {
      notify(`The sample workspace could not be removed: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const showTourStep = (step: TourStep) => {
    if (step === 'browse') setView('catalog');
    else if (step === 'ask' && chatEnabled) setChatOpen(true);
  };

  const renameSource = async (event: FormEvent) => {
    event.preventDefault();
    if (!sourceRename) return;
    const name = sourceRename.name.replace(/\s+/g, ' ').trim();
    if (name.length < 1 || name.length > 80) {
      setSourceRename({ ...sourceRename, problem: 'Enter a name of 1 to 80 characters.' });
      return;
    }
    setBusy(true);
    try {
      const result = record(await desktop.renameSnapshot(sourceRename.id, name));
      const problem = resultError(result);
      if (problem) {
        setSourceRename({ ...sourceRename, problem });
        return;
      }
      const saved = record(result.snapshot);
      if (sourceRename.id === activeSnapshotId && typeof saved.name === 'string') setSnapshotName(saved.name);
      await refreshWorkspaceSnapshots();
      setSourceRename(null);
      notify('Source renamed.', 'success');
    } catch (error) {
      setSourceRename({ ...sourceRename, problem: `Could not rename: ${errorMessage(error)}` });
    } finally {
      setBusy(false);
    }
  };

  const removeSnapshot = async (id: string) => {
    setBusy(true);
    try {
      const result = record(await desktop.removeSnapshot(id));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const nextId = String(result.activeId || '');
      await refreshWorkspaceSnapshots();
      if (id === activeSnapshotId) {
        if (nextId) {
          const selected = record(await desktop.selectSnapshot(nextId));
          const snapshotData = record(selected.snapshot);
          if (typeof snapshotData.text === 'string' && typeof snapshotData.name === 'string') {
            applySnapshot(snapshotData.text, snapshotData.name, nextId);
          }
        } else {
          setSnapshot(null);
          setSnapshotName('');
          setActiveSnapshotId('');
          setSelectedOperation(null);
          setView('home');
        }
      }
      await refreshSettingsData();
      setSnapshotRemoveId(null);
      notify('Only that workspace snapshot was removed. Your own environments were kept.', 'success');
    } catch (error) {
      notify(`Could not remove the snapshot: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const beginLocalScan = async () => {
    try {
      const picked = await desktop.pickFolder();
      if (!picked.ok || !picked.path) return;
      setBusy(true);
      const result = record(await desktop.findLocalProjects({ folder: picked.path }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      const projects = arrayOf<Project>(record(result).projects);
      if (projects.length === 0) {
        const reasons = arrayOf<string>(record(result).reasons);
        notify(`No supported API projects with endpoints were found in that folder.${reasons.length ? ` ${reasons.join(' ')}` : ''}`, 'info');
        return;
      }
      setLocalProjects(projects.map((project) => ({ ...project, absolute: project.absolute || picked.path })));
      setLocalProjectSelection(projects.map((project) => `${project.path}-${project.name}`));
      setLocalStackSkips({});
    } catch (error) {
      notify(`Could not scan that folder: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  // A folder the operating system asked Reqzen to open ("Open with", the command line, the Dock or jump list). It goes to Home and
  // Reqzen asks before reading it: opening a folder from outside is a request, not permission to scan.
  const offerOpenedFolderRef = useRef<(value: { folder: string; name: string }) => void>(() => undefined);
  offerOpenedFolderRef.current = (value) => {
    setView('home');
    void (async () => {
      const yes = await confirmAction({
        title: 'Scan this folder?', what: `The folder "${value.name}"`, where: 'This computer',
        consequence: 'Reqzen reads its source files to find the API endpoints. Nothing is sent anywhere.', confirmLabel: 'Scan folder',
      });
      if (yes) await scanLocalProjects([{ name: value.name, path: value.folder, absolute: value.folder }]);
    })();
  };
  // The question can only be shown once the workspace has loaded (the dialog host is part of the main screen), so the folder waits
  // in the main process until then. The "open requested" message is only a nudge; the folder itself is always taken from there.
  useEffect(() => {
    if (loading) return undefined;
    let alive = true;
    const take = () => desktop.takePendingFolder()
      .then((pending) => { if (alive && pending?.folder) offerOpenedFolderRef.current({ folder: pending.folder, name: pending.name || pending.folder }); })
      .catch(() => undefined);
    void take();
    const off = desktop.onFolderOpenRequested(() => { void take(); });
    return () => { alive = false; off(); };
  }, [desktop, loading]);

  const scanLocalProjects = async (projects: Project[]) => {
    const sources = projects.map((project) => ({
      repo: project.absolute || project.path,
      service: project.name,
      exclude: localStackSkips[`${project.path}-${project.name}`] || [],
    }));
    setBusy(true);
    try {
      const result = record(await desktop.scanGitHub({ mode: 'folder', sources, splitProjects: false, generateDocs: docsSettings.generateAfterScan !== false, refresh: scanRefresh }));
      const message = resultError(result);
      if (message) {
        notify(message, 'error');
        return;
      }
      if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
      applySnapshot(result.text, `Local scan: ${projects.map((project) => project.name).join(', ')}`);
      emit({ type: 'scan' });
      markPath('scan');
      await refreshWorkspaceSnapshots();
      await showScanDocumentationStatus(result.documentation);
      setScanRefresh(false);
      setLocalProjects(null);
      await afterScanRules(result.report, () => scanLocalProjects(projects));
    } catch (error) {
      notify(`The local scan failed: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openGithubScan = (repo?: string) => {
    setGithubProjectState({ repo: typeof repo === 'string' ? repo : '', path: '', token: '', branch: '', mode: 'clone', keepClone: false, generateDocs: docsSettings.generateAfterScan !== false, projects: [] });
  };

  const findGithubProjects = async (event: FormEvent) => {
    event.preventDefault();
    if (!githubProjectState) return;
    setBusy(true);
    try {
      const result = record(await desktop.findGitHubProjects({
        repo: githubProjectState.repo,
        path: githubProjectState.path,
        token: githubProjectState.token,
        branch: githubProjectState.branch,
        mode: githubProjectState.mode,
      }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      const projects = arrayOf<Project>(result.projects);
      setGithubProjectState({ ...githubProjectState, projects });
      if (!projects.length) notify('No supported API projects were found at that repository path.', 'info');
    } catch (error) {
      notify(`Could not inspect the GitHub repository: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const scanGithubProjects = async (projects: Project[]) => {
    if (!githubProjectState) return;
    const sources = projects.map((project) => ({
      repo: `${githubProjectState.repo}${githubProjectState.branch ? `@${githubProjectState.branch}` : ''}`,
      path: project.path,
      service: project.name,
    }));
    setBusy(true);
    try {
      const result = record(await desktop.scanGitHub({
        mode: githubProjectState.mode,
        sources,
        token: githubProjectState.token,
        splitProjects: false,
        keepClone: githubProjectState.keepClone,
        generateDocs: githubProjectState.generateDocs,
        refresh: scanRefresh,
      }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
      applySnapshot(result.text, `GitHub scan: ${projects.map((project) => project.name).join(', ')}`);
      emit({ type: 'scan' });
      markPath('github');
      await refreshWorkspaceSnapshots();
      await showScanDocumentationStatus(result.documentation);
      setScanRefresh(false);
      setGithubProjectState(null);
      await afterScanRules(result.report, () => scanGithubProjects(projects));
    } catch (error) {
      notify(`The GitHub scan failed: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openSettings = (section: SettingsSection = 'appearance') => {
    if (!isSettingsWindow) {
      // When the Settings window is on, the main process opens it; otherwise Settings shows in place as before.
      void desktop.openSettingsWindow({ section }).then((result) => {
        if (result?.opened) return;
        setView('settings');
        setSettingsSection(section);
        setSelectedOperation(null);
      }).catch(() => { setView('settings'); setSettingsSection(section); setSelectedOperation(null); });
      return;
    }
    setView('settings');
    setSettingsSection(section);
    setSelectedOperation(null);
  };

  // Opens one setting by registry entry (command palette) and keeps the deep link in the address.
  const openSettingEntry = (entry: SettingEntry) => {
    openSettings(entry.section);
    setFocusSetting({ id: entry.anchor, nonce: Date.now() });
    try { window.history.replaceState(null, '', settingHash(entry)); } catch { /* the hash is optional */ }
  };

  // Deep links: #settings/<section> and #settings/<section>/<setting>.
  useEffect(() => {
    const open = () => {
      const target = parseSettingHash(window.location.hash);
      if (!target) return;
      openSettings(target.section);
      if (target.entry) setFocusSetting({ id: target.entry.anchor, nonce: Date.now() });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistLibrary = async (next: Library) => {
    const result = await desktop.saveLibrary(next);
    const problem = resultError(result);
    if (problem) throw new Error(problem);
    const saved = record(record(result).library);
    const libraryCount = (value: Library) => value.favourites.length + value.collections.reduce((sum, c) => sum + c.items.length, 0);
    if (libraryCount(next) > libraryCount(library)) emit({ type: 'save' });
    setLibrary({
      favourites: arrayOf<LibraryItem>(saved.favourites),
      collections: arrayOf<Library['collections'][number]>(saved.collections),
      hiddenApis: arrayOf<LibraryItem>(saved.hiddenApis),
    });
  };

  const removeFavouriteItem = async (item: LibraryItem) => {
    const next = {
      ...library,
      favourites: library.favourites.filter((favourite) => !sameLibraryItem(favourite, item)),
    };
    try {
      await persistLibrary(next);
      notify('Removed from Favorites.', 'success');
    } catch (error) {
      notify(`Could not update Favorites: ${errorMessage(error)}`, 'error');
    }
  };

  const removeCollectionItem = async (collectionId: string, item: LibraryItem) => {
    const next = {
      ...library,
      collections: library.collections.map((collection) => collection.id === collectionId
        ? { ...collection, items: collection.items.filter((existing) => !(existing.operationId === item.operationId || sameLibraryItem(existing, item))) }
        : collection),
    };
    try {
      await persistLibrary(next);
      notify('Removed API from collection.', 'success');
    } catch (error) {
      notify(`Could not update the collection: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteCollection = async (collectionId: string) => {
    const next = {
      ...library,
      collections: library.collections.filter((collection) => collection.id !== collectionId),
    };
    try {
      await persistLibrary(next);
      const removed = library.collections.find((collection) => collection.id === collectionId);
      if (removed) {
        offerUndo(`Collection "${removed.name}" deleted.`,
          async () => { if (!libraryRef.current.collections.some((c) => c.id === removed.id)) await persistLibrary({ ...libraryRef.current, collections: [...libraryRef.current.collections, removed] }); },
          async () => { await persistLibrary({ ...libraryRef.current, collections: libraryRef.current.collections.filter((c) => c.id !== removed.id) }); });
      } else notify('Collection deleted.', 'success');
      return true;
    } catch (error) {
      notify(`Could not delete the collection: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const hideOperation = async (operation: Operation) => {
    const item = libraryItem(operation);
    if (library.hiddenApis.some((hidden) => sameLibraryItem(hidden, item))) return;
    try {
      await persistLibrary({ ...library, hiddenApis: [...library.hiddenApis, item] });
      setSelectedOperation(null);
      notify('API hidden. You can restore it from Library > Hidden APIs.', 'success');
    } catch (error) {
      notify(`Could not hide the API: ${errorMessage(error)}`, 'error');
    }
  };

  const unhideApi = async (item: LibraryItem) => {
    try {
      await persistLibrary({
        ...library,
        hiddenApis: library.hiddenApis.filter((hidden) => !sameLibraryItem(hidden, item)),
      });
      notify('API restored to the catalog.', 'success');
    } catch (error) {
      notify(`Could not restore the API: ${errorMessage(error)}`, 'error');
    }
  };

  const toggleFavourite = async (operation: Operation) => {
    const item = libraryItem(operation);
    const exists = library.favourites.some((favourite) => sameLibraryItem(favourite, item));
    const next = {
      ...library,
      favourites: exists
        ? library.favourites.filter((favourite) => !sameLibraryItem(favourite, item))
        : [...library.favourites, item],
    };
    try {
      await persistLibrary(next);
      notify(exists ? 'Removed from Favorites.' : 'Added to Favorites.', 'success');
    } catch (error) {
      notify(`Could not update Favorites: ${errorMessage(error)}`, 'error');
    }
  };

  const createCollection = async (event: FormEvent) => {
    event.preventDefault();
    const name = (collectionEditor || '').trim();
    if (!name) return;
    try {
      await persistLibrary({ ...library, collections: [...library.collections, { id: `col:${crypto.randomUUID()}`, name, items: [] }] });
      setCollectionEditor(null);
      notify('Collection created.', 'success');
    } catch (error) {
      notify(`Could not create collection: ${errorMessage(error)}`, 'error');
    }
  };

  const addToCollection = async (collectionId: string, operation: Operation) => {
    const item = libraryItem(operation);
    const next = {
      ...library,
      collections: library.collections.map((collection) => collection.id === collectionId
        ? { ...collection, items: collection.items.some((existing) => existing.operationId === item.operationId)
          ? collection.items
          : [...collection.items, item] }
        : collection),
    };
    try {
      await persistLibrary(next);
      notify('Added API to collection.', 'success');
    } catch (error) {
      notify(`Could not update the collection: ${errorMessage(error)}`, 'error');
    }
  };

  // ---- Open requests as tabs (step S70) ----
  const currentDraft = (): TabDraft => ({
    environmentId: requestEnvironmentId, values: requestValues, document: requestDocument, headers: requestHeaders,
    body: requestBody, useAccessToken: requestUseAccessToken, acceptIncomplete,
  });
  // Keep the active tab's draft in step with the editor. A tab is "unsent" when its draft differs from the last clean reference.
  useEffect(() => {
    if (!selectedOperation) return;
    const current = tabsRef.current;
    const tab = current.tabs.find((item) => item.id === current.activeId);
    if (!tab || tab.operationId !== selectedOperation.operationId || tab.workspaceId !== activeSnapshotId) return;
    const draft = currentDraft();
    if (rebaseline.current) { rebaseline.current = false; cleanDrafts.current.set(tab.id, draft); }
    else if (graphqlBaselinePending.current && graphqlQueryOf(draft.body)) {
      graphqlBaselinePending.current = false;
      cleanDrafts.current.set(tab.id, draft);
    }
    const clean = cleanDrafts.current.get(tab.id);
    const dirty = clean ? !draftsEqual(draft, clean) : tab.dirty;
    if (draftsEqual(tab.draft, draft) && tab.dirty === dirty) return;
    const next = setTabDraft(current, tab.id, draft, dirty);
    tabsRef.current = next;
    setTabs(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOperation, activeSnapshotId, requestEnvironmentId, requestValues, requestDocument, requestHeaders, requestBody, requestUseAccessToken, acceptIncomplete]);

  // On launch: bring back the tabs and unsent edits from the last session, or forget them when the user turned that off.
  useEffect(() => {
    if (loading || sessionReady) return;
    if (isSecondaryWindow) { setSessionReady(true); return; }
    let active = true;
    void (async () => {
      try {
        if (!preferences.restoreLastSession) { await desktop.clearSession(); return; }
        const loaded = fromSession(record(await desktop.loadSession()).session);
        if (!active || loaded.tabs.length === 0) return;
        tabsRef.current = loaded;
        setTabs(loaded);
        setRestoredNotice({ tabs: loaded.tabs.length, unsent: loaded.tabs.filter((item) => item.dirty).length });
      } catch { /* a session that cannot be read is simply not restored */ } finally { if (active) setSessionReady(true); }
    })();
    return () => { active = false; };
  }, [loading, sessionReady, preferences.restoreLastSession, desktop]);

  // Autosave: a short pause after the last change. Nothing is saved before the old session has been read.
  useEffect(() => {
    if (!sessionReady || !preferences.restoreLastSession || isSecondaryWindow) return;
    if (saveTimer.current !== null) return; // one save is already waiting; it will carry the latest tabs
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void desktop.saveSession(toSession(tabsRef.current)).catch(() => undefined);
    }, 1500);
  }, [tabs, sessionReady, preferences.restoreLastSession, desktop]);
  useEffect(() => {
    const flush = () => { if (sessionReady && preferences.restoreLastSession && !isSecondaryWindow) void desktop.saveSession(toSession(tabsRef.current)).catch(() => undefined); };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [sessionReady, preferences.restoreLastSession, desktop]);

  const markActiveTabClean = () => {
    const current = tabsRef.current;
    const tab = current.tabs.find((item) => item.id === current.activeId);
    if (!tab) return;
    cleanDrafts.current.set(tab.id, currentDraft());
    const next = markTabClean(setTabDraft(current, tab.id, currentDraft(), false), tab.id);
    tabsRef.current = next;
    setTabs(next);
  };

  const operationForTab = (tab: { workspaceId: string; operationId: string }) =>
    tab.workspaceId === activeSnapshotId ? snapshot?.operations.find((item) => item.operationId === tab.operationId) : undefined;

  const switchToTab = (id: string) => {
    const tab = tabsRef.current.tabs.find((item) => item.id === id);
    if (!tab || id === tabsRef.current.activeId) return;
    const operation = operationForTab(tab);
    if (!operation) { notify('That request is no longer in this catalog.', 'error'); return; }
    void openOperation(operation, '', tab.workspaceId);
  };

  const closeTabById = async (id: string) => {
    const current = tabsRef.current;
    const tab = current.tabs.find((item) => item.id === id);
    if (!tab) return;
    if (tab.dirty) {
      const yes = await confirmAction({
        title: 'Close this tab and discard its edits?', what: `"${tab.title || 'Request'}"`, where: 'Open tabs',
        consequence: 'Edits you have not sent yet are lost. The saved request is not changed.', confirmLabel: 'Discard edits', tone: 'destructive',
      });
      if (!yes) return;
    }
    cleanDrafts.current.delete(id);
    const next = closeTabState(tabsRef.current, id);
    tabsRef.current = next;
    setTabs(next);
    if (id !== current.activeId) return;
    const following = next.tabs.find((item) => item.id === next.activeId);
    const operation = following ? operationForTab(following) : undefined;
    if (following && operation) void openOperation(operation, '', following.workspaceId);
    else setSelectedOperation(null);
  };

  // Drag or Alt + arrows: a tab takes the place of another tab in the list.
  const moveTabOnto = (id: string, targetId: string) => {
    const next = moveTabBefore(tabsRef.current, id, targetId);
    if (next === tabsRef.current) return;
    tabsRef.current = next;
    setTabs(next);
  };

  // Close several tabs at once (All tabs list). The tabs counted are the ones shown, which belong to the open catalog.
  const [bulkClose, setBulkClose] = useState<{ ids: string[]; unsent: number; label: string } | null>(null);
  const closeTabsNow = (ids: string[]) => {
    if (ids.length === 0) return;
    const before = tabsRef.current;
    ids.forEach((id) => cleanDrafts.current.delete(id));
    const next = closeTabsState(before, ids);
    tabsRef.current = next;
    setTabs(next);
    if (!ids.includes(before.activeId)) return;
    const following = next.tabs.find((item) => item.id === next.activeId);
    const operation = following ? operationForTab(following) : undefined;
    if (following && operation) void openOperation(operation, '', following.workspaceId);
    else setSelectedOperation(null);
  };
  const closeManyTabs = (mode: CloseMode) => {
    const current = tabsRef.current;
    const visible = { tabs: current.tabs.filter((item) => item.workspaceId === activeSnapshotId), activeId: current.activeId };
    const doomed = tabsToClose(visible, mode, current.activeId);
    if (doomed.length === 0) return;
    const unsent = doomed.filter((item) => item.dirty).length;
    if (unsent === 0) { closeTabsNow(doomed.map((item) => item.id)); return; }
    setBulkClose({ ids: doomed.map((item) => item.id), unsent, label: mode === 'all' ? 'all open tabs' : 'the other tabs' });
  };

  const reopenRestored = () => {
    setRestoredNotice(null);
    const current = tabsRef.current;
    const tab = current.tabs.find((item) => item.id === current.activeId) || current.tabs.find((item) => operationForTab(item));
    const operation = tab ? operationForTab(tab) : undefined;
    if (tab && operation) void openOperation(operation, '', tab.workspaceId);
    else notify('Those requests are in another catalog. Open that catalog to continue.', 'info');
  };

  const openOperation = async (operation: Operation, historyId = '', workspaceId = activeSnapshotId) => {
    const sequence = ++requestRestoreSequence.current;
    emit({ type: 'browse' });
    const opened = openTabState(tabsRef.current, {
      workspaceId, operationId: operation.operationId,
      title: operationTabTitle(operation),
    }, crypto.randomUUID(), tabLimit(preferences.maxOpenTabs));
    if (opened.refused) { notify(`You have ${tabLimit(preferences.maxOpenTabs)} open requests with unsent edits. Close one first, or raise the limit in Settings.`, 'error'); return; }
    tabsRef.current = opened.state;
    setTabs(opened.state);
    setSelectedOperation(operation);
    // A tab that already holds a draft comes back exactly as it was left.
    const defaultEnvironmentId = activeEnvironmentId;
    // Only a tab with unsent edits is put back from its draft; a tab with nothing unsent opens the way any request does.
    const kept = opened.tab && opened.tab.dirty && opened.tab.draft ? opened.tab.draft : null;
    if (kept) {
      const keptEnvironmentId = environments.some((item) => (item.id || item.environmentId) === kept.environmentId) ? kept.environmentId : defaultEnvironmentId;
      setRequestEnvironmentId(keptEnvironmentId);
      setRequestToken(tokensByEnvironment[keptEnvironmentId] || token);
      setRequestUseAccessToken(kept.useAccessToken);
      setRequestValues(kept.values);
      setRequestDocument(kept.document);
      setRequestHeaders(kept.headers);
      setRequestBody(requestBodyFromHistory(kept.body, requestBodyFromOperation(operation)));
      setAcceptIncomplete(kept.acceptIncomplete);
      setResponse(responsesByRequest.current.get(JSON.stringify([workspaceId, operation.operationId])) || null);
      return;
    }
    const fallbackBody = requestBodyFromOperation(operation);
    setRequestEnvironmentId(defaultEnvironmentId);
    setRequestToken(tokensByEnvironment[defaultEnvironmentId] || token);
    // The sample API needs no token, so a first send works without any setup.
    setRequestUseAccessToken(sampleActive ? false : preferences.useAccessTokenByDefault);
    const document = search.trim();
    setRequestDocument(document);
    setRequestValues(requestValuesFromDocument(
      document,
      requestBuilderParameters(operation, preferences.showHeaderParameters).map((parameter) => parameter.name),
    ));
    setRequestHeaders('');
    setRequestBody(fallbackBody);
    setAcceptIncomplete(preferences.acceptAllIncompleteContracts
      || preferences.acceptedIncompleteServices.includes(operation.serviceId || operation.serviceName));
    const requestKey = JSON.stringify([workspaceId, operation.operationId]);
    setResponse(preferences.requestHistory.restoreLastExecution
      ? responsesByRequest.current.get(requestKey) || null
      : null);
    rebaseline.current = true;
    graphqlBaselinePending.current = operation.protocol === 'graphql';
    if (!preferences.requestHistory.restoreLastExecution) return;
    try {
      let entry: RequestHistoryEntry | null = null;
      if (historyId) {
        const result = record(await desktop.getRequestHistory(historyId));
        entry = Object.keys(record(result.entry)).length
          ? record(result.entry) as unknown as RequestHistoryEntry
          : null;
      } else {
        const result = record(await desktop.listRequestHistory({
          workspaceId,
          operationId: operation.operationId,
          limit: 1,
          offset: 0,
        }));
        const latest = arrayOf<RequestHistoryEntry>(result.entries)[0];
        if (latest?.id) {
          const saved = record(await desktop.getRequestHistory(latest.id));
          entry = Object.keys(record(saved.entry)).length
            ? record(saved.entry) as unknown as RequestHistoryEntry
            : null;
        }
      }
      // A History entry that belongs to another API (for example another GraphQL field on the same address) is never shown here.
      if (entry && entry.operationId && entry.operationId !== operation.operationId) entry = null;
      if (!entry || sequence !== requestRestoreSequence.current) return;
      const savedDraft = entry.request?.draft;
      // The environment is restored from History only if the person has not picked one since this request was opened.
      const environmentPicked = requestEnvironmentPicked.current === sequence;
      if (savedDraft) {
        const restoredEnvironmentId = savedDraft.environmentId || defaultEnvironmentId;
        if (!environmentPicked) {
          setRequestEnvironmentId(restoredEnvironmentId);
          setRequestToken(tokensByEnvironment[restoredEnvironmentId] || '');
        }
        setRequestUseAccessToken(savedDraft.useAccessToken);
        setRequestValues(savedDraft.values || {});
        setRequestDocument(savedDraft.document || '');
        setRequestHeaders(savedDraft.headers || '');
        setRequestBody(requestBodyFromHistory(savedDraft.body, fallbackBody));
        setAcceptIncomplete(savedDraft.acceptIncomplete);
        rebaseline.current = true;
      } else if (entry.environmentName && !environmentPicked) {
        const matchedEnvironment = environments.find((item) => item.name === entry.environmentName);
        const restoredEnvironmentId = matchedEnvironment?.environmentId || matchedEnvironment?.id || defaultEnvironmentId;
        setRequestEnvironmentId(restoredEnvironmentId);
        setRequestToken(tokensByEnvironment[restoredEnvironmentId] || '');
      }
      if (entry.response) {
        const restoredResponse = { ...entry.response, historyId: entry.id, restored: true };
        responsesByRequest.current.set(requestKey, restoredResponse);
        if (sequence === requestRestoreSequence.current) setResponse(restoredResponse);
      }
    } catch (error) {
      if (sequence === requestRestoreSequence.current) {
        notify(`The last request could not be restored: ${errorMessage(error)}`, 'error');
      }
    }
  };

  const openRecentApi = async (recent: RecentApi) => {
    try {
      if (recent.workspaceId !== activeSnapshotId) {
        const selected = record(await desktop.selectSnapshot(recent.workspaceId));
        const problem = resultError(selected);
        if (problem) throw new Error(problem);
        const saved = record(selected.snapshot);
        if (typeof saved.text !== 'string' || typeof saved.name !== 'string') throw new Error('The snapshot is unavailable.');
        const parsed = parseSnapshot(saved.text);
        setSnapshot(parsed);
        setSnapshotName(saved.name);
        setActiveSnapshotId(String(saved.id || recent.workspaceId));
        setView('catalog');
        const operation = parsed.operations.find((item) => matchesRecent(item, recent));
        if (!operation) throw new Error('This API no longer exists in the snapshot.');
        await openOperation(operation, recent.historyId, String(saved.id || recent.workspaceId));
        return;
      }
      const operation = snapshot?.operations.find((item) => matchesRecent(item, recent));
      if (!operation) throw new Error('This API no longer exists in the snapshot.');
      await openOperation(operation, recent.historyId, recent.workspaceId);
    } catch (error) {
      notify(`Could not open recent API: ${errorMessage(error)}`, 'error');
    }
  };

  const hideRecentApi = async (key: string) => {
    const result = record(await desktop.hideRecentApi(key));
    const problem = resultError(result);
    if (problem) {
      notify(problem, 'error');
      return;
    }
    await refreshRecentApis();
  };

  const applyRequestDocument = async () => {
    if (!selectedOperation) return;
    const parameters = requestBuilderParameters(selectedOperation, preferences.showHeaderParameters);
    const parameterNames = parameters.map((parameter) => parameter.name);
    const localValues = requestValuesFromDocument(requestDocument, parameterNames);
    setRequestValues((current) => ({ ...current, ...localValues }));
    if (!requestDocument.trim()) {
      notify('Enter a request description before applying it.', 'info');
      return;
    }
    if (!aiAvailable || record(docsSettings.aiFeatures).requestPlanning !== true) {
      notify(Object.keys(localValues).length
        ? 'Request inputs recognized and filled. Review the values before sending.'
        : 'No values were recognized. Use a parameter name followed by its value, or enable AI request planning in Settings.', 'info');
      return;
    }
    const sequence = ++requestPlanningSequence.current;
    setRequestPlanningBusy(true);
    try {
      const detail = record(selectedOperation.definition);
      const operationDetail = record(detail.operation);
      const result = record(await desktop.fillFromDescription({
        description: requestDocument,
        operation: {
          method: selectedOperation.httpMethod,
          path: selectedOperation.pathTemplate,
          parameters,
          hasBody: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(selectedOperation.httpMethod),
          bodySchema: operationDetail.requestBody,
        },
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (sequence !== requestPlanningSequence.current) return;
      const planned = record(result.values);
      const plannedValues = {
        ...record(planned.path),
        ...record(planned.query),
        ...record(planned.headers),
      };
      setRequestValues((current) => ({
        ...current,
        ...localValues,
        ...Object.fromEntries(Object.entries(plannedValues).filter((entry) => typeof entry[1] === 'string')) as Record<string, string>,
      }));
      if (typeof planned.body === 'string') {
        setRequestBody((current) => current.mode === 'none'
          ? { ...requestBodyFromOperation(selectedOperation), value: planned.body as string }
          : { ...current, value: planned.body as string });
      }
      notify('Request suggestions applied. Review every value before sending.', 'success');
    } catch (error) {
      if (sequence !== requestPlanningSequence.current) return;
      notify(`AI planning was unavailable; recognized values were still applied. ${errorMessage(error)}`, 'info');
    } finally {
      if (sequence === requestPlanningSequence.current) setRequestPlanningBusy(false);
    }
  };

  const saveEnvironment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!environmentEditor) return;
    const form = new FormData(event.currentTarget);
    const input = {
      ...(environmentEditor.id ? { id: environmentEditor.id } : {}),
      name: String(form.get('name') || ''),
      baseUrl: String(form.get('baseUrl') || ''),
      production: form.get('production') === 'on',
      enabled: form.get('enabled') === 'on',
    };
    try {
      const result = await desktop.saveEnvironment(input);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setEnvironmentEditor(null);
      await refreshSettingsData();
      notify('Environment saved.', 'success');
    } catch (error) {
      notify(`Could not save environment: ${errorMessage(error)}`, 'error');
    }
  };

  const saveVariable = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!variableEditor) return;
    const form = new FormData(event.currentTarget);
    const input = {
      ...(variableEditor.id ? { id: variableEditor.id } : {}),
      name: String(form.get('name') || ''),
      value: String(form.get('value') || ''),
    };
    try {
      const result = await desktop.saveVariable(input);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setVariableEditor(null);
      await refreshSettingsData();
      notify('Variable saved.', 'success');
    } catch (error) {
      notify(`Could not save variable: ${errorMessage(error)}`, 'error');
    }
  };

  const savePreference = async (patch: Partial<Preferences>) => {
    const next = { ...preferences, ...patch };
    try {
      const result = await desktop.savePreferences(next);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setPreferences(next);
      if (next.textScale !== preferences.textScale) {
        const scaleResult = await desktop.setTextScale(next.textScale);
        const scaleProblem = resultError(scaleResult);
        if (scaleProblem) throw new Error(scaleProblem);
      }
      const chromeResult = await desktop.setWindowAppearance(next.mode);
      const chromeProblem = resultError(chromeResult);
      if (chromeProblem) throw new Error(chromeProblem);
    } catch (error) {
      notify(`Could not save settings: ${errorMessage(error)}`, 'error');
    }
  };

  const libraryRef = useRef(library); libraryRef.current = library;
  const environmentsRef = useRef(environments); environmentsRef.current = environments;
  const variablesRef = useRef(variables); variablesRef.current = variables;
  const customRequestsRef = useRef(customRequests); customRequestsRef.current = customRequests;
  // A removal that can be undone: the notice carries an Undo button, and Ctrl/Cmd+Z (outside text fields) does the same.
  const offerUndo = (message: string, undo: () => Promise<void>, redo: () => Promise<void>) => {
    undoState.current = recordUndo(undoState.current, { label: message, undo, redo });
    notify(message, 'success', { label: 'Undo', run: () => { void runUndo(); } });
  };
  const runUndo = async () => {
    const result = await undoLast(undoState.current);
    undoState.current = result.state;
    if (!result.label) { notify('Nothing to undo.', 'info'); return; }
    notify(result.ok ? 'Undone.' : 'That could not be undone.', result.ok ? 'success' : 'error', result.ok ? { label: 'Redo', run: () => { void runRedo(); } } : undefined);
  };
  const runRedo = async () => {
    const result = await redoLast(undoState.current);
    undoState.current = result.state;
    if (!result.label) { notify('Nothing to redo.', 'info'); return; }
    notify(result.ok ? 'Done again.' : 'That could not be redone.', result.ok ? 'success' : 'error');
  };
  const undoHandlers = useRef({ undo: runUndo, redo: runRedo });
  undoHandlers.current = { undo: runUndo, redo: runRedo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z' || isEditableTarget(event.target)) return;
      if (undoState.current.undo.length === 0 && undoState.current.redo.length === 0) return;
      event.preventDefault();
      void (event.shiftKey ? undoHandlers.current.redo() : undoHandlers.current.undo());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const deleteEnvironment = async (environment: Environment) => {
    if (!environment.id) return;
    try {
      const result = await desktop.deleteEnvironment(environment.id);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshSettingsData();
      const fields = { name: environment.name, baseUrl: environment.baseUrl, production: environment.production === true, enabled: environment.enabled !== false };
      offerUndo(`Environment "${environment.name}" removed.`, async () => { resultError(await desktop.saveEnvironment(fields)); await refreshSettingsData(); }, async () => {
        const current = environmentsRef.current.find((item) => item.name === fields.name && item.id);
        if (current?.id) { resultError(await desktop.deleteEnvironment(current.id)); await refreshSettingsData(); }
      });
    } catch (error) {
      notify(`Could not remove environment: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteVariable = async (variable: Variable) => {
    try {
      const result = await desktop.deleteVariable(variable.id);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshSettingsData();
      const fields = { name: variable.name, value: variable.value, byEnvironment: variable.byEnvironment };
      offerUndo(`Variable "${variable.name}" removed.`, async () => { resultError(await desktop.saveVariable(fields)); await refreshSettingsData(); }, async () => {
        const current = variablesRef.current.find((item) => item.name === fields.name);
        if (current) { resultError(await desktop.deleteVariable(current.id)); await refreshSettingsData(); }
      });
    } catch (error) {
      notify(`Could not remove variable: ${errorMessage(error)}`, 'error');
    }
  };

  const saveTokenType = async (config: TokenDraft) => {
    if (!tokenEditor) return;
    try {
      const result = record(await desktop.saveTokenType({ id: tokenEditor.id || undefined, config: { ...config, mode: 'request' } }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setTokenTypes(arrayOf<TokenType>(record(result).types));
      setTokenEditor(null);
      notify(tokenEditor.id ? 'Token type updated.' : 'Token type created.', 'success');
    } catch (error) {
      notify(`Could not save the token type: ${errorMessage(error)}`, 'error');
    }
  };

  const saveOAuthType = async (draft: OAuthDraft) => {
    if (!tokenEditor) return;
    try {
      const { name, environmentIds, ...oauth } = draft;
      const result = record(await desktop.saveTokenType({ id: tokenEditor.id || undefined, config: { mode: 'oauth', name, environmentIds, oauth } }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setTokenTypes(arrayOf<TokenType>(record(result).types));
      setTokenEditor(null);
      notify(tokenEditor.id ? 'Sign-in updated.' : 'Sign-in added.', 'success');
    } catch (error) {
      notify(`Could not save the sign-in: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteTokenType = async (token: TokenType) => {
    try {
      const result = record(await desktop.saveTokenType({ id: token.id, config: null }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setTokenTypes(arrayOf<TokenType>(record(result).types));
      notify('Token type removed.', 'success');
    } catch (error) {
      notify(`Could not remove the token type: ${errorMessage(error)}`, 'error');
    }
  };

  const saveScanRules = async () => {
    try {
      const rules = JSON.parse(scanRulesText);
      const result = record(await desktop.saveScanRules({ rules, presetId: scanPreset }));
      const problems = arrayOf<unknown>(record(result).problems).map(String);
      setScanRulesProblems(problems);
      const problem = resultError(result);
      if (problem) throw new Error(problems.length > 1 ? `${problems.length} problems, listed below the editor.` : problem);
      const saved = record(record(result).rules);
      setScanRulesText(JSON.stringify(saved, null, 2));
      scanRulesDirty.current = false;
      const view = readView(result);
      if (view) {
        setScanRulesView(view);
        const kind = saved.kind === 'graphql' ? 'graphql' : 'http';
        const choice = view.selection[kind];
        if (choice.presetId && choice.presetId !== 'custom') setScanPreset(choice.presetId);
      }
      notify(saved.kind === 'graphql' ? `GraphQL scan rules saved: ${String(saved.name || 'rule set')}. New scans use them.` : `Scan rules saved: ${String(saved.name || 'rule set')}.`, 'success');
    } catch (error) {
      notify(`Could not save scan rules: ${errorMessage(error)}`, 'error');
    }
  };

  const resetScanRules = async (presetId = 'spring') => {
    try {
      const view = readView(await desktop.getScanRules());
      if (!view) throw new Error('The scan rules could not be read.');
      setScanRulesView(view);
      setScanRulesProblems([]);
      const wanted = presetText(view, presetId) !== null ? presetId : 'spring';
      const text = presetText(view, wanted);
      if (text === null) throw new Error('The selected scan preset is unavailable.');
      const name = String([...view.presets, ...view.graphqlPresets].find((item) => item.id === wanted)?.rules.name || 'Preset');
      setScanRulesText(text);
      setScanPreset(wanted);
      scanRulesDirty.current = true;
      notify(`${name} loaded. Save to apply it.`, 'info');
    } catch (error) {
      notify(`Could not reset scan rules: ${errorMessage(error)}`, 'error');
    }
  };

  // After a scan: say which rules it used and, when the project looks like a different GraphQL stack than the chosen
  // rules, ask whether to load the better fit (and scan again) or, when the scan already used it, whether to keep it.
  const afterScanRules = async (report: unknown, rescan?: () => Promise<void>) => {
    const note = scanRulesNote(report);
    if (note) notify(note, 'info');
    for (const suggestion of suggestionsFrom(report)) {
      const prompt = suggestionPrompt(suggestion);
      const yes = await confirmAction({ ...prompt, tone: 'caution' });
      if (!yes) continue;
      try {
        const view = readView(await desktop.getScanRules());
        const preset = view?.graphqlPresets.find((item) => item.id === suggestion.presetId);
        if (!preset) throw new Error('That rule preset is not available.');
        const saved = record(await desktop.saveScanRules({ rules: preset.rules, presetId: suggestion.presetId }));
        const problem = resultError(saved);
        if (problem) throw new Error(problem);
        const next = readView(saved);
        if (next) setScanRulesView(next);
        scanRulesDirty.current = false;
        setScanRulesText(JSON.stringify(preset.rules, null, 2));
        setScanPreset(suggestion.presetId);
        notify(`GraphQL rules saved: ${suggestion.name}.`, 'success');
        if (!suggestion.applied && rescan) { await rescan(); return; }
      } catch (error) {
        notify(`Could not load the suggested rules: ${errorMessage(error)}`, 'error');
      }
    }
  };

  const changeConfirmation = async (environmentId: string, method: string, checked: boolean) => {
    const current = confirmations.find((row) => row.environmentId === environmentId);
    const currentMethods = record(current?.methods);
    const nextMethods = { ...currentMethods, [method]: checked };
    try {
      const result = await desktop.saveConfirmations({ environmentId, methods: nextMethods });
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setConfirmations(arrayOf<Record<string, unknown>>(record(result).environments));
      notify('Request confirmation settings updated.', 'success');
    } catch (error) {
      notify(`Could not update confirmation settings: ${errorMessage(error)}`, 'error');
    }
  };

  const saveAiSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const generateAfterScan = event.currentTarget.querySelector<HTMLInputElement>('input[name="generateAfterScan"]');
    const input = {
      provider: String(form.get('provider') || 'local'),
      baseUrl: String(form.get('baseUrl') || ''),
      model: String(form.get('model') || ''),
      chatModel: String(form.get('model') ?? docsSettings.chatModel ?? ''),
      embeddingModel: String(form.get('embeddingModel') ?? docsSettings.embeddingModel ?? ''),
      dailyTokenBudget: Math.max(0, Math.floor(Number(form.get('dailyTokenBudget') ?? docsSettings.dailyTokenBudget ?? 0) || 0)),
      instructions: String(form.get('instructions') ?? docsSettings.instructions ?? ''),
      afterScanInstructions: String(form.get('afterScanInstructions') ?? docsSettings.afterScanInstructions ?? ''),
      generateAfterScan: generateAfterScan ? generateAfterScan.checked : docsSettings.generateAfterScan !== false,
      aiFeatures: {
        search: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiSearch"]')?.checked
          ?? record(docsSettings.aiFeatures).search !== false,
        requestPlanning: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiRequestPlanning"]')?.checked
          ?? record(docsSettings.aiFeatures).requestPlanning !== false,
        documentation: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiDocumentation"]')?.checked
          ?? record(docsSettings.aiFeatures).documentation !== false,
      },
      requestPlanningInstructions: String(form.get('requestPlanningInstructions')
        ?? docsSettings.requestPlanningInstructions
        ?? ''),
    };
    setBusy(true);
    try {
      const result = record(await desktop.saveDocSettings(input));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (aiKey) {
        const keyResult = await desktop.setDocKey({ provider: input.provider, key: aiKey });
        const keyProblem = resultError(keyResult);
        if (keyProblem) throw new Error(keyProblem);
        setAiKey('');
      }
      const savedDocs = record(await desktop.getDocs());
      setDocsSettings(savedDocs);
      const status = record(await desktop.modelStatus());
      setAiAvailable(status.available === true);
      setAiStatus(status.available === true
        ? connectedText(String(status.model || ''), record(savedDocs.aiHealth))
        : String(status.reason || 'Model is not available.'));
      notify('AI settings saved for this session.', 'success');
    } catch (error) {
      notify(`Could not save AI settings: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const testAiConnection = async () => {
    setBusy(true);
    try {
      const status = record(await desktop.modelStatus());
      setAiAvailable(status.available === true);
      setAiStatus(status.available === true ? connectedText(String(status.model || ''), record(docsSettings.aiHealth)) : String(status.reason || 'Model is not available.'));
      notify(status.available === true ? 'AI provider is available.' : 'AI provider is not available.', status.available === true ? 'success' : 'info');
    } catch (error) {
      notify(`Could not check the AI provider: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const generateDocumentation = async (operations: Operation[]) => {
    if (operations.length === 0) {
      notify('Load a catalog before generating documentation.', 'info');
      return;
    }
    try {
      const result = record(await desktop.generateDocs({ operations }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setDocJob({ state: 'running', total: operations.length, done: 0, reason: String(result.reason || '') });
      setDocProgressVisible(true);
      notify(String(result.factualFallback
        ? 'AI is unavailable, so documentation is being created from the API contract.'
        : 'Documentation generation started.'), result.factualFallback ? 'info' : 'success');
    } catch (error) {
      notify(`Documentation could not be started: ${errorMessage(error)}`, 'error');
    }
  };

  const copyExternalPrompt = async (kind: 'source' | 'enrich') => {
    const prompt = record(docsSettings.externalPrompts)[kind];
    if (typeof prompt !== 'string' || !prompt) {
      notify('The external documentation prompt is unavailable.', 'error');
      return;
    }
    try {
      const definitions = snapshot?.customFieldDefinitions || [];
      const requestedFields = definitions.length
        ? `\n\nRequested custom fields: ${JSON.stringify(definitions)}.`
        : '\n\nSpecify any desired custom field keys and labels when supplying the source or catalog.';
      const rules = scanRulesText.trim();
      const scanInstructions = rules
        ? `\n\nScan rules used to identify APIs:\n\`\`\`json\n${rules}\n\`\`\``
        : '';
      await navigator.clipboard.writeText(`${prompt}${scanInstructions}${requestedFields}`);
      notify('Prompt and scan rules copied. Review source or catalog data before sharing it with an external tool.', 'success');
    } catch (error) {
      notify(`Could not copy the prompt: ${errorMessage(error)}`, 'error');
    }
  };

  const exportSnapshot = async (selection: Record<string, unknown>): Promise<boolean> => {
    try {
      const result = record(await desktop.exportCatalog(selection));
      if (result.cancelled === true) return false;
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true) throw new Error('The catalog could not be exported.');
      notify('Snapshot exported. Review it before sharing.', 'success');
      return true;
    } catch (error) {
      notify(`Could not export the snapshot: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const saveCustomFields = async (
    definitions: CustomFieldDefinition[],
    apiFieldDefinitions: ApiFieldDefinition[] = snapshot ? apiFieldsFor(snapshot) : [],
    changed?: { id: string; values: Record<string, string> },
  ): Promise<boolean> => {
    if (!snapshot) return false;
    const keys = new Set(definitions.map((field) => field.key));
    const values = Object.fromEntries(snapshot.operations.map((operation) => {
      const current = changed?.id === operation.operationId ? changed.values : operation.customFields || {};
      return [operation.operationId, Object.fromEntries(Object.entries(current).filter(([key]) => keys.has(key)))];
    }));
    try {
      const result = record(await desktop.saveSnapshotCustomFields({ definitions, values, apiFieldDefinitions }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true || typeof result.text !== 'string') throw new Error('The snapshot could not be updated.');
      const updated = parseSnapshot(result.text);
      setSnapshot(updated);
      setSelectedOperation((current) => current ? updated.operations.find((operation) => operation.operationId === current.operationId) || current : null);
      notify('API field configuration saved.', 'success');
      return true;
    } catch (error) {
      notify(`Could not save API fields: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const generateGlobalToken = async () => {
    const tokenType = tokenTypes.find((item) => item.id === globalTokenTypeId);
    if (!tokenType || !activeEnvironment) {
      setGlobalTokenStatus('Choose an environment and token type first.');
      return;
    }
    if (bindingMismatch(tokenType, tokenEnvironmentKey) && !bindingOverrides.includes(bindingKey(tokenType.id, tokenEnvironmentKey))) {
      setBindingPrompt({ typeName: tokenType.name, environmentName: activeEnvironment.name, proceed: () => { allowBinding(tokenType.id, tokenEnvironmentKey); window.setTimeout(() => { void generateGlobalTokenRef.current(); }, 0); } });
      return;
    }
    setGlobalTokenBusy(true);
    setGlobalTokenStatus('Generating token…');
    try {
      const result = record(await desktop.fetchToken({
        tokenTypeId: globalTokenTypeId,
        environmentId: activeEnvironment.environmentId || activeEnvironment.id,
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
        confirmInsecure: tokenType.mode === 'oauth'
          ? Boolean(insecureOAuthAddress(tokenType)) && await confirmAction(insecureTokenRequest(insecureOAuthAddress(tokenType)))
          : tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && await confirmAction(insecureTokenRequest(tokenType.url)),
        acceptIncomplete: false,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (typeof result.token !== 'string') throw new Error('The token response did not contain an access token.');
      setToken(result.token);
      setTokenExpiryByEnvironment((current) => {
        const { [tokenEnvironmentKey]: _previous, ...rest } = current;
        return typeof result.expiresAt === 'number' ? { ...rest, [tokenEnvironmentKey]: result.expiresAt } : rest;
      });
      setGlobalTokenStatus(`Token ready for ${activeEnvironment.name}. It will be reused for every API in this environment.`);
      notify(`Access token generated for ${activeEnvironment.name}.`, 'success');
    } catch (error) {
      setGlobalTokenStatus(errorMessage(error));
      notify(`The access token could not be generated: ${errorMessage(error)}`, 'error');
    } finally {
      setGlobalTokenBusy(false);
    }
  };

  const generateGlobalTokenRef = useRef<() => Promise<void>>(async () => undefined);
  generateGlobalTokenRef.current = generateGlobalToken;

  const copyGlobalToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      if (clearClipboard) {
        const copied = token;
        // Clear only if the clipboard still holds this token, so unrelated content is never wiped.
        window.setTimeout(() => {
          void navigator.clipboard.readText().then((current) => (current === copied ? navigator.clipboard.writeText('') : undefined)).catch(() => undefined);
        }, 30000);
      }
      setGlobalTokenStatus(`Copied — the access token for ${activeEnvironment?.name || 'this environment'} is on your clipboard.`);
      notify('Access token copied.', 'success');
    } catch (error) {
      setGlobalTokenStatus(`Could not copy the token: ${errorMessage(error)}`);
      notify('The access token could not be copied.', 'error');
    }
  };

  const showScanDocumentationStatus = async (raw: unknown) => {
    const documentation = record(raw);
    const job = record(await desktop.getDocJob());
    setDocJob(job);
    setDocProgressVisible(documentation.status !== 'skipped' && Number(job.total || documentation.total || 0) > 0);
    if (documentation.status === 'started') {
      notify(documentation.factualFallback === true
        ? `Scan complete. Writing factual documentation for ${String(documentation.total)} APIs.`
        : `Scan complete. Writing documentation for ${String(documentation.total)} APIs.`, 'success');
    } else if (documentation.status === 'busy') {
      notify('Scan complete. Documentation is already running in the background.', 'info');
    } else if (documentation.status === 'done') {
      notify(String(documentation.reason || 'Scan complete. Documentation is up to date.'), 'success');
    } else if (documentation.status === 'skipped') {
      notify(`Scan complete. Documentation paused: ${String(documentation.reason || 'automatic generation is disabled.')}`, 'info');
    }
  };

  const saveCustomRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const auth = String(form.get('auth') || 'none');
    const request = {
      name: String(form.get('name') || ''),
      method: String(form.get('method') || 'GET'),
      url: String(form.get('url') || ''),
      auth,
      query: [],
      headers: parseCustomRequestHeaders(customRequestHeaders).filter((header) =>
        auth !== 'bearer' || header.key.toLowerCase() !== 'authorization'),
      body: customRequestDraft.body,
    };
    try {
      const result = record(await desktop.saveCustomRequest({ id: customRequestId, request }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      setCustomRequestEditor(false);
      setCustomRequestId('');
      notify(customRequestId ? 'Saved request updated.' : 'Request saved.', 'success');
    } catch (error) {
      notify(`Could not save custom request: ${errorMessage(error)}`, 'error');
    }
  };

  const editCustomRequest = (item: Record<string, unknown>) => {
    setCustomRequestId(String(item.id || ''));
    setCustomRequestDraft({
      name: String(item.name || ''),
      method: String(item.method || 'GET'),
      url: String(item.url || ''),
      auth: String(item.auth || 'none'),
      body: legacyRequestBody(item.body, customRequestContentType(item.headers)),
    });
    setCustomRequestHeaders(customRequestHeaderText(item.headers));
    const environmentId = activeEnvironmentId || String(environments[0]?.environmentId || environments[0]?.id || '');
    setCustomRequestEnvironmentId(environmentId);
    setCustomRequestToken(tokensByEnvironment[environmentId] || '');
    setCustomRequestTokenTypeId('');
    setCustomRequestTokenStatus('');
    setCustomRequestTestResult(null);
    setCustomRequestConfirmation('');
    setCustomRequestConfirmationRequired(false);
    setCustomRequestMode('form');
    setCustomRequestEditor(true);
  };

  const generateCustomRequestToken = async () => {
    const tokenType = tokenTypes.find((item) => item.id === customRequestTokenTypeId);
    const environment = environments.find((item) =>
      (item.environmentId || item.id) === customRequestEnvironmentId);
    if (!tokenType || !environment) {
      setCustomRequestTokenStatus('Choose an environment and token type first.');
      return;
    }
    setCustomRequestTokenBusy(true);
    setCustomRequestTokenStatus('');
    try {
      const result = record(await desktop.fetchToken({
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
        bearer: customRequestToken,
        confirmWrite: true,
        confirmInsecure: tokenType.mode === 'oauth'
          ? Boolean(insecureOAuthAddress(tokenType)) && await confirmAction(insecureTokenRequest(insecureOAuthAddress(tokenType)))
          : tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && await confirmAction(insecureTokenRequest(tokenType.url)),
        acceptIncomplete: false,
      }));
      if (result.ok !== true) {
        setCustomRequestTokenStatus(arrayOf<string>(result.problems)[0] || 'The token could not be generated.');
      } else if (typeof result.token === 'string') {
        setCustomRequestToken(result.token);
        setCustomRequestTokenStatus(`Token generated successfully · ${String(result.tokenLength || result.token.length)} characters`);
      }
    } catch (error) {
      setCustomRequestTokenStatus(errorMessage(error));
    } finally {
      setCustomRequestTokenBusy(false);
    }
  };

  const testCustomRequest = async (form: HTMLFormElement) => {
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const method = String(data.get('method') || 'GET').toUpperCase();
    const rawUrl = String(data.get('url') || '').trim();
    const auth = String(data.get('auth') || 'none');
    const environment = environments.find((item) =>
      (item.environmentId || item.id) === customRequestEnvironmentId);
    if (!environment) {
      setCustomRequestTestResult({ ok: false, problems: ['Choose an enabled environment.'] });
      return;
    }
    if (auth === 'bearer' && !customRequestToken.trim()) {
      setCustomRequestTestResult({ ok: false, problems: ['Paste or generate an access token before testing.'] });
      return;
    }
    let url = rawUrl;
    try {
      url = new URL(rawUrl, `${environment.baseUrl.replace(/\/+$/, '')}/`).toString();
    } catch {
      setCustomRequestTestResult({ ok: false, problems: ['The request address is not valid.'] });
      return;
    }
    const headers: Record<string, string> = {};
    for (const header of parseCustomRequestHeaders(customRequestHeaders)) {
      if (auth === 'bearer' && header.key.toLowerCase() === 'authorization') continue;
      headers[header.key] = header.value;
    }
    const environmentName = environment.name;
    const environmentId = environment.environmentId || environment.id || '';
    setCustomRequestTestBusy(true);
    try {
      const confirmation = await desktop.confirmationRequired({ environmentName, method });
      const needsConfirmation = confirmation.required === true;
      setCustomRequestConfirmationRequired(needsConfirmation);
      if (needsConfirmation && customRequestConfirmation !== environmentName) {
        setCustomRequestTestResult({ ok: false, problems: [`Type "${environmentName}" to confirm this test request.`] });
        return;
      }
      const requestBody = customRequestDraft.body;
      const sensitive = auth === 'bearer'
        || Object.keys(headers).some((name) => /authorization|cookie|token|key|secret/i.test(name))
        || /token|password|secret|api.?key/i.test(requestBodyText(requestBody));
      const insecure = url.startsWith('http:') && sensitive
        && !(await confirmAction(insecureRequest(url, environmentName)));
      if (insecure) return;
      const result = record(await desktop.runRequest({
        method,
        url,
        headers,
        body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? requestBody : emptyRequestBody(),
        environmentId,
        environmentName,
        confirmEnvironment: needsConfirmation ? customRequestConfirmation : '',
        confirmWrite: false,
        acceptIncomplete: false,
        token: auth === 'bearer' ? customRequestToken.trim() : '',
        noAuth: auth !== 'bearer',
        operation: {
          operationId: customRequestId || `custom:${Date.now()}`,
          serviceId: 'custom-requests',
          serviceName: 'Saved requests',
          contractVersion: '',
          httpMethod: method,
          pathTemplate: new URL(url).pathname,
          summary: String(data.get('name') || 'Custom request'),
          schemaComplete: true,
        },
        confirmInsecure: true,
      }));
      setCustomRequestTestResult(result);
      const problem = resultError(result);
      const status = typeof result.status === 'number' ? `HTTP ${result.status}` : 'request';
      notify(problem || (requestResultFailed(result)
        ? `Test failed with ${status}. Edit the fields and test again.`
        : `Test completed with ${status}.`), requestResultFailed(result) ? 'error' : 'success');
    } catch (error) {
      setCustomRequestTestResult({ ok: false, problems: [`The request could not be tested: ${errorMessage(error)}`] });
    } finally {
      setCustomRequestTestBusy(false);
    }
  };

  const duplicateCustomRequest = async (item: Record<string, unknown>) => {
    try {
      const result = record(await desktop.saveCustomRequest({
        request: { ...item, name: `${String(item.name || 'Request')} copy` },
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      notify('Saved request duplicated.', 'success');
    } catch (error) {
      notify(`Could not duplicate the request: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteCustomRequest = async (item: Record<string, unknown>) => {
    try {
      const result = record(await desktop.deleteCustomRequest(String(item.id || '')));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      const { id: _gone, ...fields } = item;
      offerUndo(`Saved request "${String(item.name || 'Request')}" deleted.`, async () => {
        const back = record(await desktop.saveCustomRequest({ request: fields }));
        const issue = resultError(back);
        if (issue) throw new Error(issue);
        setCustomRequests(arrayOf<Record<string, unknown>>(back.requests));
      }, async () => {
        const current = customRequestsRef.current.find((entry) => entry.name === fields.name && entry.url === fields.url);
        if (!current) return;
        const again = record(await desktop.deleteCustomRequest(String(current.id || '')));
        setCustomRequests(arrayOf<Record<string, unknown>>(again.requests));
      });
      return true;
    } catch (error) {
      notify(`Could not delete the request: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const commandResults = useMemo(() => {
    const query = commandQuery.trim().toLowerCase();
    const commandRows: Array<{ label: string; action: () => void; keys?: string }> = commandList
      .filter((command) => command.id !== 'palette.toggle' && command.id !== 'snapshot.remove' && command.id !== 'window.close'
        && !(command.id === 'request.send' && !selectedOperation) && !(command.id === 'chat.toggle' && !chatEnabled))
      .map((command) => ({ label: command.label, keys: command.keys, action: () => { setCommandOpen(false); runCommandRef.current(command.id); } }));
    const rows: Array<{ label: string; action: () => void; keys?: string }> = [
      ...(['Home', 'Catalog', 'Library', 'Settings'] as const).map((label) => ({ label, action: () => {
        setView(label === 'Home' ? 'home' : label === 'Catalog' ? 'catalog' : label === 'Library' ? 'collections' : 'settings');
        setCommandOpen(false);
      } })),
      ...environments.map((environment) => ({ label: `Switch environment · ${environment.name}`, action: () => {
        setActiveEnvironmentId(environment.id || environment.environmentId || '');
        setCommandOpen(false);
      } })),
      ...(snapshot?.operations || []).slice(0, 100).map((operation) => ({
        label: `${operation.httpMethod} ${operation.pathTemplate} · ${operation.serviceName}`,
        action: () => {
          setView('catalog');
          openOperation(operation);
          setCommandOpen(false);
        },
      })),
    ];
    const settingRows: Array<{ label: string; action: () => void; keys?: string }> = query.length >= 2
      ? searchSettings(query, undefined, 5).map((result) => ({ label: `Setting › ${result.entry.label}`, action: () => { openSettingEntry(result.entry); setCommandOpen(false); } }))
      : [];
    return query ? [...[...commandRows, ...rows].filter((row) => row.label.toLowerCase().includes(query)).slice(0, 8), ...settingRows].slice(0, 12) : rows.slice(0, 12);
  }, [chatEnabled, commandList, commandQuery, environments, selectedOperation, snapshot]);

  const currentServiceName = snapshot?.services.find((service) => service.serviceId === selectedService)?.name || 'All services';
  const isFavourite = selectedOperation && library.favourites.some((favourite) =>
    sameLibraryItem(favourite, libraryItem(selectedOperation)));
  const startWorkspaceResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = workspaceWidth;
    const direction = workspaceSide === 'left' ? 1 : -1;
    const move = (moveEvent: PointerEvent) => {
      setWorkspaceWidth(Math.max(180, Math.min(420, startWidth + (moveEvent.clientX - startX) * direction)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  if (loading) {
    return <main className="loading-screen" aria-live="polite"><span className="brand-mark" aria-hidden="true" /><p>Preparing your workspace…</p></main>;
  }

  // "Open in Request Builder" from the chat: the step's API, its stored inputs and its stored response. Nothing is sent.
  const openChatStep = async (step: StoredStep) => {
    const operation = snapshot?.operations.find((item) => item.operationId === step.operationId);
    if (!operation) { notify('That API is no longer in the open snapshot.', 'error'); return; }
    await openOperation(operation);
    setRequestValues(Object.fromEntries(Object.entries(step.inputs || {}).map(([name, value]) => [name, String(value ?? '')])));
    if (step.response) setResponse({ ok: step.response.status !== null, status: step.response.status, headers: step.response.headers, body: step.response.body, problems: step.response.problems, resultClass: step.resultClass });
  };

  return (
    <div className="app-frame">
      <FullTextPreview />
      <ConfirmHost />
      {bulkClose && (
        <Dialog title={`Close ${bulkClose.label}?`} detail={`${bulkClose.unsent} of ${bulkClose.ids.length} ${bulkClose.ids.length === 1 ? 'tab has' : 'tabs have'} edits you have not sent. Closing them loses those edits. The saved requests are not changed.`} variant="sheet" tone="destructive" className="confirm-dialog" onClose={() => setBulkClose(null)}>
          <div className="dialog-actions confirm-actions">
            <Button type="button" data-autofocus="" onClick={() => setBulkClose(null)}>Cancel</Button>
            <Button type="button" onClick={() => { const keep = new Set(tabsRef.current.tabs.filter((item) => item.dirty).map((item) => item.id)); closeTabsNow(bulkClose.ids.filter((id) => !keep.has(id))); setBulkClose(null); }}>Close only tabs without edits</Button>
            <Button type="button" variant="primary" onClick={() => { closeTabsNow(bulkClose.ids); setBulkClose(null); }}>Close all anyway</Button>
          </div>
        </Dialog>
      )}
      {help && (
        <HelpPanel
          initialQuery={help.query} initialCode={help.code} onClose={() => setHelp(null)}
          onOpenSetting={(section, id) => { openSettings(asSettingsSection(section)); setFocusSetting({ id, nonce: Date.now() }); }}
          onReplayTour={() => { clearTour(); setTour(emptyTour); setHelp(null); if (sampleActive) setView('catalog'); else void startSample(); }}
        />
      )}
      <header className="topbar">
        <button className="brand no-drag" type="button" onClick={() => setView('home')} aria-label="Reqzen home">
          <span className="brand-mark" aria-hidden="true" /><span>Reqzen</span>
        </button>
        {showProfileChip(profiles) && profiles && (
          <ProfileChip state={profiles} onNotify={(message) => notify(message, 'info')} onManage={() => { openSettings('data'); setFocusSetting({ id: 'data.profiles', nonce: Date.now() }); }} />
        )}
        <div className="toolbar-search no-drag">
          <span aria-hidden="true"><Icon name="search" /></span>
          <input
            ref={searchRef}
            aria-label="Search APIs"
            placeholder="Search APIs, services…"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setView('catalog'); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (filteredOperations[0]) openOperation(filteredOperations[0]);
                else if (aiAvailable) void runAiSearch();
              }
            }}
          />
          {search.trim() && (
            <button
              className={`ai-search-chip ${aiSearchIds.length ? 'active' : ''}`}
              type="button"
              title={aiAvailable ? 'Search with the configured AI model' : 'Configure an AI model to use AI search'}
              disabled={!aiAvailable || aiSearchBusy}
              onClick={() => { void runAiSearch(); }}
            >
              {aiSearchBusy ? 'AI…' : 'AI'}
            </button>
          )}
          <button type="button" className="key-hint" onClick={() => setCommandOpen(true)} aria-label={`Open command palette (${shortcut(platform, preferences.shortcuts.command)})`}>
            {shortcut(platform, preferences.shortcuts.command)}
          </button>
        </div>
        <div className="topbar-actions no-drag">
          <ContextBar
            projectName={snapshotName}
            environments={environments}
            activeEnvironmentId={activeEnvironmentId}
            onEnvironment={switchEnvironment}
            state={tokenState}
            open={accessTokenOpen}
            onToggle={setAccessTokenOpen}
          >
            <TokenPopover
              environments={environments}
              activeEnvironmentId={activeEnvironmentId}
              activeEnvironmentName={activeEnvironment?.name || ''}
              onEnvironment={(id) => { switchEnvironment(id); setGlobalTokenStatus(''); }}
              tokenTypes={tokenTypes}
              tokenTypeId={globalTokenTypeId}
              onTokenType={setGlobalTokenTypeId}
              token={token}
              onToken={(value) => { setToken(value); setTokenExpiryByEnvironment((current) => { const { [tokenEnvironmentKey]: _removed, ...rest } = current; return rest; }); }}
              state={tokenState}
              bindingText={bindingLabel(selectedGlobalTokenType, environmentNames)}
              mismatch={globalBindingMismatch}
              mismatchAllowed={globalBindingAllowed}
              tokenTypeName={selectedGlobalTokenType?.name || ''}
              onUseAnyway={() => allowBinding(globalTokenTypeId, tokenEnvironmentKey)}
              busy={globalTokenBusy}
              status={globalTokenStatus}
              onDismissStatus={() => setGlobalTokenStatus('')}
              onGenerate={() => { void generateGlobalToken(); }}
              onCopy={() => { void copyGlobalToken(); }}
              copied={globalTokenStatus.startsWith('Copied')}
              clearClipboard={clearClipboard}
              onClearClipboard={setClearClipboard}
              onClear={() => { setToken(''); setTokenExpiryByEnvironment((current) => { const { [tokenEnvironmentKey]: _removed, ...rest } = current; return rest; }); }}
              onClose={() => setAccessTokenOpen(false)}
            />
          </ContextBar>
          {agentsEnabled && (
            <button className="icon-button agents-toggle" type="button" title="Agents" onClick={() => setAgentsOpen(true)}>
              <span aria-hidden="true"><Icon name="bot" /></span><span className="sr-only">Agents{agentsPending > 0 ? `, ${agentsPending} waiting` : ''}</span>
              {agentsPending > 0 && <span className="agent-badge" aria-hidden="true">{agentsPending}</span>}
            </button>
          )}
          {streamsEnabled && (
            <button className="icon-button streams-toggle" type="button" title="Streams" onClick={() => setStreamsOpen(true)}>
              <span aria-hidden="true"><Icon name="stream" /></span><span className="sr-only">Streams</span>
            </button>
          )}
          {readinessEnabled && (
            <button className="icon-button readiness-toggle" type="button" title="Agent readiness" onClick={() => setReadinessOpen(true)}>
              <span aria-hidden="true"><Icon name="chart" /></span><span className="sr-only">Agent readiness</span>
            </button>
          )}
          {chatEnabled && (
            <button className={`icon-button chat-toggle ${chatOpen ? 'active' : ''}`} type="button" aria-pressed={chatOpen} title={`Chat (${platform === 'mac' ? '⌘' : 'Ctrl+'}J)`} onClick={() => setChatOpen((open) => !open)}>
              <span aria-hidden="true"><Icon name="chat" /></span><span className="sr-only">Chat</span>
            </button>
          )}
          <button className="icon-button" type="button" title={`Settings (${shortcut(platform, preferences.shortcuts.settings)})`} onClick={() => openSettings()}>
            <span aria-hidden="true"><Icon name="settings" /></span><span className="sr-only">Settings</span>
          </button>
          <div className="overflow-anchor" ref={overflowRef}>
            <button className="avatar-button" type="button" title="More actions" aria-label="More actions" aria-expanded={overflowOpen} onClick={() => setOverflowOpen((open) => !open)}>•••</button>
            {overflowOpen && <div className="overflow-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setCommandOpen(true); }}>Command palette <kbd>{shortcut(platform, preferences.shortcuts.command)}</kbd></button>
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); void openSnapshot(); }}>Open snapshot…</button>
              {snapshot && <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setSnapshotRemoveId(activeSnapshotId || null); }}>Remove active snapshot…</button>}
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); void beginLocalScan(); }}>Scan local project…</button>
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setCustomRequestEditor(true); }}>New request</button>
              <div className="overflow-divider" />
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); openSettings(); }}>Settings</button>
            </div>}
          </div>
        </div>
      </header>
      {restoredNotice && !selectedOperation && (
        <div className="restore-banner" role="status">
          <span>Restored {restoredNotice.tabs} open {restoredNotice.tabs === 1 ? 'request' : 'requests'}{restoredNotice.unsent ? `, ${restoredNotice.unsent} with edits you had not sent` : ''}.</span>
          <span className="button-row">
            <button type="button" className="text-button" onClick={reopenRestored}>Reopen</button>
            <button type="button" className="text-button" onClick={() => setRestoredNotice(null)}>Dismiss</button>
          </span>
        </div>
      )}
      <div className={`workspace workspace-${workspaceSide} ${workspaceCollapsed ? 'workspace-collapsed' : ''}`} style={{ '--workspace-width': `${workspaceWidth}px` } as CSSProperties}>
        {view !== 'home' && (
          <aside className="sidebar" aria-label="Main navigation">
            <div className="sidebar-group">
              <p className="sidebar-label"><span>Workspace</span><span className="sidebar-controls"><button type="button" aria-label={`Move workspace to ${workspaceSide === 'left' ? 'right' : 'left'}`} onClick={() => setWorkspaceSide((side) => side === 'left' ? 'right' : 'left')}><Icon name="swap" /></button><button type="button" aria-label="Collapse workspace" onClick={() => setWorkspaceCollapsed(true)}><Icon name="chevron-left" /></button></span></p>
              <NavButton active={false} onClick={() => setView('home')} icon="home">Home</NavButton>
              <NavButton active={view === 'catalog'} onClick={() => setView('catalog')} icon="catalog">Catalog</NavButton>
              <NavButton active={view === 'collections'} onClick={() => { setLibraryTab('collections'); setView('collections'); }} icon="library">Library</NavButton>
            </div>
            <div className="sidebar-group snapshot-group">
              <p className="sidebar-label">Sources <span>{workspaceSnapshots.length}</span></p>
              {workspaceSnapshots.map((item) => (
                <div className={`snapshot-source ${item.id === activeSnapshotId ? 'active' : ''}`} key={item.id}>
                  <button type="button" className="snapshot-source-main" onClick={() => { void selectSnapshot(item.id); }} onDoubleClick={() => setSourceRename({ id: item.id, name: item.name, problem: '' })} title={item.name}>
                    <span className="service-bullet"><Icon name="catalog" /></span><span><strong>{item.name}</strong><small>{item.operationCount} APIs</small></span>
                  </button>
                  <span className="snapshot-source-actions">
                    <button type="button" className="snapshot-source-rename" aria-label={`Rename ${item.name}`} title="Rename" onClick={() => setSourceRename({ id: item.id, name: item.name, problem: '' })}><Icon name="edit" /></button>
                    <button type="button" className="snapshot-source-remove" aria-label={`Remove ${item.name}`} title="Remove" onClick={() => setSnapshotRemoveId(item.id)}><Icon name="close" /></button>
                  </span>
                </div>
              ))}
              <button type="button" className="sidebar-add-source" onClick={() => { void openSnapshot(); }}><Icon name="plus" /> Add snapshot</button>
              {workspaceSnapshots.length > 1 && <button type="button" className="sidebar-add-source" onClick={() => setSnapshotMergeOpen(true)}><Icon name="merge" /> Merge snapshots</button>}
            </div>
            <div className="sidebar-group">
              <p className="sidebar-label">
                <button type="button" className="sidebar-section-toggle" aria-expanded={!preferences.sidebar.favouritesCollapsed} onClick={() => { void savePreference({ sidebar: { ...preferences.sidebar, favouritesCollapsed: !preferences.sidebar.favouritesCollapsed } }); }}>
                  <span><Icon name={preferences.sidebar.favouritesCollapsed ? 'chevron-right' : 'chevron-down'} /></span> Favorite APIs
                </button>
                {library.favourites.length > 0 && <button type="button" onClick={() => { setLibraryTab('favorites'); setView('collections'); }}>View all</button>}
              </p>
              {!preferences.sidebar.favouritesCollapsed && (library.favourites.length ? library.favourites.slice(0, 5).map((item) => {
                const operation = snapshot?.operations.find((row) => sameLibraryItem(libraryItem(row), item));
                return (
                  <div className="sidebar-favourite-row" key={libraryItemKey(item)}>
                    <button className="sidebar-favourite" type="button" onClick={() => operation && openOperation(operation)}>
                      <MethodBadge method={item.httpMethod} /><span>{libraryItemLabel(item)}</span>
                    </button>
                    <button className="sidebar-favourite-remove" type="button" aria-label={`Remove ${libraryItemLabel(item)} from Favorites`} title="Remove from Favorites" onClick={() => { void removeFavouriteItem(item); }}><Icon name="close" /></button>
                  </div>
                );
              }) : <p className="sidebar-empty">Favorite APIs to keep them close.</p>)}
            </div>
            <div className="sidebar-group sidebar-recent-group">
              <p className="sidebar-label">
                <button type="button" className="sidebar-section-toggle" aria-expanded={!preferences.sidebar.recentCollapsed} onClick={() => { void savePreference({ sidebar: { ...preferences.sidebar, recentCollapsed: !preferences.sidebar.recentCollapsed } }); }}>
                  <span><Icon name={preferences.sidebar.recentCollapsed ? 'chevron-right' : 'chevron-down'} /></span> Recent APIs
                </button>
                {recentApis.length > 0 && <button type="button" onClick={() => { setLibraryTab('recent'); setView('collections'); }}>View all</button>}
              </p>
              {!preferences.sidebar.recentCollapsed && (recentApis.length ? recentApis.slice(0, 5).map((item) => (
                <div className="sidebar-favourite-row" key={item.key}>
                  <button className="sidebar-favourite" type="button" disabled={!item.available} onClick={() => { void openRecentApi(item); }} title={`${item.snapshotName} · ${item.status === null ? item.outcome : `HTTP ${item.status}`}`}>
                    <MethodBadge method={item.operation.method} /><span>{libraryItemLabel(item.operation)}</span>
                  </button>
                  <button className="sidebar-favourite-remove" type="button" aria-label={`Remove ${libraryItemLabel(item.operation)} from Recent APIs`} onClick={() => { void hideRecentApi(item.key); }}><Icon name="close" /></button>
                </div>
              )) : <p className="sidebar-empty">Executed APIs will appear here.</p>)}
            </div>
            <div className="sidebar-bottom">
              <NavButton active={view === 'settings'} onClick={() => openSettings()} icon="settings">Settings</NavButton>
              <button className="sidebar-help" type="button" onClick={() => setShortcutsOpen(true)}>
                <span className="help-dot">?</span> Keyboard shortcuts
              </button>
            </div>
          </aside>
        )}
        {view !== 'home' && workspaceCollapsed && <button className="workspace-expand" type="button" aria-label="Expand workspace" onClick={() => setWorkspaceCollapsed(false)}><Icon name="chevron-right" /></button>}
        {view !== 'home' && !workspaceCollapsed && <div className="panel-resizer workspace-resizer" role="separator" aria-label="Resize workspace" aria-orientation="vertical" onPointerDown={startWorkspaceResize} />}

        <main ref={mainRef} className={`main-content ${view === 'home' ? 'main-home' : ''}`}>
          {view === 'home' && (
            <Welcome
              busy={busy}
              onOpenSnapshot={() => { void openSnapshot(); }}
              onLocalScan={() => { void beginLocalScan(); }}
              onGithubScan={openGithubScan}
              onNewRequest={() => setCustomRequestEditor(true)}
              onSettings={() => openSettings()}
              onContinue={() => setView('catalog')}
              recentName={snapshotName}
              recentSummary={recentDetail.summary}
              recentActivity={recentDetail.activity}
              hasSnapshot={!!snapshot}
              chatAvailable={chatEnabled}
              checklist={checklist}
              onChecklistDismiss={() => setChecklist((current) => dismissChecklist(current))}
              onDiscoveredScan={(projects) => { void scanLocalProjects(projects); }}
              onPath={markPath}
              onOpenChat={() => setChatOpen(true)}
              homeChats={homeChats}
              homeFlows={homeFlows}
              shortcuts={[{ keys: platform === 'mac' ? '⌘ K' : 'Ctrl K', label: 'Command palette' }, ...(chatEnabled ? [{ keys: platform === 'mac' ? '⌘ J' : 'Ctrl J', label: 'Chat' }] : [])]}
              samplePresent={sampleState.present}
              onSampleStart={() => { void startSample(); }}
              onSampleRemove={() => { void removeSample(); }}
              onAsk={(action) => {
                markPath('ask');
                if (action.type === 'chat') { setChatDraft(action.text); setChatOpen(true); }
                else if (action.type === 'curl') { pendingCurl.current = action.text; setCustomRequestEditor(true); }
              }}
            />
          )}
          {view === 'catalog' && snapshot && (
            <Catalog
              operations={filteredOperations}
              services={snapshot.services}
              selectedService={selectedService}
              serviceName={currentServiceName}
              onSelectService={setSelectedService}
              onOpenOperation={openOperation}
              onHideOperation={(operation) => { void hideOperation(operation); }}
              onNewRequest={() => setCustomRequestEditor(true)}
              apiFields={apiFieldsFor(snapshot)}
              onReorderFields={(fields) => {
                const definitions = fields.filter((field) => field.kind === 'custom').map((field) => ({
                  key: field.key,
                  label: field.label,
                  visible: field.visible,
                }));
                return saveCustomFields(definitions, fields);
              }}
              onConfigureFields={() => setCustomFieldEditorOpen(true)}
              onExportSnapshot={() => setShareSnapshotOpen(true)}
              snapshotName={snapshotName}
              aiIds={aiSearchIds}
              aiMessage={aiSearchMessage}
              aiSearching={aiSearchBusy}
              search={search}
              onSearch={setSearch}
              onAiSearch={() => {
                if (filteredOperations[0]) openOperation(filteredOperations[0]);
                else if (aiAvailable && record(docsSettings.aiFeatures).search === true) void runAiSearch();
              }}
              columnWidths={preferences.columnWidths}
              onColumnWidths={(widths) => { void savePreference({ columnWidths: widths }); }}
            />
          )}
          {view === 'catalog' && !snapshot && (
            <div className="empty-panel">
              <span className="empty-icon"><Icon name="search" /></span><h1>Your API catalog starts here</h1>
              <p>Scan a project or open a snapshot to explore and prepare API requests.</p>
              <div className="button-row"><Button variant="primary" onClick={() => { void beginLocalScan(); }}>Scan local project</Button><Button onClick={() => { void openSnapshot(); }}>Open snapshot</Button></div>
            </div>
          )}
          {view === 'collections' && (
            <Collections
              library={library}
              activeTab={libraryTab}
              onTab={setLibraryTab}
              customRequests={customRequests}
              operations={snapshot?.operations || []}
              recentApis={recentApis}
              onOpenRecent={(item) => { void openRecentApi(item); }}
              onHideRecent={(key) => { void hideRecentApi(key); }}
              onClearRecent={async () => {
                const result = record(await desktop.clearRecentApis());
                const problem = resultError(result);
                if (problem) throw new Error(problem);
                setRecentApis([]);
                notify('Recent API history cleared. Per-API history was not changed.', 'success');
              }}
              onCreate={() => setCollectionEditor('')}
              onNewRequest={() => setCustomRequestEditor(true)}
              onOpen={openOperation}
              onNotify={notify}
              onBrowseCatalog={() => setView('catalog')}
              onImportedLibrary={(imported) => setLibrary(imported)}
              onEditSavedRequest={editCustomRequest}
              onDuplicateSavedRequest={(item) => { void duplicateCustomRequest(item); }}
              onDeleteSavedRequest={deleteCustomRequest}
              onRemoveFavourite={(item) => { void removeFavouriteItem(item); }}
              onRemoveCollectionItem={(collectionId, item) => { void removeCollectionItem(collectionId, item); }}
              onDeleteCollection={deleteCollection}
              onUnhideApi={(item) => { void unhideApi(item); }}
            />
          )}
          {view === 'settings' && (
            <Settings
              onActivation={(view) => setActivation(view)}
              section={settingsSection}
              onSection={setSettingsSection}
              onNotify={notify}
              focusSetting={focusSetting}
              preferences={preferences}
              onPreferences={savePreference}
              services={snapshot?.services || []}
              incompleteOperations={snapshot?.operations.filter((operation) => operation.schemaComplete === false) || []}
              environments={environments}
              variables={variables}
              confirmations={confirmations}
              onAddEnvironment={() => setEnvironmentEditor({ name: '', baseUrl: '', enabled: true })}
              onEditEnvironment={setEnvironmentEditor}
              onDeleteEnvironment={(environment) => { void deleteEnvironment(environment); }}
              onReorderEnvironments={async (ids) => {
                const result = record(await desktop.saveEnvironmentOrder(ids));
                const problem = resultError(result);
                if (problem) throw new Error(problem);
                const positions = new Map(ids.map((id, index) => [id, index]));
                setEnvironments((current) => current.slice().sort((left, right) =>
                  (positions.get(left.id || left.environmentId || '') ?? 9999)
                  - (positions.get(right.id || right.environmentId || '') ?? 9999)));
                notify('Environment order saved.', 'success');
              }}
              onAddVariable={() => setVariableEditor({ id: '', name: '', value: '', byEnvironment: {} })}
              onEditVariable={setVariableEditor}
              onDeleteVariable={(variable) => { void deleteVariable(variable); }}
              onConfirmation={(id, method, checked) => { void changeConfirmation(id, method, checked); }}
              docsSettings={docsSettings}
              aiKey={aiKey}
              onAiKey={setAiKey}
              aiStatus={aiStatus}
              onSaveAi={(event) => { void saveAiSettings(event); }}
              onTestAi={() => { void testAiConnection(); }}
              tokenTypes={tokenTypes}
              onAddToken={() => setTokenEditor({ id: '', name: '', mode: 'request', url: '', method: 'POST', auth: 'none', tokenField: 'access_token' })}
              onAddOAuth={() => setTokenEditor({ id: '', name: '', mode: 'oauth' })}
              onEditToken={setTokenEditor}
              onDeleteToken={(token) => { void deleteTokenType(token); }}
              scanRulesText={scanRulesText}
              scanRulesProblems={scanRulesProblems}
              scanRulesView={scanRulesView}
              scanPreset={scanPreset}
              onScanPreset={setScanPreset}
              onScanRulesText={(text) => { scanRulesDirty.current = true; setScanRulesText(text); setScanRulesProblems([]); }}
              onSaveScanRules={() => { void saveScanRules(); }}
              onResetScanRules={(presetId) => { void resetScanRules(presetId); }}
              docJob={docJob}
              documentationMode={documentationMode}
              onDocumentationMode={setDocumentationMode}
              keptClones={keptClones}
              onDeleteClone={async (clone) => {
                try {
                  const result = record(await desktop.deleteKeptClone({ path: clone }));
                  if (result.ok !== true) throw new Error(arrayOf<string>(result.problems).join(' ') || 'Could not delete the clone.');
                  setKeptClones((current) => current.filter((path) => path !== clone));
                  notify('Cloned project removed.', 'success');
                } catch (error) {
                  notify(errorMessage(error), 'error');
                }
              }}
              onScanClone={async (clone) => {
                setBusy(true);
                try {
                  const result = record(await desktop.scanGitHub({
                    mode: 'folder',
                    sources: [{ repo: clone, service: 'Kept clone' }],
                    splitProjects: true,
                    generateDocs: docsSettings.generateAfterScan !== false,
                    refresh: true,
                  }));
                  const problem = resultError(result);
                  if (problem) throw new Error(problem);
                  if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
                  applySnapshot(result.text, `Kept clone scan: ${clone}`);
                  await refreshWorkspaceSnapshots();
                  await showScanDocumentationStatus(result.documentation);
                } catch (error) {
                  notify(errorMessage(error), 'error');
                } finally {
                  setBusy(false);
                }
              }}
              onStopDocs={() => { void stopDocumentation(); }}
              onGenerateDocs={() => {
                void generateDocumentation(snapshot?.operations || []);
              }}
              hasSnapshot={!!snapshot}
              onCopyExternalPrompt={(kind) => { void copyExternalPrompt(kind); }}
              onExportExternalCatalog={() => setShareSnapshotOpen(true)}
              onImportExternalSnapshot={() => { void openSnapshot(); }}
              busy={busy}
            />
          )}
        </main>
      </div>

      {docProgressVisible && docJob.state !== 'idle' && Number(docJob.total || 0) > 0 && (
        <aside className={`documentation-live-notice documentation-live-${String(docJob.state)}`} aria-live="polite">
          <span className="documentation-live-icon" aria-hidden="true"><Icon name="document" /></span>
          <div className="documentation-live-copy">
            <div><strong>{docJob.state === 'running' ? 'Generating documentation' : docJob.state === 'done' ? 'Documentation complete' : docJob.state === 'failed' ? 'Documentation failed' : 'Documentation stopped'}</strong><span>{Number(docJob.done || 0)} / {Number(docJob.total || 0)}</span></div>
            <div className="documentation-live-track" role="progressbar" aria-label="Documentation generation progress" aria-valuemin={0} aria-valuemax={Number(docJob.total || 0)} aria-valuenow={Number(docJob.done || 0)}>
              <span style={{ width: `${Math.min(100, (Number(docJob.done || 0) / Number(docJob.total || 1)) * 100)}%` }} />
            </div>
            <small>{String(docJob.reason || (docJob.state === 'running' ? 'Descriptions are being generated in the background.' : 'Open documentation settings to review the result.'))}</small>
          </div>
          <button type="button" className="text-button" onClick={() => openSettings('documentation')}>View</button>
          {docJob.state === 'running' && <button type="button" className="text-button" onClick={() => { void stopDocumentation(); }}>Stop</button>}
          <button type="button" className="icon-button" aria-label="Dismiss documentation progress" onClick={() => setDocProgressVisible(false)}><Icon name="close" /></button>
        </aside>
      )}

      <footer className="statusbar">
        <div><span className="status-dot" /> Local-first workspace</div>
        <div>{snapshot ? `${snapshot.operations.length} APIs · ${snapshot.services.length} services` : 'No catalog loaded'}</div>
        {docJob.state === 'running' && (
          <button className="statusbar-doc-progress" type="button" onClick={() => openSettings('documentation')}>
            <span className="status-dot running" />
            <span>Documentation {String(docJob.done || 0)} / {String(docJob.total || 0)}</span>
            <span className="doc-progress-track" role="progressbar" aria-label="Documentation progress" aria-valuemin={0} aria-valuemax={Number(docJob.total || 0)} aria-valuenow={Number(docJob.done || 0)}>
              <span style={{ width: `${Number(docJob.total || 0) > 0 ? (Number(docJob.done || 0) / Number(docJob.total || 0)) * 100 : 0}%` }} />
            </span>
          </button>
        )}
        <div className="status-shortcut">{shortcut(platform, preferences.shortcuts.command)} Command palette</div>
      </footer>

      {selectedOperation && (
        <RequestDialog
          operation={selectedOperation}
          workspaceId={activeSnapshotId}
          tokenTypes={tokenTypes}
          environments={environments}
          activeEnvironmentId={requestEnvironmentId}
          onEnvironment={(id) => {
            requestEnvironmentPicked.current = requestRestoreSequence.current;
            setRequestEnvironmentId(id);
            emit({ type: 'environment', environmentId: id });
            const environment = environments.find((item) => (item.id || item.environmentId) === id);
            const key = environment?.environmentId || environment?.id || id;
            setRequestToken(tokensByEnvironment[key] || '');
          }}
          token={requestToken}
          onToken={setRequestToken}
          useAccessToken={requestUseAccessToken}
          onUseAccessToken={setRequestUseAccessToken}
          values={requestValues}
          onValues={setRequestValues}
          requestDocument={requestDocument}
          onRequestDocument={(document) => {
            setRequestDocument(document);
            setRequestValues((current) => updateRequestValuesFromDocument(
              current,
              requestDocument,
              document,
              requestBuilderParameters(selectedOperation, preferences.showHeaderParameters).map((parameter) => parameter.name),
            ));
          }}
          onApplyRequestDocument={() => { void applyRequestDocument(); }}
          requestPlanningBusy={requestPlanningBusy}
          headers={requestHeaders}
          onHeaders={setRequestHeaders}
          body={requestBody}
          onGraphqlBlockers={handleGraphqlBlockers}
          graphqlSchema={snapshot?.services.find((service) => service.serviceId === selectedOperation.serviceId)?.graphqlSchema ?? null}
          onBody={setRequestBody}
          showHeaderParameters={preferences.showHeaderParameters}
          response={response}
          onVariablesSaved={setVariables}
          onNotify={notify}
          sendShortcut={shortcut(platform, preferences.shortcuts.send)}
          busy={busy}
          isFavourite={!!isFavourite}
          collections={library.collections}
          onFavourite={() => { void toggleFavourite(selectedOperation); }}
          onHide={() => { void hideOperation(selectedOperation); }}
          onAddToCollection={(id) => { void addToCollection(id, selectedOperation); }}
          onSend={(options) => { void sendSelectedRequest(options); }}
          onCancel={cancelRunningRequest}
          graphqlGuards={preferences.graphqlGuards}
          schemaResult={schemaResults[`${activeSnapshotId}|${selectedOperation.serviceId || ''}|${requestEnvironmentId}`] ?? null}
          documentationBusy={docJob.state === 'running'}
          onDocument={() => { void generateDocumentation([selectedOperation]); }}
          customFields={snapshot?.customFieldDefinitions || []}
          onSaveCustomFields={(values) => saveCustomFields(
            snapshot?.customFieldDefinitions || [],
            snapshot ? apiFieldsFor(snapshot) : [],
            { id: selectedOperation.operationId, values },
          )}
          onClose={() => setSelectedOperation(null)}
          onHelp={(code) => setHelp({ query: '', code })}
          tabBar={tabs.tabs.filter((item) => item.workspaceId === activeSnapshotId).length > 1 ? (
            <TabBar tabs={tabs.tabs.filter((item) => item.workspaceId === activeSnapshotId)} activeId={tabs.activeId} onActivate={switchToTab} onClose={(id) => { void closeTabById(id); }} onMove={moveTabOnto} onCloseMany={closeManyTabs} />
          ) : null}
        />
      )}

      {shareSnapshotOpen && snapshot && <ShareSnapshotDialog services={snapshot.services} environments={environments} tokenTypes={tokenTypes} variables={variables} defaultEnvironmentId={activeEnvironmentId} onExport={exportSnapshot} onClose={() => setShareSnapshotOpen(false)} />}
      {snapshotMergeOpen && (
        <SnapshotMergeDialog
          snapshots={workspaceSnapshots}
          initialDestinationId={activeSnapshotId}
          onClose={() => setSnapshotMergeOpen(false)}
          onMerged={async (destinationId) => {
            await refreshWorkspaceSnapshots();
            if (destinationId === activeSnapshotId) await selectSnapshot(destinationId);
            setSnapshotMergeOpen(false);
            notify('Snapshots merged. Review the destination catalog before sending requests.', 'success');
          }}
        />
      )}
      {customFieldEditorOpen && snapshot && (
        <CustomFieldDialog
          initial={apiFieldsFor(snapshot)}
          onSave={(definitions, fields) => saveCustomFields(definitions, fields)}
          onClose={() => setCustomFieldEditorOpen(false)}
        />
      )}

      {environmentEditor && (
        <Dialog
          title={environmentEditor.id ? 'Edit environment' : 'Add environment'}
          detail="Requests are checked against enabled environments before they are sent."
          onClose={() => setEnvironmentEditor(null)}
        >
          <form className="dialog-form" onSubmit={(event) => { void saveEnvironment(event); }}>
            <Field label="Environment name"><input name="name" autoFocus defaultValue={environmentEditor.name} required maxLength={80} placeholder="Development" /></Field>
            <Field label="Base address"><input name="baseUrl" defaultValue={environmentEditor.baseUrl} required placeholder="https://api.example.com" /></Field>
            <label className="check-row"><input type="checkbox" name="production" defaultChecked={environmentEditor.production} /> <span><strong>Production environment</strong><small>Write requests will ask for an additional typed confirmation.</small></span></label>
            <label className="check-row"><input type="checkbox" name="enabled" defaultChecked={environmentEditor.enabled !== false} /> <span><strong>Enabled</strong><small>Requests are restricted to this exact configured HTTP or HTTPS origin.</small></span></label>
            <div className="dialog-actions"><Button type="button" onClick={() => setEnvironmentEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Save environment</Button></div>
          </form>
        </Dialog>
      )}

      {variableEditor && (
        <Dialog title={variableEditor.id ? 'Edit variable' : 'Add variable'} detail="Values stay on this computer and can be used in request paths, headers, and bodies." onClose={() => setVariableEditor(null)}>
          <form className="dialog-form" onSubmit={(event) => { void saveVariable(event); }}>
            <Field label="Variable name"><input name="name" autoFocus defaultValue={variableEditor.name} required placeholder="parameterId" /></Field>
            <Field label="Shared value"><input name="value" defaultValue={variableEditor.value} placeholder="Value used unless an environment value overrides it" /></Field>
            <div className="dialog-actions"><Button type="button" onClick={() => setVariableEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Save variable</Button></div>
          </form>
        </Dialog>
      )}

      {localProjects && (
        <Dialog title="Choose projects to scan" detail="Choose one or more projects found below the parent folder. Only source files are read locally." onClose={() => setLocalProjects(null)} className="wide-dialog">
          <div className="project-selection-toolbar">
            <span>{localProjectSelection.length} of {localProjects.length} selected</span>
            <button type="button" className="text-button" onClick={() => setLocalProjectSelection(localProjects.map((project) => `${project.path}-${project.name}`))}>Select all</button>
            <button type="button" className="text-button" onClick={() => setLocalProjectSelection([])}>Clear</button>
          </div>
          <div className="project-list">
            {localProjects.map((project) => {
              const key = `${project.path}-${project.name}`;
              const stacks = project.stacks || [];
              const skipped = localStackSkips[key] || [];
              return (
                <div className="project-select-group" key={key}>
                  <label className="project-row project-select-row">
                    <input type="checkbox" checked={localProjectSelection.includes(key)} onChange={(event) => setLocalProjectSelection((current) => event.target.checked ? [...current, key] : current.filter((id) => id !== key))} />
                    <span className="project-icon"><Icon name="folder" /></span>
                    <div><strong>{project.name}</strong><small>{project.manifest || project.frameworks?.join(' · ') || project.path}</small></div>
                    <span className="project-count">{project.languages?.join(', ') || ''}{project.operations ? ` · ${project.operations} APIs` : ''}</span>
                  </label>
                  {stacks.length > 1 && (
                    <div className="project-stacks" role="group" aria-label={`Parts of ${project.name} to scan`}>
                      {stacks.map((stack) => (
                        <label className="project-stack" key={stack.id} data-stack={stack.id}>
                          <input
                            type="checkbox"
                            checked={!skipped.includes(stack.id)}
                            onChange={(event) => setLocalStackSkips((current) => {
                              const left = (current[key] || []).filter((id) => id !== stack.id);
                              return { ...current, [key]: event.target.checked ? left : [...left, stack.id] };
                            })}
                          />
                          <span>{stack.id === 'graphql' ? 'GraphQL' : 'REST'}<small>{stack.label} · {stack.operations} {stack.operations === 1 ? 'API' : 'APIs'}</small></span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="dialog-actions"><Button onClick={() => setLocalProjects(null)}>Cancel</Button><Button variant="primary" disabled={busy || localProjectSelection.length === 0} onClick={() => { void scanLocalProjects(localProjects.filter((project) => localProjectSelection.includes(`${project.path}-${project.name}`))); }}>Scan {localProjectSelection.length} {localProjectSelection.length === 1 ? 'project' : 'projects'}</Button></div>
        </Dialog>
      )}

      {githubProjectState && (
        <Dialog title="Scan from GitHub" detail="Inspect the repository first, then choose which detected projects to scan." onClose={() => setGithubProjectState(null)} className="wide-dialog">
          <form className="dialog-form" onSubmit={(event) => { void findGithubProjects(event); }}>
            <Field label="Repository"><input autoFocus value={githubProjectState.repo} onChange={(event) => setGithubProjectState({ ...githubProjectState, repo: event.target.value })} placeholder="owner/repository" required /></Field>
            <Field label="Folder inside repository (optional)"><input value={githubProjectState.path} onChange={(event) => setGithubProjectState({ ...githubProjectState, path: event.target.value })} placeholder="services/catalog" /></Field>
            <div className="form-grid">
              <Field label="Branch or tag (optional)"><input value={githubProjectState.branch} onChange={(event) => setGithubProjectState({ ...githubProjectState, branch: event.target.value })} placeholder="main" /></Field>
              <Field label="Personal access token"><input type="password" autoComplete="off" value={githubProjectState.token} onChange={(event) => setGithubProjectState({ ...githubProjectState, token: event.target.value })} placeholder="Private repos and API access" /></Field>
            </div>
            <Field label="Scan method"><select value={githubProjectState.mode} onChange={(event) => setGithubProjectState({ ...githubProjectState, mode: event.target.value as 'clone' | 'api' })}><option value="clone">Clone branch locally, then scan</option><option value="api">Scan remotely with GitHub API</option></select></Field>
            {githubProjectState.mode === 'clone' && (
              <label className="check-row"><input type="checkbox" checked={githubProjectState.keepClone} onChange={(event) => setGithubProjectState({ ...githubProjectState, keepClone: event.target.checked })} /><span><strong>Keep the cloned project</strong><small>Keep a local copy after scanning. Copies can be removed later from Scan rules / Kept clones.</small></span></label>
            )}
            <label className="check-row"><input type="checkbox" checked={githubProjectState.generateDocs} onChange={(event) => setGithubProjectState({ ...githubProjectState, generateDocs: event.target.checked })} /><span><strong>Generate documentation after scan</strong><small>Writes descriptions automatically using the configured AI provider.</small></span></label>
            <label className="check-row"><input type="checkbox" checked={scanRefresh} onChange={(event) => setScanRefresh(event.target.checked)} /><span><strong>Refresh this scan</strong><small>Ignore the cached catalog and inspect the repository again.</small></span></label>
            <div className="dialog-actions"><Button type="button" onClick={() => setGithubProjectState(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Inspecting…' : 'Find projects'}</Button></div>
          </form>
          {githubProjectState.projects.length > 0 && (
            <>
              <div className="project-list">
                {githubProjectState.projects.map((project) => <ProjectRow key={`${project.path}-${project.name}`} project={project} />)}
              </div>
              <div className="dialog-actions"><Button variant="primary" disabled={busy} onClick={() => { void scanGithubProjects(githubProjectState.projects); }}>Scan {githubProjectState.projects.length} {githubProjectState.projects.length === 1 ? 'project' : 'projects'}</Button></div>
            </>
          )}
        </Dialog>
      )}

      <OAuthPrompt />
      {tokenEditor && tokenEditor.mode === 'oauth' && (
        <OAuthTypeDialog initial={tokenEditor} environments={environments} onSave={saveOAuthType} onClose={() => setTokenEditor(null)} />
      )}
      {tokenEditor && tokenEditor.mode !== 'oauth' && (
        <TokenTypeDialog
          initial={tokenEditor}
          environments={environments}
          onSave={saveTokenType}
          onClose={() => setTokenEditor(null)}
        />
      )}

      {bindingPrompt && (
        <ConfirmDialog
          request={{ title: 'Use this token type here?', what: `Token type “${bindingPrompt.typeName}”, which is not linked to this environment`, where: 'The requests you send from this environment', environment: bindingPrompt.environmentName, consequence: 'A token for one environment may not work in another and could be sent to the wrong server.', confirmLabel: 'Use anyway', tone: 'caution' }}
          onCancel={() => setBindingPrompt(null)}
          onConfirm={() => { const proceed = bindingPrompt.proceed; setBindingPrompt(null); proceed(); }}
        />
      )}

      {confirmationPrompt && (
        <ConfirmDialog
          request={{
            title: confirmationPrompt.insecure ? 'Send this request over HTTP?' : confirmationPrompt.required ? 'Send this request?' : 'Send with an incomplete API contract?',
            what: `${confirmationPrompt.operation.httpMethod} request: ${confirmationPrompt.operation.pathTemplate}`,
            where: confirmationPrompt.url,
            environment: confirmationPrompt.environmentName || undefined,
            consequence: confirmationPrompt.insecure
              ? 'This HTTP request may contain credentials or sensitive data, and it travels unencrypted. Confirm only if you trust the exact destination.'
              : confirmationPrompt.required
              ? 'This environment or request method requires deliberate confirmation before it can be sent. The request may change real data.'
              : 'Some contract details are missing. The request will not be sent unless you confirm.',
            confirmLabel: confirmationPrompt.insecure ? 'Send over HTTP' : 'Review and send',
            tone: confirmationPrompt.required ? 'production' : 'caution',
          }}
          confirmDisabled={confirmationPrompt.required && confirmText !== confirmationPrompt.environmentName}
          onCancel={() => { setConfirmationPrompt(null); setConfirmText(''); }}
          onConfirm={() => {
            const prompt = confirmationPrompt;
            setConfirmationPrompt(null);
            void runOperation(prompt.operation, prompt.url, prompt.headers, prompt.body, prompt.environmentId,
              prompt.environmentName, prompt.required ? confirmText : '', prompt.acceptIncomplete,
              prompt.token, prompt.useAccessToken, prompt.insecure, prompt.executionDraft);
            setConfirmText('');
          }}
        >
          {confirmationPrompt.required && (
            <Field label={`Type “${confirmationPrompt.environmentName}” to confirm`}>
              <input data-autofocus="" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} />
            </Field>
          )}
        </ConfirmDialog>
      )}

      {collectionEditor !== null && (
        <Dialog title="New collection" detail="Keep related APIs together for a repeatable workflow." onClose={() => setCollectionEditor(null)}>
          <form className="dialog-form" onSubmit={(event) => { void createCollection(event); }}>
            <Field label="Collection name"><input autoFocus value={collectionEditor || ''} onChange={(event) => setCollectionEditor(event.target.value)} placeholder="Release checks" maxLength={80} /></Field>
            <div className="dialog-actions"><Button type="button" onClick={() => setCollectionEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Create collection</Button></div>
          </form>
        </Dialog>
      )}

      {customRequestEditor && (
        <Dialog title={customRequestId ? 'Edit saved request' : 'New request'} detail="Build, test, and revise the request before saving. Access tokens are used for this test but are not stored with the request." onClose={() => { setCustomRequestEditor(false); setCustomRequestId(''); }} className="wide-dialog">
          <div className="segmented-control custom-request-mode" role="group" aria-label="Request creation mode">
            <button type="button" className={customRequestMode === 'form' ? 'selected' : ''} aria-pressed={customRequestMode === 'form'} onClick={() => setCustomRequestMode('form')}>Enter details</button>
            <button type="button" className={customRequestMode === 'curl' ? 'selected' : ''} aria-pressed={customRequestMode === 'curl'} onClick={() => setCustomRequestMode('curl')}>Paste curl</button>
          </div>
          {customRequestMode === 'curl' && (
            <div className="curl-import">
              <Field label="Curl command" hint="Paste a curl command to populate the method, address, headers, and request body.">
                <textarea rows={8} value={curlCommand} onChange={(event) => setCurlCommand(event.target.value)} placeholder={"curl -X POST 'https://api.example.com/v1/items' \\\n  -H 'Authorization: Bearer token' \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"limit\":20}'"} />
              </Field>
              <div className="dialog-actions">
                <Button type="button" onClick={() => setCurlCommand('')}>Clear</Button>
                <Button variant="primary" type="button" disabled={!curlCommand.trim()} onClick={() => {
                  const parsed = parseCurlCommand(curlCommand);
                  if (!parsed.url) {
                    notify('Paste a curl command containing an HTTP or HTTPS address.', 'error');
                    return;
                  }
                  setCustomRequestMode('form');
                  setCurlCommand('');
                  setCustomRequestDraft({
                    name: parsed.name,
                    method: parsed.method,
                    url: parsed.url,
                    auth: parsed.auth,
                    body: parsed.body,
                  });
                  setCustomRequestHeaders(parsed.headers);
                  if (parsed.token) setCustomRequestToken(parsed.token);
                  const matchingEnvironment = environments.find((environment) => {
                    try {
                      return new URL(environment.baseUrl).origin === new URL(parsed.url).origin;
                    } catch {
                      return false;
                    }
                  });
                  if (matchingEnvironment) {
                    const environmentId = matchingEnvironment.environmentId || matchingEnvironment.id || '';
                    setCustomRequestEnvironmentId(environmentId);
                    if (!parsed.token) setCustomRequestToken(tokensByEnvironment[environmentId] || '');
                  }
                  setCustomRequestTestResult(null);
                }}>Populate request</Button>
              </div>
            </div>
          )}
          {customRequestMode === 'form' && (
          <form className="dialog-form custom-request-form" onSubmit={(event) => { void saveCustomRequest(event); }}>
            <Field label="Request name"><input name="name" autoFocus required defaultValue={customRequestDraft.name} placeholder="Example request" /></Field>
            <div className="form-grid">
              <Field label="Method"><select name="method" value={customRequestDraft.method} onChange={(event) => {
                const method = event.target.value;
                setCustomRequestDraft((current) => ({
                  ...current,
                  method,
                  body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && current.body.mode === 'none'
                    ? { ...emptyRequestBody('raw', 'application/json'), value: current.body.value }
                    : ['GET', 'HEAD'].includes(method) ? emptyRequestBody() : current.body,
                }));
              }}>{methods.map((method) => <option key={method}>{method}</option>)}</select></Field>
              <Field label="Address"><input name="url" required defaultValue={customRequestDraft.url} placeholder="/v1/items or https://api.example.com/v1/items" /></Field>
            </div>
            <Field label="Environment" required><select value={customRequestEnvironmentId} onChange={(event) => {
              setCustomRequestEnvironmentId(event.target.value);
              setCustomRequestToken(tokensByEnvironment[event.target.value] || '');
              setCustomRequestConfirmation('');
              setCustomRequestConfirmationRequired(false);
              setCustomRequestTokenStatus('');
            }} required>
              <option value="">Choose an environment</option>
              {environments.filter((environment) => environment.enabled !== false).map((environment) => (
                <option key={environment.environmentId || environment.id} value={environment.environmentId || environment.id}>{environment.name}{environment.production ? ' · Production' : ''}</option>
              ))}
            </select></Field>
            <div className="token-generator">
              <div className="token-generator-head"><strong>Authentication</strong><small>Paste a token or generate one here. Tokens are never saved in the reusable request.</small></div>
              <Field label="Authentication type"><select name="auth" value={customRequestDraft.auth} onChange={(event) => {
                setCustomRequestDraft((current) => ({ ...current, auth: event.target.value }));
                setCustomRequestTestResult(null);
              }}><option value="none">No access token</option><option value="bearer">Access token (Bearer)</option></select></Field>
              {customRequestDraft.auth === 'bearer' && <>
                <div className="token-generator-controls custom-token-controls">
                  <select aria-label="Token type" value={customRequestTokenTypeId} onChange={(event) => setCustomRequestTokenTypeId(event.target.value)}>
                    <option value="">Choose token type</option>
                    {tokenTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  <Button type="button" onClick={() => { void generateCustomRequestToken(); }} disabled={!customRequestTokenTypeId || !customRequestEnvironmentId || customRequestTokenBusy}>{customRequestTokenBusy ? 'Generating…' : 'Generate token'}</Button>
                </div>
                <div className="token-input-row">
                  <input
                    type="password"
                    aria-label="Access token"
                    spellCheck={false}
                    value={customRequestToken}
                    onChange={(event) => { setCustomRequestToken(event.target.value); setCustomRequestTestResult(null); }}
                    autoComplete="off"
                    required
                    placeholder="Paste or generate an access token"
                  />
                </div>
              </>}
              {customRequestTokenStatus && <small className={customRequestTokenStatus.toLowerCase().includes('successfully') ? 'token-status success' : 'token-status'}>{customRequestTokenStatus}</small>}
            </div>
            <Field label="Additional headers" hint="One header per line, in Name: value format. Bearer Authorization is supplied from the token field.">
              <textarea rows={3} value={customRequestHeaders} onChange={(event) => { setCustomRequestHeaders(event.target.value); setCustomRequestTestResult(null); }} placeholder="Accept: application/json" />
            </Field>
            <RequestBodyEditor
              method={customRequestDraft.method}
              body={customRequestDraft.body}
              onChange={(body) => setCustomRequestDraft((current) => ({ ...current, body }))}
              headers={customRequestHeaders}
              onError={(message) => notify(message, 'error')}
              compact
            />
            {customRequestConfirmationRequired && (
              <Field label={`Type “${environments.find((item) => (item.environmentId || item.id) === customRequestEnvironmentId)?.name || ''}” to confirm the test`}>
                <input value={customRequestConfirmation} onChange={(event) => setCustomRequestConfirmation(event.target.value)} />
              </Field>
            )}
            {customRequestTestResult && (
              <div className={`custom-request-test-result ${requestResultFailed(customRequestTestResult) ? 'failed' : 'succeeded'}`} aria-live="polite">
                <div>
                  <strong>{typeof customRequestTestResult.status === 'number' ? `HTTP ${customRequestTestResult.status}` : resultError(customRequestTestResult) ? 'Request failed' : 'Response'}</strong>
                  {typeof customRequestTestResult.durationMs === 'number' && <span>{Math.round(Number(customRequestTestResult.durationMs))} ms</span>}
                </div>
                <pre>{resultError(customRequestTestResult) || (typeof customRequestTestResult.body === 'string' ? customRequestTestResult.body : JSON.stringify(customRequestTestResult.body ?? '', null, 2))}</pre>
              </div>
            )}
            <div className="dialog-actions">
              <Button type="button" onClick={() => { setCustomRequestEditor(false); setCustomRequestId(''); }}>Cancel</Button>
              <Button type="button" onClick={(event) => { const form = event.currentTarget.form; if (form) void testCustomRequest(form); }} disabled={customRequestTestBusy}>{customRequestTestBusy ? 'Testing…' : 'Test request'}</Button>
              <Button variant="primary" type="submit">{customRequestId ? 'Save changes' : 'Save request'}</Button>
            </div>
          </form>
          )}
        </Dialog>
      )}

      {commandOpen && (
        <div className="palette-scrim" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setCommandOpen(false);
        }}>
          <section className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="command-input">
              <span aria-hidden="true"><Icon name="search" /></span>
              <input
                ref={commandRef}
                role="combobox"
                aria-label="Search commands, APIs and settings"
                aria-expanded="true"
                aria-controls="command-listbox"
                aria-autocomplete="list"
                aria-activedescendant={commandResults.length ? `command-option-${activeCommand}` : undefined}
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                placeholder="Search APIs, pages, environments…"
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActiveCommand((index) => Math.min(index + 1, Math.max(commandResults.length - 1, 0)));
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveCommand((index) => Math.max(index - 1, 0));
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    commandResults[activeCommand]?.action();
                  }
                }}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-results" id="command-listbox" role="listbox" aria-label="Results">
              {commandResults.map((item, index) => <button key={item.label} id={`command-option-${index}`} type="button" role="option" tabIndex={-1} aria-selected={index === activeCommand} onMouseEnter={() => setActiveCommand(index)} onClick={item.action}>{item.label}<span>{item.keys || '↵'}</span></button>)}
              {commandResults.length === 0 && <p>No matching commands</p>}
            </div>
            <footer><span>Navigate with ↑ ↓</span><span>Open with ↵</span></footer>
          </section>
        </div>
      )}

      {findOpen && (
        <div className="find-bar">
          <label htmlFor="find-input">Find in page</label>
          <input ref={findInputRef} id="find-input" autoFocus value={findQuery} onSelect={(event) => {
            findSelectionRef.current = {
              start: event.currentTarget.selectionStart ?? event.currentTarget.value.length,
              end: event.currentTarget.selectionEnd ?? event.currentTarget.value.length,
            };
          }} onChange={(event) => {
            const text = event.target.value;
            findSelectionRef.current = {
              start: event.target.selectionStart ?? text.length,
              end: event.target.selectionEnd ?? text.length,
            };
            setFindQuery(text);
            setFindMatch({ active: 0, total: 0 });
            if (findTimerRef.current !== null) window.clearTimeout(findTimerRef.current);
            findTimerRef.current = window.setTimeout(() => {
              void desktop.findInPage({ text }).then(() => {
                window.setTimeout(() => {
                  findInputRef.current?.focus({ preventScroll: true });
                  findInputRef.current?.setSelectionRange(
                    findSelectionRef.current.start,
                    findSelectionRef.current.end,
                  );
                }, 0);
              });
            }, 80);
          }} onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void desktop.findInPage({ text: findQuery, findNext: true, forward: !event.shiftKey }).then(() => {
                window.setTimeout(() => findInputRef.current?.focus({ preventScroll: true }), 0);
              });
            }
            if (event.key === 'Escape') {
              setFindOpen(false);
              void desktop.stopFind();
            }
          }} />
          <span className="find-match" aria-live="polite">{findMatch.total ? `${findMatch.active} of ${findMatch.total}` : findQuery ? 'No matches' : 'Type to find'}</span>
          <Button onClick={() => { setFindOpen(false); void desktop.stopFind(); }}>Done</Button>
        </div>
      )}

      {closeRequest && (
        <ConfirmDialog
          request={{ title: 'Close Reqzen?', what: 'The Reqzen window and this app session', where: 'This computer', consequence: 'Your workspace settings are saved. Access tokens stay in memory only for this app session, so they are forgotten when you close.', confirmLabel: 'Close app', cancelLabel: 'Keep open', tone: 'caution' }}
          onCancel={() => setCloseRequest(false)}
          onConfirm={() => { void desktop.closeWindow(); }}
        />
      )}

      {sourceRename && (
        <Dialog title="Rename source" detail="This name is shown in the Sources list and at the top of the catalog. Scanning the same projects again keeps it." onClose={() => setSourceRename(null)}>
          <form className="dialog-form" onSubmit={(event) => { void renameSource(event); }}>
            <Field label="Name">
              <input autoFocus value={sourceRename.name} maxLength={80} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setSourceRename({ ...sourceRename, name: event.target.value, problem: '' })} />
            </Field>
            {sourceRename.problem && <p className="field-error" role="alert">{sourceRename.problem}</p>}
            <div className="dialog-actions"><Button type="button" onClick={() => setSourceRename(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy || sourceRename.name.trim() === ''}>Save name</Button></div>
          </form>
        </Dialog>
      )}
      {snapshotRemoveId && (
        <ConfirmDialog
          request={{ title: 'Remove this snapshot?', what: `Snapshot “${workspaceSnapshots.find((item) => item.id === snapshotRemoveId)?.name || 'this snapshot'}” and its APIs`, where: 'Your workspace on this computer', consequence: 'The snapshot and its APIs are removed from the workspace. Other snapshots and your own environments are kept.', confirmLabel: 'Remove snapshot', tone: 'destructive' }}
          busy={busy}
          onCancel={() => setSnapshotRemoveId(null)}
          onConfirm={() => { void removeSnapshot(snapshotRemoveId); }}
        />
      )}
      {shortcutsOpen && (
        <Dialog title="Keyboard shortcuts" detail="Your configured shortcuts work throughout Reqzen." onClose={() => setShortcutsOpen(false)}>
          <div className="shortcut-list">
            {commandList.filter((command) => command.keys && !(command.id === 'chat.toggle' && !chatEnabled)).map((command) => <ShortcutRow key={command.id} label={command.label.replace(/\u2026$/, '')} keys={command.keys} />)}
            <ShortcutRow label="Close the current panel" keys="Esc" />
          </div>
          <div className="dialog-actions"><Button onClick={() => { setShortcutsOpen(false); openSettings('shortcuts'); }}>Customize</Button><Button variant="primary" onClick={() => setShortcutsOpen(false)}>Done</Button></div>
        </Dialog>
      )}

      {agentsEnabled && agentsOpen && (
        <AgentsDialog
          onClose={() => setAgentsOpen(false)}
          token={tokensByEnvironment[activeEnvironmentId] || token}
          useAccessToken={preferences.useAccessTokenByDefault && !sampleActive}
          services={(snapshot?.services || []).map((service) => ({ id: service.serviceId, name: service.name }))}
          environments={environments.filter((env) => env.environmentId).map((env) => ({ environmentId: env.environmentId as string, name: env.name, production: env.production === true }))}
          onNotify={notify}
          onPending={setAgentsPending}
        />
      )}
      {streamsEnabled && streamsOpen && <StreamDialog environments={environments} activeEnvironmentId={activeEnvironmentId} accessToken={requestToken} draft={subscriptionDraft} onClose={() => { setStreamsOpen(false); setSubscriptionDraft(null); }} onNotify={notify} />}
      {readinessEnabled && readinessOpen && <ReadinessDialog onClose={() => setReadinessOpen(false)} onNotify={notify} />}
      {chatEnabled && (
        <ChatDock
          open={chatOpen}
          onClose={() => setChatOpen(false)}
          activeEnvironmentId={activeEnvironmentId}
          token={tokensByEnvironment[activeEnvironmentId] || token}
          useAccessToken={preferences.useAccessTokenByDefault && !sampleActive}
          onOpenStep={(step) => { void openChatStep(step); }}
          onOpenSettings={() => { setChatOpen(false); openSettings(); }}
          draft={chatDraft}
          onDraftUsed={() => setChatDraft('')}
          onAsked={() => emit({ type: 'ask' })}
        />
      )}

      {sampleActive && view !== 'home' && view !== 'settings' && (
        <SampleTour
          state={tour}
          onShow={showTourStep}
          onHide={() => setTour((current) => dismissTour(current))}
          onReopen={() => setTour((current) => ({ ...current, dismissed: false }))}
          onRemove={() => { void removeSample(); }}
        />
      )}

      {notice && <Toast notice={notice} closing={noticeClosing} onPause={setNoticePaused} onDismiss={dismissNotice} onWhy={(message) => setHelp({ query: message, code: '' })} />}
    </div>
  );
}

export default App;
