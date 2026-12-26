import { useCallback, useEffect, useRef } from 'react';

/**
 * Smart chat auto-scroll hook:
 * - Scrolls to the latest message when opening a conversation or sending a message.
 * - Uses double requestAnimationFrame so multi-line/wrapped replies settle before scrolling.
 * - Tracks layout/height changes via ResizeObserver while pinned to the bottom.
 * - Scrolls to the bottom on incoming replies ONLY if the user is already near the bottom.
 * - Never interrupts a user manually scrolling up through history on background refreshes.
 */
export function useChatAutoScroll(params: {
  conversationId: string;
  messageCount: number;
  ready: boolean;
  forceScrollTick: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const lastConvIdRef = useRef('');
  const lastCountRef = useRef(0);
  const lastForceTickRef = useRef(0);

  const scrollToBottom = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stickToBottomRef.current = true;
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !params.ready || !params.conversationId) return;

    const convChanged = params.conversationId !== lastConvIdRef.current;
    const forced = params.forceScrollTick !== lastForceTickRef.current;
    const hasNewMessages = params.messageCount > lastCountRef.current;

    if (convChanged || forced || (hasNewMessages && stickToBottomRef.current)) {
      let raf1 = 0;
      let raf2 = 0;
      scrollToBottom();
      raf1 = requestAnimationFrame(() => {
        scrollToBottom();
        raf2 = requestAnimationFrame(() => {
          scrollToBottom();
        });
      });

      lastConvIdRef.current = params.conversationId;
      lastCountRef.current = params.messageCount;
      lastForceTickRef.current = params.forceScrollTick;

      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    lastConvIdRef.current = params.conversationId;
    lastCountRef.current = params.messageCount;
    lastForceTickRef.current = params.forceScrollTick;
  }, [params.conversationId, params.messageCount, params.ready, params.forceScrollTick, scrollToBottom]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [params.ready, scrollToBottom]);

  return { containerRef, handleScroll };
}
