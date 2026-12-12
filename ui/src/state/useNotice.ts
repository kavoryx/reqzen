import { useCallback, useEffect, useState } from 'react';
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
  const notify = useCallback((message: string, severity: Severity = 'info', action?: Notice['action']) => {
    setNoticePaused(false);
    setNoticeClosing(false);
    setNotice({ message, severity, ...(action ? { action } : {}) });
  }, []);
  const dismissNotice = useCallback(() => {
    setNoticeClosing(true);
    window.setTimeout(() => {
      setNotice(null);
      setNoticeClosing(false);
    }, NOTICE_CLOSE_MS);
  }, []);
  useEffect(() => {
    if (!notice || noticePaused || noticeClosing) return;
    const timer = window.setTimeout(dismissNotice, noticeDuration(notice));
    return () => window.clearTimeout(timer);
  }, [dismissNotice, notice, noticeClosing, noticePaused]);
  return { notice, noticeClosing, setNoticePaused, notify, dismissNotice };
}
