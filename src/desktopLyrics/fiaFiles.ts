import type { LyricData } from '../types';
import type { FoliaLyricDocument } from '../utils/lyrics/foliaLyricDocument';
import { isDesktop, listen, send, type FiaFileResult, type LyricPacket, type Session } from './bridge';
import { sameLyricPacket } from './desktopStateEquality';

// A draft captures its original lyric packet. The host receives a suggested name, never a path.
export type FiaDraft = {
    title: string;
    lyrics: LyricData;
    songKey: string;
    sessionId: string;
    offset: number;
    packet?: LyricPacket;
    original?: FoliaLyricDocument;
    song?: FoliaLyricDocument['song'];
};

export function isCurrentDraft(draft: FiaDraft, session: Session, packet: LyricPacket | null) {
    if (!draft.packet || !packet || session.key !== draft.songKey || (session.sessionId ?? '') !== draft.sessionId) return false;
    // Cover art can arrive after the lyric file. It changes the palette, not the edited source.
    return draft.packet === packet || sameLyricPacket(draft.packet, { ...packet, cover: draft.packet.cover });
}

// Subscribe before dispatch so a synchronous failure or a cancelled dialog always resolves.
export function requestFiaFile(
    command: 'openFia' | 'saveFia',
    payload?: { name: string; content: string; apply: boolean; songKey: string; sessionId: string },
): Promise<FiaFileResult> {
    const requestId = crypto.randomUUID();
    if (!isDesktop()) return Promise.resolve({ requestId, status: 'failed' });
    return new Promise(resolve => {
        const done = (result: FiaFileResult) => {
            clearTimeout(timer);
            unsubscribe();
            resolve(result);
        };
        const unsubscribe = listen(message => {
            if (message.type === 'fiaFile' && message.data.requestId === requestId) done(message.data);
        });
        const timer = setTimeout(() => done({ requestId, status: 'failed' }), 10 * 60_000);
        try {
            send(command, { requestId, ...payload });
        } catch (error) {
            console.error('[FiaFiles] File request failed', error);
            done({ requestId, status: 'failed' });
        }
    });
}
