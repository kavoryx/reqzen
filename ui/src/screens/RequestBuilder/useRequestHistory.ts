// Extracted from RequestDialog (step S06). Code is unchanged; state and handlers now live in this hook.
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { resultError } from '../../lib/results.ts';
import type { Operation } from '../../types/api.ts';
import type { RequestHistoryEntry } from '../../types/request.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

export function useRequestHistory({ operation, workspaceId, response, valueToUse }: { operation: Operation; workspaceId: string; response: Record<string, unknown> | null; valueToUse: unknown }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyScope, setHistoryScope] = useState<'request' | 'workspace' | 'pinned' | 'all'>('request');
  const [historyEntries, setHistoryEntries] = useState<RequestHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyPage, setHistoryPage] = useState(0);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [selectedHistory, setSelectedHistory] = useState<RequestHistoryEntry | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [propertyStatus, setPropertyStatus] = useState('');
  const [exportConfirm, setExportConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [historyClearTarget, setHistoryClearTarget] = useState<'request' | 'workspace' | null>(null);
  const [compareHistory, setCompareHistory] = useState(false);
  const historyRequestSequence = useRef(0);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const refreshHistory = useCallback(async () => {
    const sequence = ++historyRequestSequence.current;
    setHistoryBusy(true);
    setHistoryError('');
    try {
      const result = record(await api.listRequestHistory({
        ...(historyScope === 'all' ? {} : { workspaceId }),
        operationId: historyScope === 'request' ? operation.operationId : '',
        pinned: historyScope === 'pinned',
        query: historyQuery,
        limit: 25,
        offset: historyPage * 25,
      }));
      if (sequence !== historyRequestSequence.current) return;
      setHistoryEntries(arrayOf<RequestHistoryEntry>(result.entries));
      setHistoryTotal(typeof result.total === 'number' ? result.total : 0);
    } catch (error) {
      if (sequence === historyRequestSequence.current) setHistoryError(errorMessage(error));
    } finally {
      if (sequence === historyRequestSequence.current) setHistoryBusy(false);
    }
  }, [historyPage, historyQuery, historyScope, operation.operationId, workspaceId]);
  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory, response?.historyId]);
  useEffect(() => {
    if (response?.historyId) setSelectedHistory(null);
  }, [response?.historyId]);
  useEffect(() => {
    if (!historyOpen) setSelectedHistory(null);
  }, [historyOpen]);
  useEffect(() => {
    if (!historyOpen || valueToUse) return;
    const closeHistory = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setHistoryOpen(false);
      historyButtonRef.current?.focus();
    };
    window.addEventListener('keydown', closeHistory, true);
    return () => window.removeEventListener('keydown', closeHistory, true);
  }, [historyOpen, valueToUse]);
  const selectHistory = async (id: string) => {
    setHistoryError('');
    setExportConfirm(false);
    setDeleteConfirm(false);
    setCompareHistory(false);
    try {
      const result = record(await api.getRequestHistory(id));
      const entry = record(result.entry);
      setSelectedHistory(Object.keys(entry).length > 0 ? entry as unknown as RequestHistoryEntry : null);
    } catch (error) {
      setSelectedHistory(null);
      setHistoryError(errorMessage(error));
    }
  };
  const pinHistory = async () => {
    if (!selectedHistory) return;
    try {
      const result = record(await api.pinRequestHistory({ id: selectedHistory.id, pinned: !selectedHistory.pinned }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshHistory();
      await selectHistory(selectedHistory.id);
    } catch (error) {
      setHistoryError(errorMessage(error));
    }
  };
  const deleteHistory = async () => {
    if (!selectedHistory) return;
    try {
      const result = record(await api.deleteRequestHistory(selectedHistory.id));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setSelectedHistory(null);
      await refreshHistory();
    } catch (error) {
      setHistoryError(errorMessage(error));
    }
  };
  return { historyOpen, setHistoryOpen, historyScope, setHistoryScope, historyEntries, setHistoryEntries, historyQuery, setHistoryQuery, historyPage, setHistoryPage, historyTotal, setHistoryTotal, selectedHistory, setSelectedHistory, historyBusy, setHistoryBusy, historyError, setHistoryError, propertyStatus, setPropertyStatus, exportConfirm, setExportConfirm, deleteConfirm, setDeleteConfirm, historyClearTarget, setHistoryClearTarget, compareHistory, setCompareHistory, historyRequestSequence, historyButtonRef, refreshHistory, selectHistory, pinHistory, deleteHistory };
}
