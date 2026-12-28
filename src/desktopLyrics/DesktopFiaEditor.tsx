import { useCallback, useLayoutEffect, useState, type CSSProperties } from 'react';
import { useMotionValue, type MotionValue } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import FiaEditor, { type SaveStatus } from '../components/fiaEditor/FiaEditor';
import { SettingsKitThemeContext } from '../components/modal/settings/kit/kitTheme';
import { SheetButton, SheetLayerContext } from '../components/shared/Sheet';
import type { LyricData, Theme } from '../types';
import { resolveThemeFontStack, resolveThemeFontWeight, resolveThemeTranslationFontStack } from '../utils/fontStacks';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../utils/lyrics/foliaLyricDocument';
import { send, type LyricPacket, type Session } from './bridge';
import DesktopVisualLanguage from './DesktopVisualLanguage';
import { isCurrentDraft, requestFiaFile, type FiaDraft } from './fiaFiles';
import { useFiaTransport } from './useFiaTransport';

// Standalone editing does not follow or control the player until explicitly connected.
type Props = {
    draft: FiaDraft;
    session: Session;
    packet: LyricPacket | null;
    playbackTime: MotionValue<number>;
    disconnected: boolean;
    close: () => void;
};

const markDraft = (dirty: boolean) => send('fiaDraftDirty', dirty);

function Editor({ draft, session, packet, playbackTime, disconnected, close }: Props) {
    const { t } = useTranslation();
    const [preview, setPreview] = useState<Pick<Session, 'key' | 'sessionId'> | null>(null);
    const external = !!draft.original;
    const [detached, setDetached] = useState(false);
    const active = !detached && isCurrentDraft(draft, session, packet);
    // Coming back to the same title after a switch must not silently reattach a stale draft.
    useLayoutEffect(() => {
        if (!external && !active && !detached) setDetached(true);
    }, [external, active, detached]);
    const linked = external ? preview?.key === session.key && preview.sessionId === session.sessionId : active;
    const connected = linked && !disconnected && session.hasTimeline && !!session.key;
    const transport = useFiaTransport(session, connected, draft.offset);
    const clock = useMotionValue(connected ? Math.max(0, playbackTime.get() + draft.offset) : 0);
    useLayoutEffect(() => {
        if (preview && !linked) setPreview(null);
        if (!connected) return;
        const sync = (time: number) => clock.set(Math.max(0, time + draft.offset));
        sync(playbackTime.get());
        return playbackTime.on('change', sync);
    }, [linked, preview, connected, draft.offset, clock, playbackTime]);
    const seek = useCallback((time: number) => {
        if (transport.canSeek) return transport.seek(time);
        clock.set(time);
        return true;
    }, [clock, transport.canSeek, transport.seek]);

    // Preserve unknown envelope fields on save-as, replacing only the edited payload and timestamp.
    const save = async (lyrics: LyricData, apply: boolean): Promise<SaveStatus> => {
        if (apply && !active) return 'failed';
        const built = buildFoliaLyricDocument(lyrics, { song: draft.song, offsetMs: draft.offset * 1000 });
        const document = draft.original
            ? { ...draft.original, exportedAt: built.exportedAt, lyrics: built.lyrics }
            : built;
        let content = serializeFoliaLyricDocument(document);
        if (new Blob([content]).size > 8_000_000) content = JSON.stringify(document) + '\n';
        if (new Blob([content]).size > 8_000_000) return 'limit';
        const name = draft.title.replace(/\.fia$/i, '') + '.edited.fia';
        const result = await requestFiaFile('saveFia', {
            name, content, apply, songKey: draft.songKey, sessionId: draft.sessionId,
        });
        return result.status === 'opened' ? 'failed' : result.status;
    };
    const previewControl = external && session.controls?.seek && session.hasTimeline && !disconnected
        ? <SheetButton aria-pressed={linked} onClick={() => setPreview(linked ? null : { key: session.key, sessionId: session.sessionId })}>
            {t(linked ? 'fia.disconnect' : 'fia.connect')}
        </SheetButton> : null;
    return <FiaEditor entry={draft} active={external || active} allowApply={!external} clock={clock}
        playing={connected && session.playing} previewControl={previewControl} {...transport}
        seek={seek} onDirtyChange={markDraft} close={close} save={save} />;
}

// Keep the dialog inside the desktop palette and high-contrast surface, like the style studio.
export default function DesktopFiaEditor({ theme, subtitleTheme, ...props }: Props & { theme: Theme; subtitleTheme: Theme }) {
    const [layer, setLayer] = useState<HTMLDivElement | null>(null);
    return <DesktopVisualLanguage>
        <div ref={setLayer} data-desktop-fia style={{
            '--fia-font': resolveThemeFontStack(theme),
            '--fia-weight': resolveThemeFontWeight(theme, 600),
            '--fia-translation-font': resolveThemeTranslationFontStack(subtitleTheme),
            '--fia-translation-weight': resolveThemeFontWeight(subtitleTheme, 400),
        } as CSSProperties} />
        <SheetLayerContext.Provider value={layer}>
            <SettingsKitThemeContext.Provider value={{ isDaylight: false, theme }}>
                <Editor {...props} />
            </SettingsKitThemeContext.Provider>
        </SheetLayerContext.Provider>
    </DesktopVisualLanguage>;
}
