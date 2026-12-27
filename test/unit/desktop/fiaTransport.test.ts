// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY, type Session } from '../../../src/desktopLyrics/bridge';
import { useFiaTransport } from '../../../src/desktopLyrics/useFiaTransport';

// Exercise the real request lock, host reply correlation and offset conversion without media access.
vi.mock('../../../src/i18n/config', () => ({ default: { t: (key: string) => key } }));
const session: Session = {
    ...EMPTY, key: 'song', sessionId: 'player', duration: 90, hasTimeline: true,
    controls: { play: true, pause: true, toggle: true, previous: true, next: true, seek: true },
};
const postMessage = vi.fn();
const webview = Object.assign(new EventTarget(), { postMessage });
let root: Root;
let transport: ReturnType<typeof useFiaTransport>;
function Probe({ current, active, offset }: { current: Session; active: boolean; offset: number }) {
    transport = useFiaTransport(current, active, offset);
    return null;
}
function render(current = session, active = true, offset = 0.3) {
    act(() => root.render(createElement(Probe, { current, active, offset })));
}
const sent = () => postMessage.mock.lastCall?.[0].value;
const reply = (success = true, requestId = sent().requestId) => act(() => {
    webview.dispatchEvent(new MessageEvent('message', {
        data: { type: 'transport', data: { requestId, success, message: 'player unavailable' } },
    }));
});

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('chrome', { webview });
    postMessage.mockClear();
    root = createRoot(document.createElement('div'));
});
afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('FIA external playback', () => {
    it('converts lyric seconds and bounds positions within the active track', () => {
        render();
        expect(transport.playable).toBe(true);
        act(() => transport.listenFrom(4.3));
        expect(sent()).toMatchObject({ sessionId: 'player', songKey: 'song', action: 'listen', position: 4 });
        reply();
        act(() => transport.seek(0));
        expect(sent()).toMatchObject({ action: 'seek', position: 0 });
        reply();
        render(session, true, -0.25);
        act(() => transport.seek(2));
        expect(sent()).toMatchObject({ action: 'seek', position: 2.25 });
        reply();
        act(() => transport.seek(150));
        expect(sent()).toMatchObject({ action: 'seek', position: 90 });
        reply();
        act(() => transport.toggle());
        expect(sent().action).toBe('play');
        expect(sent()).not.toHaveProperty('position');
    });

    it('blocks invalid, inactive and unsupported requests, allowing an independent pause', () => {
        render();
        act(() => { transport.seek(NaN); transport.listenFrom(Infinity); });
        render(session, false);
        expect(transport.playable).toBe(false);
        act(() => { transport.seek(1); transport.listenFrom(2); transport.toggle(); });
        render({ ...session, playing: true, controls: { ...session.controls!, seek: undefined } });
        expect(transport.playable).toBe(false);
        act(() => { transport.seek(1); transport.listenFrom(2); });
        expect(postMessage).not.toHaveBeenCalled();
        expect(transport.canToggle).toBe(true);
        act(() => transport.toggle());
        expect(sent().action).toBe('pause');
    });

    it('coalesces pending and repeated loop seeks and releases the lock on timeout', () => {
        render();
        act(() => { expect(transport.seek(2.5)).toBe(true); });
        reply(true, 'unrelated');
        act(() => { expect(transport.seek(5)).toBe(false); transport.toggle(); });
        expect(postMessage).toHaveBeenCalledTimes(1);
        reply();
        act(() => { expect(transport.seek(2.5)).toBe(false); });
        expect(postMessage).toHaveBeenCalledTimes(1);
        act(() => { vi.advanceTimersByTime(500); });
        act(() => { expect(transport.seek(2.5)).toBe(true); });
        expect(postMessage).toHaveBeenCalledTimes(2);
        act(() => { vi.advanceTimersByTime(6500); });
        expect(transport.error).toBe('fia.transportTimeout');
        act(() => transport.seek(2.5));
        expect(postMessage).toHaveBeenCalledTimes(3);
        reply(false);
        expect(transport.error).toBe('player unavailable');
    });

    it('does not carry pending operations, throttling or errors between songs', () => {
        render();
        act(() => transport.seek(2.5));
        const previous = sent().requestId;
        render({ ...session, key: 'replacement' });
        act(() => transport.seek(2.5));
        expect(sent().songKey).toBe('replacement');
        reply(false, previous);
        expect(transport.error).toBe('');
        reply(false);
        expect(transport.error).toBe('player unavailable');
        render(session);
        expect(transport.error).toBe('');
    });
});
