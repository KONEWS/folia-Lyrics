// @vitest-environment jsdom
import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDesktopSettingsSearchNavigation } from '../../../src/desktopLyrics/useDesktopSettingsSearchNavigation';
import type { DesktopSettingsSearchRequest } from '../../../src/types/desktopSettingsSearch';

// Reproduce the search deadline firing before a slow preview lets Chromium paint the next frame.
vi.mock('../../../src/i18n/config', () => ({ default: { t: (key: string) => key } }));

const request: DesktopSettingsSearchRequest = {
    sequence: 1,
    entry: {
        key: 'visualizer.nebbia.beat.nebbia.snowRide.strength.bump', section: 'visualizer', mode: 'nebbia',
        context: '风雪行车', fallback: '风雪行车', label: '颠簸强度',
    },
};

function Panel({ search, showSlider = true }: { search?: DesktopSettingsSearchRequest; showSlider?: boolean }) {
    const panel = useRef<HTMLDivElement>(null);
    const hint = useDesktopSettingsSearchNavigation(panel, search, 'visualizer');
    return createElement('div', { ref: panel },
        createElement('section', { 'data-beat-effect': 'nebbia.snowRide' },
            createElement('button', { role: 'switch' }, '风雪行车'),
            createElement('input', { type: 'range', 'aria-label': '落雪强度' }),
            showSlider && createElement('input', { type: 'range', 'aria-label': '颠簸强度' })),
        createElement('output', null, hint));
}

describe('desktop settings search when painting is delayed', () => {
    let root: Root;
    let host: HTMLDivElement;
    let sequence = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const target = () => host.querySelector('.desktop-settings-search-target');
    const hint = () => host.querySelector('output')?.textContent;

    const paint = () => {
        const [id, callback] = [...frames.entries()][0];
        frames.delete(id);
        act(() => callback(16));
    };

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.set(++sequence, callback);
            return sequence;
        });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
        frames.clear();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('finds the exact visible slider even if no frame was delivered before the deadline', () => {
        act(() => root.render(createElement(Panel, { search: request })));
        expect(frames.size).toBe(1);
        expect(target()).toBeNull();
        act(() => { vi.advanceTimersByTime(2500); });
        expect(target()).toBe(host.querySelector('[aria-label="颠簸强度"]'));
        expect(document.activeElement).toBe(target());
        expect(hint()).toBe('');
        expect(frames.size).toBe(0);
    });

    it('finishes a pending reveal without queuing another frame for a slow disclosure animation', () => {
        act(() => root.render(createElement(Panel, { search: request })));
        const group = host.querySelector('section')!;
        group.classList.add('st-unfold');
        group.dataset.open = '';
        Object.defineProperty(group, 'getAnimations', { value: () => [{ playState: 'running' }] });
        paint();
        expect(frames.size).toBe(1);
        expect(target()).toBeNull();
        act(() => { vi.advanceTimersByTime(2500); });
        expect(target()).toBe(host.querySelector('[aria-label="颠簸强度"]'));
        expect(frames.size).toBe(0);
        expect(hint()).toBe('');
    });

    it('does not take focus back at the deadline after a successful frame', () => {
        act(() => root.render(createElement(Panel, { search: request })));
        paint();
        expect(target()).toBe(host.querySelector('[aria-label="颠簸强度"]'));
        const button = host.querySelector('button')!;
        button.focus();
        act(() => { vi.advanceTimersByTime(2500); });
        expect(document.activeElement).toBe(button);
        expect(hint()).toBe('');
    });

    it('uses a visible prerequisite when the slider really is hidden', () => {
        act(() => root.render(createElement(Panel, { search: request, showSlider: false })));
        act(() => { vi.advanceTimersByTime(2500); });
        expect(document.activeElement).toBe(host.querySelector('[role="switch"]'));
        expect(hint()).toBe('desktopLyrics.settingsSearch.prerequisite');
        expect(frames.size).toBe(0);
    });

    it('still gives an unavailable hint for an unknown control', () => {
        const search = { ...request, entry: { ...request.entry, label: '未知控件', fallback: undefined } };
        act(() => root.render(createElement(Panel, { search })));
        act(() => { vi.advanceTimersByTime(2500); });
        expect(target()).toBe(host.querySelector('[role="switch"]'));
        expect(hint()).toBe('desktopLyrics.settingsSearch.unavailable');
        expect(frames.size).toBe(0);
    });

    it('never steals focus after navigation is cancelled', () => {
        act(() => root.render(createElement(Panel, { search: request })));
        act(() => root.render(createElement(Panel)));
        const button = host.querySelector('button')!;
        button.focus();
        act(() => { vi.advanceTimersByTime(3000); });
        expect(target()).toBeNull();
        expect(document.activeElement).toBe(button);
        expect(hint()).toBe('');
        expect(frames.size).toBe(0);
    });
});
