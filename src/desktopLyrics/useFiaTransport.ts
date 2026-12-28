import { useCallback, useLayoutEffect, useRef } from 'react';
import type { Session } from './bridge';
import { useMediaControls } from './useMediaControls';

// Coordinate the editor's lyric clock with the external player without taking over music playback.
export function useFiaTransport(session: Session, active: boolean, offset: number) {
    const { connected, canPlayPause, caps, control, feedback } = useMediaControls(session, !active);
    const last = useRef<{ position: number; at: number } | null>(null);
    const { key, sessionId, duration, playing, hasTimeline } = session;
    const canSeek = Boolean(connected && key && caps?.seek && hasTimeline && duration > 0);
    const playable = canSeek && (playing || canPlayPause);
    useLayoutEffect(() => { last.current = null; }, [active, key, sessionId]);

    // The native acknowledgement can precede the next player timestamp. Suppress loop retries in that gap.
    const positionAt = useCallback((action: 'listen' | 'seek', time: number) => {
        if (!canSeek || !Number.isFinite(time - offset)) return false;
        const position = Math.min(duration, Math.max(0, time - offset));
        const at = performance.now();
        if (action === 'seek' && last.current?.position === position && at - last.current.at < 500) return false;
        if (!control(action, position)) return false;
        last.current = { position, at };
        return true;
    }, [canSeek, control, duration, offset]);
    const seek = useCallback((time: number) => positionAt('seek', time), [positionAt]);
    const listenFrom = useCallback((time: number) => {
        if (playable) positionAt('listen', time);
    }, [playable, positionAt]);
    const toggle = useCallback(() => { control(playing ? 'pause' : 'play'); }, [control, playing]);
    return { seek, listenFrom, toggle, playable, canSeek, canToggle: connected && canPlayPause, error: feedback?.text ?? '' };
}
