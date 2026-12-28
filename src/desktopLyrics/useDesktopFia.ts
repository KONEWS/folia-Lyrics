import { useLayoutEffect, useRef, useState } from 'react';
import i18n from '../i18n/config';
import type { LyricData } from '../types';
import type { LyricPacket, Session } from './bridge';
import { requestFiaFile, type FiaDraft } from './fiaFiles';
import type { useDesktopSettingsModules } from './useDesktopSettingsModules';

// Keep the editor outside the song-keyed stage so a track change cannot discard a draft.
export function useDesktopFia(
    session: Session, packet: LyricPacket | null, lyrics: LyricData, offset: number,
    modules: ReturnType<typeof useDesktopSettingsModules>, panel: boolean, hidePanel: () => void, notify: (text: string) => void,
) {
    const [draft, setDraft] = useState<FiaDraft | null>(null);
    const opening = useRef(0);
    // A late file-dialog reply cannot replace a newer draft or reopen dismissed settings.
    useLayoutEffect(() => () => { opening.current++; }, [panel]);
    const failed = () => notify(i18n.t('fia.failed', { lng: 'zh-CN' }));
    const open = (next: FiaDraft) => modules.open('fia', () => {
        setDraft(previous => previous ?? next);
        hidePanel();
    }, error => {
        console.error('[DesktopFia] Editor could not load', error);
        failed();
    });
    const current = () => {
        opening.current++;
        if (!packet || !lyrics.lines.length || packet.key !== session.key) return;
        const title = session.title || packet.title || packet.source;
        open({
            title, lyrics, packet, songKey: session.key, sessionId: session.sessionId ?? '', offset,
            song: { title, artist: session.artist || packet.artist, album: session.album, durationMs: session.duration * 1000 },
        });
    };
    const external = async () => {
        const request = ++opening.current;
        modules.cancel();
        try {
            const result = await requestFiaFile('openFia');
            if (request !== opening.current || result.status === 'cancelled') return;
            if (result.status !== 'opened') return failed();
            const { parseFoliaLyricDocument } = await import('../utils/lyrics/foliaLyricDocument');
            if (request !== opening.current) return;
            const content = result.content.replace(/^\uFEFF/, '');
            const parsed = parseFoliaLyricDocument(content);
            if (!parsed?.lines.length) return failed();
            const original = { ...JSON.parse(content), lyrics: parsed };
            const offsetMs = original.offsetMs;
            open({
                title: result.name, lyrics: parsed, songKey: '', sessionId: '', original,
                offset: Number.isFinite(offsetMs) && Math.abs(offsetMs) <= 120_000 ? offsetMs / 1000 : 0,
            });
        } catch (error) {
            console.error('[DesktopFia] Could not open file', error);
            failed();
        }
    };
    return { draft, current, external, close: () => setDraft(null) };
}
