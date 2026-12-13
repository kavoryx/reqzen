import { useCallback, useEffect, useRef, useState } from 'react';
import type { Notice, Severity } from '../types/ui.ts';

export const NOTICE_CLOSE_MS = 420;

// How long a notice stays: longer for errors and for long messages, never more than 30 s.
export function noticeDuration(notice: Notice): number {
  return Math.max(notice.severity === 'error' ? 12000 : notice.action ? 10000 : 6000, Math.min(30000, notice.message.length * 80));
}

export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noticeClosing, setNoticeClosing] = useState(false);
  const [noticePaused, setNoticePaused] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const notify = useCallback((message: string, severity: Severity = 'info', action?: Notice['action']) => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setNoticePaused(false);
    setNoticeClosing(false);
    setNotice({ message, severity, ...(action ? { action } : {}) });
  }, []);
  const dismissNotice = useCallback(() => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    setNoticeClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setNotice(null);
      setNoticeClosing(false);
    }, NOTICE_CLOSE_MS);
  }, []);
  useEffect(() => () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);
  useEffect(() => {
    if (!notice || noticePaused || noticeClosing) return;
    const timer = window.setTimeout(dismissNotice, noticeDuration(notice));
    return () => window.clearTimeout(timer);
  }, [dismissNotice, notice, noticeClosing, noticePaused]);
  return { notice, noticeClosing, setNoticePaused, notify, dismissNotice };
}
