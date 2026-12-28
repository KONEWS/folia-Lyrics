import { useLayoutEffect, type RefObject } from 'react';
import { useMotionValue } from 'framer-motion';
import { playerBottomBarLiveOffset } from '../stores/motionSignals';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX } from '../utils/playerBottomBarLayout';

// src/desktopLyrics/useDesktopSubtitleLayout.ts
type ChromeLayout = { footerVisible: boolean; topVisible: boolean; fullscreen: boolean };

// The desktop window and its controls share one set of motion values with the lyric renderer.
export function useDesktopSubtitleLayout(
    root: RefObject<HTMLElement | null>,
    footer: RefObject<HTMLElement | null>,
    { footerVisible, topVisible, fullscreen }: ChromeLayout,
) {
    const top = useMotionValue(0);
    useLayoutEffect(() => {
        const offset = playerBottomBarLiveOffset.get(), hidden = usePlayerChromeSettingsStore.getState().hidePlayerProgressBar;
        return () => {
            playerBottomBarLiveOffset.set(offset);
            usePlayerChromeSettingsStore.setState({ hidePlayerProgressBar: hidden });
        };
    }, []);
    useLayoutEffect(() => {
        const surface = root.current, bar = footer.current;
        if (!surface || !bar) return;
        if (usePlayerChromeSettingsStore.getState().hidePlayerProgressBar !== !footerVisible) {
            usePlayerChromeSettingsStore.setState({ hidePlayerProgressBar: !footerVisible });
        }
        // 实际底栏几何驱动原版字幕的共享净空；只更新 MotionValue，不改变整幅渲染画布。
        const toolbar = surface.querySelector<HTMLElement>('.desktop-topbar-shell');
        const measure = () => {
            const bounds = surface.getBoundingClientRect();
            const inset = topVisible && toolbar ? Math.ceil(toolbar.getBoundingClientRect().bottom - bounds.top) + 8 : 8;
            if (top.get() !== inset) top.set(inset);
            const distance = bounds.bottom - bar.getBoundingClientRect().top;
            const offset = Math.max(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, Math.ceil(distance + 12) - PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX);
            if (playerBottomBarLiveOffset.get() !== offset) playerBottomBarLiveOffset.set(offset);
        };
        // Fullscreen can move the toolbar without resizing it, so ResizeObserver alone would miss the change.
        measure();
        // Both elements are already observed: a separate window resize listener duplicated the same forced geometry reads.
        const observer = new ResizeObserver(measure); observer.observe(surface); observer.observe(bar);
        if (toolbar) observer.observe(toolbar);
        return () => observer.disconnect();
    }, [root, footer, footerVisible, topVisible, fullscreen, top]);
    return top;
}
