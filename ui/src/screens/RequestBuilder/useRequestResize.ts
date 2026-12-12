// Extracted from RequestDialog (step S06). Code is unchanged; state and handlers now live in this hook.
import { api } from '../../api/client';
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export function useRequestResize() {
  const [requestSplit, setRequestSplit] = useState(52);
  const [requestWidth, setRequestWidth] = useState<number | null>(null);
  const [requestRight, setRequestRight] = useState(0);
  const [requestHeight, setRequestHeight] = useState<number | null>(null);
  const [requestBottom, setRequestBottom] = useState(0);
  const resizeStart = useRef<{ pointerY: number; height: number; bottom: number; edge: 'top' | 'bottom' } | null>(null);
  const widthResizeStart = useRef<{ pointerX: number; width: number; right: number; edge: 'left' | 'right' } | null>(null);
  const splitResizeStart = useRef<{ pointerX: number; split: number } | null>(null);
  const requestPanelRef = useRef<HTMLElement | null>(null);
  const maximumRequestHeight = () => Math.max(320, window.innerHeight - (api.platform === 'win' ? 64 : 16));
  const minimumRequestHeight = () => Math.min(360, maximumRequestHeight());
  const maximumRequestWidth = () => Math.max(320, window.innerWidth - 16);
  const minimumRequestWidth = () => Math.min(720, maximumRequestWidth());
  const availableRequestHeight = () => maximumRequestHeight() - requestBottom;
  const resizeRequest = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStart.current) return;
    const delta = event.clientY - resizeStart.current.pointerY;
    if (resizeStart.current.edge === 'top') {
      const next = resizeStart.current.height - delta;
      setRequestHeight(Math.min(availableRequestHeight(), Math.max(minimumRequestHeight(), next)));
      return;
    }
    const nextBottom = Math.min(
      maximumRequestHeight() - minimumRequestHeight(),
      Math.max(0, resizeStart.current.bottom - delta),
    );
    const appliedDelta = resizeStart.current.bottom - nextBottom;
    setRequestBottom(nextBottom);
    setRequestHeight(Math.min(maximumRequestHeight() - nextBottom,
      Math.max(minimumRequestHeight(), resizeStart.current.height + appliedDelta)));
  };
  const startRequestResize = (event: ReactPointerEvent<HTMLDivElement>, edge: 'top' | 'bottom') => {
    event.preventDefault();
    const panel = requestPanelRef.current;
    if (!panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStart.current = { pointerY: event.clientY, height: panel.getBoundingClientRect().height, bottom: requestBottom, edge };
  };
  const resizeRequestWidth = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!widthResizeStart.current) return;
    const delta = event.clientX - widthResizeStart.current.pointerX;
    const { edge, width, right } = widthResizeStart.current;
    if (edge === 'left') {
      setRequestWidth(Math.min(maximumRequestWidth() - right, Math.max(minimumRequestWidth(), width - delta)));
      return;
    }
    const nextWidth = Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), width + delta));
    setRequestWidth(nextWidth);
    setRequestRight(Math.max(0, right - (nextWidth - width)));
  };
  const startRequestWidthResize = (event: ReactPointerEvent<HTMLDivElement>, edge: 'left' | 'right') => {
    event.preventDefault();
    const panel = requestPanelRef.current;
    if (!panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    widthResizeStart.current = { pointerX: event.clientX, width: panel.getBoundingClientRect().width, right: requestRight, edge };
  };
  const resizeRequestSplit = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!splitResizeStart.current) return;
    const panelWidth = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
    const usableWidth = Math.max(1, panelWidth - 10);
    const deltaPercent = ((event.clientX - splitResizeStart.current.pointerX) / usableWidth) * 100;
    const minPercent = Math.min(42, Math.max(28, (320 / usableWidth) * 100));
    setRequestSplit(Math.min(100 - minPercent, Math.max(minPercent, splitResizeStart.current.split + deltaPercent)));
  };
  const startRequestSplitResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    splitResizeStart.current = { pointerX: event.clientX, split: requestSplit };
  };
  return { requestSplit, setRequestSplit, requestWidth, setRequestWidth, requestRight, setRequestRight, requestHeight, setRequestHeight, requestBottom, setRequestBottom, resizeStart, widthResizeStart, splitResizeStart, requestPanelRef, maximumRequestHeight, minimumRequestHeight, maximumRequestWidth, minimumRequestWidth, availableRequestHeight, resizeRequest, startRequestResize, resizeRequestWidth, startRequestWidthResize, resizeRequestSplit, startRequestSplitResize };
}
