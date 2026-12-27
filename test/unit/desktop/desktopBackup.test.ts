import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { appDatabase } from '../../../src/services/appDatabase';
import { DEFAULT_TEMPERA_LAYER_IMAGE } from '../../../src/types';
import { createTemperaImageArchive, readTemperaImageArchiveFile } from '../../../src/services/temperaImageArchive';
import { loadTemperaLayerImageBlobs, prepareTemperaLayerImage, saveTemperaLayerImage } from '../../../src/services/temperaLayerImages';

// Exercise the real archive reader and Dexie transaction on a private, in-memory IndexedDB.
const table = appDatabase.api_cache;
const file = (bytes: Uint8Array) => new File([bytes as Uint8Array<ArrayBuffer>], 'pool.zip', { type: 'application/zip' });
const unpack = (archive: File) => readTemperaImageArchiveFile(archive, { existing: [] });
const seed = async () => {
    const images = [];
    for (const side of ['left', 'right'] as const) {
        const blob = new File(['<svg xmlns="http://www.w3.org/2000/svg"><title>' + side + '</title></svg>'],
            'same.svg', { type: 'image/svg+xml' });
        const entry = await prepareTemperaLayerImage(blob);
        await saveTemperaLayerImage(entry);
        images.push({ ...DEFAULT_TEMPERA_LAYER_IMAGE, id: entry.id, name: entry.name, align: side });
    }
    const archive = await createTemperaImageArchive({ layerImages: images });
    expect(archive.exported).toBe(2);
    return { images, bytes: new Uint8Array(await archive.blob.arrayBuffer()) };
};

afterEach(async () => {
    vi.restoreAllMocks();
    await table.clear();
});

describe('Tempera image backup', () => {
    it('restores a fresh database, keeps placement order and reads both blobs after reopening', async () => {
        const { images, bytes } = await seed();
        await table.clear();
        const restored = (await unpack(file(bytes))).layerImages;
        expect(restored.map(item => item.align)).toEqual(['left', 'right']);
        expect(restored.map(item => item.id)).not.toEqual(images.map(item => item.id));
        appDatabase.close();
        await appDatabase.open();
        const blobs = await loadTemperaLayerImageBlobs(restored);
        expect(blobs.size).toBe(2);
        for (const item of restored) expect(await blobs.get(item.id)?.text()).toContain(item.align);
    });

    it('will not offer an incomplete or ambiguous replacement for an existing ZIP', async () => {
        const { images } = await seed();
        await expect(createTemperaImageArchive({ layerImages: [images[0], images[0]] })).rejects.toThrow();
        await table.delete('tempera_layer_image_' + images[1].id);
        await expect(createTemperaImageArchive({ layerImages: images })).rejects.toThrow('Missing canvas image');
        expect((await loadTemperaLayerImageBlobs(images)).size).toBe(1);
    });

    it('rolls back the first row when the next write exceeds quota', async () => {
        const { images, bytes } = await seed();
        const before = await table.toCollection().primaryKeys();
        let writes = 0;
        const failSecond = () => {
            if (++writes === 2) throw new DOMException('test', 'QuotaExceededError');
        };
        table.hook('creating', failSecond);
        try { await expect(unpack(file(bytes))).rejects.toThrow(); }
        finally { table.hook('creating').unsubscribe(failSecond); }
        expect(writes).toBe(2);
        expect(await table.toCollection().primaryKeys()).toEqual(before);
        expect((await loadTemperaLayerImageBlobs(images)).size).toBe(2);
    });

    it('rejects missing, altered, duplicate and truncated inputs without mutating the destination', async () => {
        const { bytes } = await seed();
        const before = await table.toCollection().primaryKeys();
        for (const damage of ['missing', 'bytes', 'count', 'duplicate']) {
            const files = unzipSync(bytes);
            const image = Object.keys(files).find(name => name.startsWith('images/'))!;
            if (damage === 'missing') delete files[image];
            if (damage === 'bytes') files[image][0] ^= 1;
            if (damage === 'count') files['meta.json'] = strToU8(JSON.stringify({ ...JSON.parse(strFromU8(files['meta.json'])), imageCount: 3 }));
            if (damage === 'duplicate') {
                const pool = JSON.parse(strFromU8(files['pool.json']));
                pool.layerImages[1] = pool.layerImages[0];
                files['pool.json'] = strToU8(JSON.stringify(pool));
            }
            await expect(unpack(file(zipSync(files)))).rejects.toThrow();
        }
        await expect(unpack(file(bytes.slice(0, -50)))).rejects.toThrow();
        const cancelled = new AbortController();
        cancelled.abort();
        await expect(readTemperaImageArchiveFile(file(bytes), { existing: [], signal: cancelled.signal })).rejects.toThrow();
        expect(await table.toCollection().primaryKeys()).toEqual(before);
    });

    it('keeps legacy v1 readable and never partially applies an over-capacity set', async () => {
        const { bytes } = await seed();
        const files = unzipSync(bytes);
        files['meta.json'] = strToU8(JSON.stringify({ kind: 'folia-tempera-pool', schemaVersion: 1, imageCount: 2 }));
        const archive = file(zipSync(files));
        const path = Object.keys(files).find(name => name.startsWith('images/'))!;
        files[path.replace('.svg', '.longer.svg')] = files[path];
        delete files[path];
        await expect(unpack(file(zipSync(files)))).rejects.toThrow();
        expect((await readTemperaImageArchiveFile(archive, { existing: [], maxImages: 1 })).layerImages).toHaveLength(0);
        expect(await table.count()).toBe(2);
        expect((await unpack(archive)).layerImages).toHaveLength(2);
    });
});
