import { isDesktop, listen, send, type BackupResult } from './bridge';
import { createSafeObjectUrl } from '../utils/blobGuards';

// Use bounded messages and a native save acknowledgement. Browser preview can only request a download.
const chunkSize = 384 * 1024;
type BackupKind = 'json' | 'zip';

function transfer(requestId: string, value: object): Promise<BackupResult> {
    return new Promise((resolve, reject) => {
        const stop = listen(message => {
            if (message.type !== 'backupFile' || message.data.requestId !== requestId) return;
            clearTimeout(timer);
            stop();
            resolve(message.data);
        });
        const timer = setTimeout(() => {
            stop();
            reject(new Error('Backup acknowledgement timed out'));
        }, 300_000);
        try {
            send('saveBackup', { requestId, ...value });
        } catch (error) {
            clearTimeout(timer);
            stop();
            reject(error);
        }
    });
}

function readChunk(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export async function saveBackupFile(kind: BackupKind, blob: Blob, name: string): Promise<'saved' | 'cancelled' | 'requested'> {
    if (!isDesktop()) {
        const url = createSafeObjectUrl(blob);
        if (!url) throw new TypeError('Invalid backup');
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        try { link.click(); }
        finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
        return 'requested';
    }
    const requestId = crypto.randomUUID();
    try {
        const start = await transfer(requestId, { action: 'start', kind, length: blob.size });
        if (start.status === 'cancelled') return 'cancelled';
        if (start.status !== 'ready' || start.offset !== 0) throw new Error('Cannot start backup');
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            const part = blob.slice(offset, offset + chunkSize);
            const result = await transfer(requestId, { action: 'chunk', offset, data: await readChunk(part) });
            if (result.status !== 'ready' || result.offset !== offset + part.size) throw new Error('Backup write failed');
        }
        const end = await transfer(requestId, { action: 'finish' });
        if (end.status !== 'saved') throw new Error('Backup commit failed');
        return 'saved';
    } catch (error) {
        send('saveBackup', { requestId, action: 'abort' });
        throw error;
    }
}
