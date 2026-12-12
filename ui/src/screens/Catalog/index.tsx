// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { Menu } from '../../components/Menu.tsx';
import { Icon } from '../../components/Icon/index.tsx';
import { useContextMenu } from '../../components/ContextMenu/index.tsx';
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea.tsx';
import { MethodBadge, OperationStatusBadges, PermissionChips } from '../../components/Badge.tsx';
import { applyCatalogFilters, countByProtocol, graphqlInfo, kindLabel, pathLabel, type ProtocolFilter } from '../../lib/graphqlCatalog.ts';
import { apiFieldValue, fieldId, moveApiField } from '../../lib/snapshot.ts';
import type { ApiFieldDefinition, Operation, Service,  } from '../../types/api.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';

export function Catalog({
  operations: allOperations,
  services,
  apiFields,
  onReorderFields,
  onConfigureFields,
  onExportSnapshot,
  selectedService,
  serviceName,
  onSelectService,
  onOpenOperation,
  onHideOperation,
  onNewRequest,
  snapshotName,
  aiIds,
  aiMessage,
  aiSearching,
  search,
  onSearch,
  onAiSearch,
  columnWidths,
  onColumnWidths,
}: {
  operations: Operation[];
  services: Service[];
  apiFields: ApiFieldDefinition[];
  onReorderFields: (fields: ApiFieldDefinition[]) => Promise<boolean>;
  onConfigureFields: () => void;
  onExportSnapshot: () => void;
  selectedService: string;
  serviceName: string;
  onSelectService: (serviceId: string) => void;
  onOpenOperation: (operation: Operation) => void;
  onHideOperation: (operation: Operation) => void;
  onNewRequest: () => void;
  snapshotName: string;
  aiIds: string[];
  aiMessage: string;
  aiSearching: boolean;
  search: string;
  onSearch: (value: string) => void;
  onAiSearch: () => void;
  columnWidths: number[] | null;
  onColumnWidths: (widths: number[]) => void;
}) {
  const rowMenu = useContextMenu();
  // Protocol chips and the permission filter appear only when the catalog has GraphQL operations, so REST-only catalogs look as before.
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>('all');
  const [permissionOnly, setPermissionOnly] = useState(false);
  const protocolCounts = useMemo(() => countByProtocol(allOperations), [allOperations]);
  const hasGraphql = protocolCounts.graphql > 0;
  const operations = useMemo(() => (hasGraphql ? applyCatalogFilters(allOperations, protocolFilter, permissionOnly) : allOperations), [allOperations, hasGraphql, protocolFilter, permissionOnly]);
  const [servicesCollapsed, setServicesCollapsed] = useState(false);
  const [servicesSide, setServicesSide] = useState<'left' | 'right'>('left');
  const [serviceWidth, setServiceWidth] = useState(220);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [draggedColumn, setDraggedColumn] = useState('');
  const catalogActionsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (catalogActionsRef.current && !catalogActionsRef.current.contains(event.target as Node)) catalogActionsRef.current.open = false;
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, []);
  const aiSet = useMemo(() => new Set(aiIds), [aiIds]);
  const visibleFields = apiFields.filter((field) => field.visible);
  const requestBuilderQuery = search.trim().split(/\s+/).length >= 3
    && /\b(create|add|update|edit|delete|remove|get|fetch|find|retrieve|list|show|send|upload|download)\b/i.test(search);
  const pageCount = Math.max(1, Math.ceil(operations.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageOperations = operations.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageStart = operations.length ? (currentPage - 1) * pageSize + 1 : 0;
  const pageEnd = Math.min(currentPage * pageSize, operations.length);
  const columnCount = visibleFields.length;
  const defaultColumnWidth = (field: ApiFieldDefinition) => {
    if (field.key === 'httpMethod') return 62;
    if (field.key === 'pathTemplate') return 260;
    if (field.key === 'summary' || field.key === 'description') return 320;
    if (field.key === 'contractVersion') return 80;
    return 140;
  };
  const [catalogColumnWidths, setCatalogColumnWidths] = useState<number[]>(() => [
    ...visibleFields.map((field, index) => columnWidths?.[index] ?? defaultColumnWidth(field)),
  ]);
  useEffect(() => setPage(1), [search, selectedService, protocolFilter, permissionOnly]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    setCatalogColumnWidths((current) => Array.from({ length: columnCount }, (_, index) =>
      current[index] ?? defaultColumnWidth(visibleFields[index])));
  }, [columnCount, apiFields]);
  const visiblePageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1)
    .filter((number) => number === 1 || number === pageCount || Math.abs(number - currentPage) <= 1);
  const columnsStyle: CSSProperties = {
    gridTemplateColumns: catalogColumnWidths.map((width) => `${width}px`).join(' '),
    minWidth: `${catalogColumnWidths.reduce((total, width) => total + width, 0) + (catalogColumnWidths.length - 1) * 12}px`,
  };
  const resizeColumn = (index: number, event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = catalogColumnWidths[index];
    const move = (moveEvent: PointerEvent) => {
      setCatalogColumnWidths((current) => current.map((width, currentIndex) =>
        currentIndex === index ? Math.max(60, Math.min(1200, startWidth + moveEvent.clientX - startX)) : width));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      setCatalogColumnWidths((current) => {
        onColumnWidths(current);
        return current;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const resizeColumnWithKeyboard = (index: number, direction: number) => {
    const next = catalogColumnWidths.map((width, currentIndex) =>
      currentIndex === index ? Math.max(60, Math.min(1200, width + direction * 10)) : width);
    setCatalogColumnWidths(next);
    onColumnWidths(next);
  };
  const startServiceResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = serviceWidth;
    const direction = servicesSide === 'left' ? 1 : -1;
    const move = (moveEvent: PointerEvent) => {
      setServiceWidth(Math.max(180, Math.min(420, startWidth + (moveEvent.clientX - startX) * direction)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  return (
    <div className="catalog-page">
      <div className="page-heading">
        <div><p className="breadcrumb">WORKSPACE <span>/</span> CATALOG</p><h1>API catalog</h1><p className="page-description">Browse and prepare requests across your services.</p></div>
      </div>
      {aiMessage && <div className="ai-search-message" role="status">{aiMessage}</div>}
      <div className={`catalog-layout services-${servicesSide} ${servicesCollapsed ? 'services-collapsed' : ''}`} style={{ '--service-width': `${serviceWidth}px` } as CSSProperties}>
        <aside className="service-list" aria-label="Services">
          <p className="section-overline"><span>SERVICES · {services.length}</span><span className="service-controls"><button type="button" aria-label={`Move services to ${servicesSide === 'left' ? 'right' : 'left'}`} onClick={() => setServicesSide((side) => side === 'left' ? 'right' : 'left')}><Icon name="swap" /></button><button type="button" aria-label="Collapse services" onClick={() => setServicesCollapsed(true)}><Icon name="chevron-left" /></button></span></p>
          <button className={`service-row ${selectedService === '' ? 'selected' : ''}`} onClick={() => onSelectService('')} type="button"><span className="service-bullet"><Icon name="service" /></span>All services <span className="service-count">{operations.length}</span></button>
          {services.map((service) => (
            <button key={service.serviceId} className={`service-row ${selectedService === service.serviceId ? 'selected' : ''}`} onClick={() => onSelectService(service.serviceId)} type="button">
              <span className="service-bullet"><Icon name="service" /></span><span className="service-name">{service.name}</span>
            </button>
          ))}
          <div className="service-list-bottom"><span className="status-dot" />Snapshot ready</div>
        </aside>
        {!servicesCollapsed && <div className="panel-resizer services-resizer" role="separator" aria-label="Resize services" aria-orientation="vertical" onPointerDown={startServiceResize} />}
        {servicesCollapsed && <button className="services-expand" type="button" aria-label="Expand services" onClick={() => setServicesCollapsed(false)}><Icon name="chevron-right" /></button>}
        <section className="operation-list" aria-label="API operations">
          <div className="operation-list-head">
            <div><h2>{serviceName}</h2><p>{operations.length} operations{snapshotName ? ` · ${snapshotName}` : ''}</p></div>
            <div className="operation-list-tools">
              <Menu ref={catalogActionsRef} className="catalog-actions">
                <summary aria-label="Catalog actions" title="Catalog actions"><span aria-hidden="true">•••</span></summary>
                <div className="catalog-actions-menu" role="menu">
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onNewRequest(); }}>New request</button>
                  <div className="overflow-divider" />
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onConfigureFields(); }}>Configure fields</button>
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onExportSnapshot(); }}>Export snapshot</button>
                </div>
              </Menu>
            </div>
          </div>
          <div className="catalog-command-area">
            <div className="catalog-command" role="search">
              <span className="catalog-command-icon" aria-hidden="true"><Icon name="search" /></span>
              <AutoGrowTextarea
                rows={1}
                aria-label="Search APIs or describe the request to build"
                aria-describedby="catalog-command-hint"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                placeholder="Search APIs or describe a request…"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    onAiSearch();
                  } else if (event.key === 'Escape' && search) {
                    event.preventDefault();
                    onSearch('');
                  }
                }}
              />
              {search && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => onSearch('')}><Icon name="close" /></button>}
              <button type="button" className="catalog-command-action" onClick={onAiSearch} disabled={aiSearching || !search.trim()} aria-busy={aiSearching}>
                {aiSearching ? 'Finding…' : requestBuilderQuery ? 'Build request' : 'Open best match'}
                {!aiSearching && <span aria-hidden="true">↵</span>}
              </button>
            </div>
            <div className="catalog-command-hint" id="catalog-command-hint">
              <span>Filter by path, method, or service — or describe what you want to do.</span>
              <span><kbd>Enter</kbd> to open <span aria-hidden="true">·</span> <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</span>
            </div>
          </div>
          {hasGraphql && (
            <div className="catalog-filters" role="group" aria-label="Filter by protocol">
              {([['all', `All · ${allOperations.length}`], ['rest', `REST · ${protocolCounts.rest}`], ['graphql', `GraphQL · ${protocolCounts.graphql}`]] as [ProtocolFilter, string][]).map(([value, label]) => (
                <button key={value} type="button" className="catalog-filter" aria-pressed={protocolFilter === value} onClick={() => setProtocolFilter(value)}>{label}</button>
              ))}
              <button type="button" className="catalog-filter" aria-pressed={permissionOnly} onClick={() => setPermissionOnly((value) => !value)}>Needs permission…</button>
            </div>
          )}
          {operations.length ? (
            <div className="operation-table custom-columns">
              <div className="operation-table-head" style={columnsStyle}>
                {visibleFields.map((field, index) => (
                  <span
                    className={`catalog-column-heading ${draggedColumn === fieldId(field) ? 'dragging' : ''}`}
                    key={fieldId(field)}
                    draggable
                    title={`Drag ${field.label} left or right to reorder`}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', fieldId(field));
                      setDraggedColumn(fieldId(field));
                    }}
                    onDragEnd={() => setDraggedColumn('')}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const sourceId = event.dataTransfer.getData('text/plain') || draggedColumn;
                      const targetId = fieldId(field);
                      if (sourceId === targetId) return;
                      const sourceVisibleIndex = visibleFields.findIndex((entry) => fieldId(entry) === sourceId);
                      const targetVisibleIndex = visibleFields.findIndex((entry) => fieldId(entry) === targetId);
                      void onReorderFields(moveApiField(apiFields, sourceId, targetId)).then((ok) => {
                        if (!ok) return;
                        setCatalogColumnWidths((current) => {
                          const next = [...current];
                          if (sourceVisibleIndex >= 0 && targetVisibleIndex >= 0) {
                            const [width] = next.splice(sourceVisibleIndex, 1);
                            next.splice(targetVisibleIndex, 0, width);
                          }
                          onColumnWidths(next);
                          return next;
                        });
                      });
                      setDraggedColumn('');
                    }}
                  >
                    <span>{field.label}</span>
                    <span
                      className="column-resizer"
                      role="separator"
                      aria-label={`Resize ${field.label} column`}
                      aria-orientation="vertical"
                      aria-valuenow={catalogColumnWidths[index] ?? defaultColumnWidth(field)}
                      aria-valuemin={60}
                      aria-valuemax={1200}
                      tabIndex={0}
                      onPointerDown={(event) => resizeColumn(index, event)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                          event.preventDefault();
                          resizeColumnWithKeyboard(index, event.key === 'ArrowRight' ? 1 : -1);
                        }
                      }}
                    />
                  </span>
                ))}
              </div>
              <div className="operation-rows">
              {pageOperations.map((operation) => (
                <div className="operation-row-wrap" key={operation.operationId}>
                <button className={`operation-row ${aiSet.has(operation.operationId) ? 'ai-suggested' : ''}`} type="button" style={columnsStyle} onClick={() => onOpenOperation(operation)} {...rowMenu.bind(() => [
                  { id: 'open', label: 'Open request', onSelect: () => onOpenOperation(operation) },
                  { id: 'copy', label: 'Copy path', onSelect: () => { void navigator.clipboard?.writeText(operation.pathTemplate).catch(() => undefined); } },
                  { id: 'hide', label: 'Hide from catalog', separatorBefore: true, onSelect: () => onHideOperation(operation) },
                ])}>
                  {visibleFields.map((field) => {
                    const value = apiFieldValue(operation, field);
                    if (field.kind === 'operation' && field.key === 'httpMethod') return <MethodBadge key={`${field.kind}:${field.key}`} method={kindLabel(operation)} />;
                    if (field.kind === 'operation' && field.key === 'pathTemplate') return (
                      <span className="operation-path" key={`${field.kind}:${field.key}`}>
                        <code>{graphqlInfo(operation) ? pathLabel(operation) : value}</code>
                        {graphqlInfo(operation) && <small className="operation-endpoint">POST {operation.pathTemplate}</small>}
                        <span className="operation-path-badges">
                          <OperationStatusBadges operation={operation} />
                          {graphqlInfo(operation) && <PermissionChips permissions={graphqlInfo(operation)?.permissions || []} dynamic={graphqlInfo(operation)?.dynamicPermission} />}
                          {aiSet.has(operation.operationId) && <span className="ai-badge">AI suggested</span>}
                        </span>
                      </span>
                    );
                    if (field.kind === 'operation' && field.key === 'summary') return (
                      <span className="operation-summary" key={`${field.kind}:${field.key}`}>
                        <strong>{value}</strong>
                        <small>{operation.description || 'No API description available.'}</small>
                        {operation.documentationSource && <em>{operation.documentationSource === 'spec' ? 'Source documentation' : operation.documentationSource === 'template' ? 'Factual fallback' : 'AI-generated'}</em>}
                      </span>
                    );
                    return (
                      <span className={`operation-custom-field operation-field-${field.key}`} key={`${field.kind}:${field.key}`} title={`${field.label}: ${value}`}>
                        {value}
                      </span>
                    );
                  })}
                </button>
                <button
                  className="operation-hide-action"
                  type="button"
                  aria-label={`Hide ${operation.httpMethod} ${operation.pathTemplate} from catalog`}
                  title="Hide from catalog"
                  onClick={() => onHideOperation(operation)}
                >Hide</button>
                </div>
              ))}
              </div>
              {rowMenu.menu}
              <nav className="catalog-pagination" aria-label="Catalog pages">
                <span className="pagination-summary">{pageStart}–{pageEnd} of {operations.length}</span>
                <label className="pagination-size">Rows
                  <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                <div className="pagination-controls">
                  <button type="button" aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><Icon name="chevron-left" /></button>
                  {visiblePageNumbers.map((number, index) => (
                    <span className="pagination-page-wrap" key={number}>
                      {index > 0 && number - visiblePageNumbers[index - 1] > 1 && <span className="pagination-gap" aria-hidden="true">…</span>}
                      <button type="button" className={number === currentPage ? 'active' : ''} aria-label={`Page ${number}`} aria-current={number === currentPage ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>
                    </span>
                  ))}
                  <button type="button" aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}><Icon name="chevron-right" /></button>
                </div>
              </nav>
            </div>
          ) : (
            <div className="empty-list"><span className="empty-icon"><Icon name="search" /></span><h3>No matching APIs</h3><p>Try a different search or select another service.</p></div>
          )}
        </section>
      </div>
    </div>
  );
}
