import { useCallback, useEffect, useRef, useState } from 'react';
import { isDesktop, listen, send, type MediaAction, type Session } from './bridge';
import i18n from '../i18n/config';

// src/desktopLyrics/useMediaControls.ts
export function useMediaControls(session: Session, disconnected: boolean) {
  const request = useRef(''), deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pending, setPending] = useState(false), [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    request.current = ''; clearTimeout(deadline.current); setPending(false); setFeedback(null);
    const unsubscribe = listen(message => {
      if (message.type !== 'transport' || !request.current || message.data.requestId !== request.current) return;
      request.current = ''; clearTimeout(deadline.current); setPending(false);
      setFeedback(message.data.success ? null : { text: message.data.message, error: true });
    });
    return () => { unsubscribe(); clearTimeout(deadline.current); request.current = ''; };
  }, [session.sessionId, session.key, disconnected]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 6000);
    return () => clearTimeout(timer);
  }, [feedback]);
  const connected = isDesktop() && Boolean(session.sessionId) && !disconnected;
  const caps = session.controls;
  const canPlayPause = Boolean(caps && (caps.toggle || (session.playing ? caps.pause : caps.play)));
  // 按钮和快捷输入共享请求锁，并在发送前按当前会话重新检查控制能力。
  const control = useCallback((action: MediaAction | 'seek' | 'listen', position?: number) => {
    const positioned = action === 'seek' || action === 'listen';
    const enabled = caps && (positioned ? caps.seek && Number.isFinite(position)
      : action === 'previous' || action === 'next' ? caps[action] : caps[action] || caps.toggle);
    if (!connected || !enabled || request.current) return false;
    const requestId = crypto.randomUUID();
    request.current = requestId; setPending(true); setFeedback(null);
    deadline.current = setTimeout(() => {
      if (request.current !== requestId) return;
      request.current = ''; setPending(false); setFeedback({ text: i18n.t('fia.transportTimeout', { lng: 'zh-CN' }), error: true });
    }, 6500);
    send('mediaControl', { requestId, sessionId: session.sessionId, songKey: session.key, action, ...(positioned ? { position } : {}) });
    return true;
  }, [connected, caps, session.sessionId, session.key]);
  return { connected, pending, feedback, caps, canPlayPause, control };
}
export type MediaControls = ReturnType<typeof useMediaControls>;
