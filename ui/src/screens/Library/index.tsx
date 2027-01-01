// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { api } from '../../api/client';
import { Icon } from '../../components/Icon/index.tsx';
import { arrayOf, errorMessage, record } from '../../bridge';
import { MethodBadge } from '../../components/Badge.tsx';
import { Tabs } from '../../components/Tabs.tsx';
import { Button } from '../../components/Button.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog/index.tsx';
import { EmptyState } from '../../components/EmptyState.tsx';
import { resultError } from '../../lib/results.ts';
import { libraryItem, libraryItemKey, libraryItemLabel, sameLibraryItem } from '../../lib/snapshot.ts';
import type { Operation } from '../../types/api.ts';
import type { RecentApi } from '../../types/request.ts';
import type { LibraryTab, Severity } from '../../types/ui.ts';
import type { Library, LibraryItem } from '../../types/workspace.ts';
import { useState } from 'react';

export function Collections({
  library,
  activeTab,
  onTab,
  customRequests,
  operations,
  recentApis,
  onOpenRecent,
  onHideRecent,
  onClearRecent,
  onCreate,
  onNewRequest,
  onOpen,
  onNotify,
  onBrowseCatalog,
  onImportedLibrary,
  onEditSavedRequest,
  onDuplicateSavedRequest,
  onDeleteSavedRequest,
  onRemoveFavourite,
  onRemoveCollectionItem,
  onDeleteCollection,
  onUnhideApi,
}: {
  library: Library;
  activeTab: LibraryTab;
  onTab: (tab: LibraryTab) => void;
  customRequests: Array<Record<string, unknown>>;
  operations: Operation[];
  recentApis: RecentApi[];
  onOpenRecent: (item: RecentApi) => void;
  onHideRecent: (key: string) => void;
  onClearRecent: () => Promise<void>;
  onCreate: () => void;
  onNewRequest: () => void;
  onOpen: (operation: Operation) => void;
  onNotify: (message: string, severity?: Severity) => void;
  onBrowseCatalog: () => void;
  onImportedLibrary: (library: Library) => void;
  onEditSavedRequest: (item: Record<string, unknown>) => void;
  onDuplicateSavedRequest: (item: Record<string, unknown>) => void;
  onDeleteSavedRequest: (item: Record<string, unknown>) => Promise<boolean>;
  onRemoveFavourite: (item: LibraryItem) => void;
  onRemoveCollectionItem: (collectionId: string, item: LibraryItem) => void;
  onDeleteCollection: (collectionId: string) => Promise<boolean>;
  onUnhideApi: (item: LibraryItem) => void;
}) {
  const desktop = api;
  const [importing, setImporting] = useState(false);
  const [collectionToDelete, setCollectionToDelete] = useState<Library['collections'][number] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [savedRequestToDelete, setSavedRequestToDelete] = useState<Record<string, unknown> | null>(null);
  const [clearRecentConfirm, setClearRecentConfirm] = useState(false);
  const [query, setQuery] = useState('');
  const importCollection = async () => {
    setImporting(true);
    try {
      const result = record(await desktop.importCollection());
      const problem = resultError(result);
      if (problem) {
        if (!record(result).cancelled) onNotify(problem, 'error');
      } else {
        const imported = record(result.library);
        onImportedLibrary({
          favourites: arrayOf<LibraryItem>(imported.favourites),
          collections: arrayOf<Library['collections'][number]>(imported.collections),
          hiddenApis: arrayOf<LibraryItem>(imported.hiddenApis),
        });
        onNotify('Collection imported.', 'success');
      }
    } catch (error) {
      onNotify(`Could not import collection: ${errorMessage(error)}`, 'error');
    } finally {
      setImporting(false);
    }
  };
  const exportCollection = async (collectionId: string, kind: 'app' | 'postman') => {
    try {
      const result = record(await desktop.exportCollection({ collectionId, kind }));
      const problem = resultError(result);
      if (problem && !result.cancelled) onNotify(problem, 'error');
      else if (!problem) onNotify('Collection exported.', 'success');
    } catch (error) {
      onNotify(`Could not export collection: ${errorMessage(error)}`, 'error');
    }
  };
  const normalizedQuery = query.trim().toLowerCase();
  const operationFor = (item: LibraryItem) => operations.find((operation) =>
    sameLibraryItem(libraryItem(operation), item));
  const favorites = library.favourites.filter((item) =>
    `${item.httpMethod} ${libraryItemLabel(item)} ${item.pathTemplate} ${item.serviceName} ${item.summary}`.toLowerCase().includes(normalizedQuery));
  const collections = library.collections.filter((collection) =>
    `${collection.name} ${collection.items.map((item) => `${item.httpMethod} ${libraryItemLabel(item)} ${item.pathTemplate} ${item.serviceName}`).join(' ')}`
      .toLowerCase().includes(normalizedQuery));
  const hiddenApis = library.hiddenApis.filter((item) =>
    `${item.httpMethod} ${libraryItemLabel(item)} ${item.pathTemplate} ${item.serviceName}`.toLowerCase().includes(normalizedQuery));
  const savedRequests = customRequests.filter((item) =>
    `${item.name || ''} ${item.method || ''} ${item.url || ''}`.toLowerCase().includes(normalizedQuery));
  const tabs: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'collections', label: 'Collections', count: library.collections.length },
    { id: 'favorites', label: 'Favorites', count: library.favourites.length },
    { id: 'recent', label: 'Recent APIs', count: recentApis.length },
    { id: 'saved-requests', label: 'Saved requests', count: customRequests.length },
    { id: 'hidden-apis', label: 'Hidden APIs', count: library.hiddenApis.length },
  ];
  return (
    <div className="settings-page collections-page">
      <div className="page-heading">
        <div><p className="breadcrumb">WORKSPACE <span>/</span> LIBRARY</p><h1>Library</h1><p className="page-description">Keep useful APIs and requests organized and within reach.</p></div>
        <div className="page-actions">
          {activeTab === 'collections' && <Button onClick={() => { void importCollection(); }} disabled={importing}>Import collection</Button>}
          {activeTab === 'collections' && <Button variant="primary" onClick={onCreate}><Icon name="plus" /> New collection</Button>}
          {activeTab === 'favorites' && <Button variant="primary" onClick={onBrowseCatalog}>Browse APIs</Button>}
          {activeTab === 'recent' && recentApis.length > 0 && <Button onClick={() => setClearRecentConfirm(true)}>Clear history</Button>}
          {activeTab === 'saved-requests' && <Button variant="primary" onClick={onNewRequest}><Icon name="plus" /> New request</Button>}
          {activeTab === 'hidden-apis' && <Button onClick={onBrowseCatalog}>Review catalog</Button>}
        </div>
      </div>
      <Tabs className="library-tabs" label="Library sections" idPrefix="library" tabs={tabs} active={activeTab} onSelect={(id) => { onTab(id); setQuery(''); }} />
      <div className="library-search">
        <span aria-hidden="true"><Icon name="search" /></span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={`Search ${tabs.find((tab) => tab.id === activeTab)?.label || 'Library'}`} placeholder="Search this library section…" />
        {query && <button type="button" aria-label="Clear library search" onClick={() => setQuery('')}><Icon name="close" /></button>}
      </div>
      <div className="collection-content library-panel" role="tabpanel" id={`library-panel-${activeTab}`} aria-labelledby={`library-tab-${activeTab}`}>
        {activeTab === 'collections' && (
          collections.length ? collections.map((collection) => (
            <div className="collection-card" key={collection.id}>
              <div className="card-title-row"><div><h2>{collection.name}</h2><p>{collection.items.length} APIs</p></div>
                <details className="library-item-actions">
                  <summary aria-label={`Actions for ${collection.name}`}>•••</summary>
                  <div className="library-item-actions-menu">
                    <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void exportCollection(collection.id, 'app'); }}>Export Reqzen</button>
                    <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void exportCollection(collection.id, 'postman'); }}>Export Postman</button>
                    <div className="overflow-divider" />
                    <button type="button" className="text-danger" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setCollectionToDelete(collection); }}>Delete collection</button>
                  </div>
                </details>
              </div>
              {collection.items.map((item) => {
                const operation = operationFor(item);
                return <div key={libraryItemKey(item)} className="saved-item"><button type="button" className="saved-item-main" onClick={() => operation && onOpen(operation)}><MethodBadge method={item.httpMethod} /><code>{libraryItemLabel(item)}</code><span>{item.serviceName}</span><b>→</b></button><button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${libraryItemLabel(item)} from ${collection.name}`} onClick={() => onRemoveCollectionItem(collection.id, item)}><Icon name="close" /></button></div>;
              })}
            </div>
          )) : <EmptyState title={query ? 'No matching collections' : 'Start a collection'} text={query ? 'Try another name, path, method, or service.' : 'Group related APIs together for a repeatable workflow.'} action={!query ? <Button onClick={onCreate}>Create collection</Button> : undefined} />
        )}
        {activeTab === 'favorites' && (
          favorites.length ? <div className="saved-items">{favorites.map((item) => {
            const operation = operationFor(item);
            return <div key={libraryItemKey(item)} className="saved-item"><button type="button" className="saved-item-main" disabled={!operation} onClick={() => operation && onOpen(operation)}><MethodBadge method={item.httpMethod} /><code>{libraryItemLabel(item)}</code><span>{item.serviceName}</span><b>→</b></button><button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${libraryItemLabel(item)} from Favorites`} title="Remove from Favorites" onClick={() => onRemoveFavourite(item)}><Icon name="close" /></button></div>;
          })}</div> : <EmptyState title={query ? 'No matching favorites' : 'No favorites yet'} text={query ? 'Try a different path, method, or service.' : 'Open an API and select Add to Favorites for quick access.'} action={!query ? <Button onClick={onBrowseCatalog}>Browse APIs</Button> : undefined} />
        )}
        {activeTab === 'recent' && (
          recentApis.filter((item) =>
            `${item.operation.method} ${item.operation.path} ${item.operation.serviceName} ${item.snapshotName}`.toLowerCase().includes(normalizedQuery)
          ).length ? <div className="saved-items">{recentApis.filter((item) =>
            `${item.operation.method} ${item.operation.path} ${item.operation.serviceName} ${item.snapshotName}`.toLowerCase().includes(normalizedQuery)
          ).map((item) => (
            <div className="saved-item recent-api-row" key={item.key}>
              <button type="button" className="saved-item-main" disabled={!item.available} onClick={() => onOpenRecent(item)}>
                <MethodBadge method={item.operation.method} />
                <code>{item.operation.path}</code>
                <span>{item.snapshotName} · {item.status === null ? item.outcome : `HTTP ${item.status}`}</span>
                <small>{new Date(item.createdAt).toLocaleString()}</small>
                <b>→</b>
              </button>
              <button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${item.operation.path} from Recent APIs`} onClick={() => onHideRecent(item.key)}><Icon name="close" /></button>
            </div>
          ))}</div> : <EmptyState title={query ? 'No matching recent APIs' : 'No recent APIs yet'} text={query ? 'Try another method, path, service, or snapshot.' : 'Execute an API and its latest result will appear here.'} action={!query ? <Button onClick={onBrowseCatalog}>Browse APIs</Button> : undefined} />
        )}
        {activeTab === 'hidden-apis' && (
          hiddenApis.length ? <div className="saved-items">{hiddenApis.map((item) => (
            <div className="saved-item hidden-api-item" key={libraryItemKey(item)}>
              <MethodBadge method={item.httpMethod} />
              <code>{libraryItemLabel(item)}</code>
              <span>{item.serviceName}</span>
              <button type="button" className="text-button" onClick={() => onUnhideApi(item)} aria-label={`Remove ${libraryItemLabel(item)} from hidden APIs`}>Unhide</button>
            </div>
          ))}</div> : <EmptyState title={query ? 'No matching hidden APIs' : 'No hidden APIs'} text={query ? 'Try a different path, method, or service.' : 'Hide an API from its request builder to remove it from your catalog. You can restore it here at any time.'} />
        )}
        {activeTab === 'saved-requests' && (
          savedRequests.length ? savedRequests.map((item, index) => (
            <div className="saved-item saved-request" key={String(item.id || index)}>
              <button type="button" className="saved-item-main" onClick={() => onEditSavedRequest(item)}>
                <MethodBadge method={String(item.method || 'GET')} /><span className="saved-request-name">{String(item.name || 'Request')}</span><code>{String(item.url || '')}</code><b>→</b>
              </button>
              <details className="library-item-actions saved-request-actions">
                <summary aria-label={`Actions for ${String(item.name || 'request')}`}>•••</summary>
                <div className="library-item-actions-menu">
                  <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEditSavedRequest(item); }}>Edit</button>
                  <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onDuplicateSavedRequest(item); }}>Duplicate</button>
                  <div className="overflow-divider" />
                  <button type="button" className="text-danger" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setSavedRequestToDelete(item); }}>Delete</button>
                </div>
              </details>
            </div>
          )) : <EmptyState title={query ? 'No matching saved requests' : 'No saved requests'} text={query ? 'Try another request name, method, or address.' : 'Create a standalone request and save it for future use.'} action={!query ? <Button onClick={onNewRequest}>New request</Button> : undefined} />
        )}
        {activeTab === 'collections' && library.collections.length > 0 && <p className="privacy-note">Exports contain API identities and request templates, not access tokens or environment values.</p>}
      </div>
      {collectionToDelete && (
        <ConfirmDialog
          request={{
            title: 'Delete this collection?',
            what: `Collection “${collectionToDelete.name}” and the ${collectionToDelete.items.length} API${collectionToDelete.items.length === 1 ? '' : 's'} saved in it`,
            where: 'Your Library on this computer',
            consequence: 'The collection is deleted. This cannot be undone. Favorites and catalog APIs are not affected.',
            confirmLabel: deleting ? 'Deleting…' : 'Delete collection',
            tone: 'destructive',
          }}
          busy={deleting}
          onCancel={() => setCollectionToDelete(null)}
          onConfirm={() => {
            setDeleting(true);
            void onDeleteCollection(collectionToDelete.id)
              .then((deleted) => { if (deleted) setCollectionToDelete(null); })
              .finally(() => setDeleting(false));
          }}
        />
      )}
      {savedRequestToDelete && (
        <ConfirmDialog
          request={{
            title: 'Delete this saved request?',
            what: `Saved request “${String(savedRequestToDelete.name || 'This request')}”`,
            where: 'Your Library on this computer',
            consequence: 'The request is permanently removed from your Library. This cannot be undone.',
            confirmLabel: deleting ? 'Deleting…' : 'Delete request',
            tone: 'destructive',
          }}
          busy={deleting}
          onCancel={() => setSavedRequestToDelete(null)}
          onConfirm={() => {
            setDeleting(true);
            void onDeleteSavedRequest(savedRequestToDelete)
              .then((deleted) => { if (deleted) setSavedRequestToDelete(null); })
              .finally(() => setDeleting(false));
          }}
        />
      )}
      {clearRecentConfirm && (
        <ConfirmDialog
          request={{
            title: 'Clear Recent APIs?',
            what: 'The global Recent APIs list',
            where: 'Your Library on this computer',
            consequence: 'The list is emptied. Per-API execution history and request details stay available.',
            confirmLabel: deleting ? 'Clearing…' : 'Clear history',
            tone: 'destructive',
          }}
          busy={deleting}
          onCancel={() => setClearRecentConfirm(false)}
          onConfirm={() => {
            setDeleting(true);
            void onClearRecent()
              .then(() => setClearRecentConfirm(false))
              .catch((error: unknown) => onNotify(errorMessage(error), 'error'))
              .finally(() => setDeleting(false));
          }}
        />
      )}
    </div>
  );
}
