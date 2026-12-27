import { strFromU8, strToU8, unzip, unzipSync, zip, type AsyncZippable, type Unzipped } from 'fflate';
import { TEMPERA_MAX_LAYER_IMAGES, type TemperaLayerImage } from '../types';
import {
    clearTemperaLayerImage,
    getTemperaLayerImage,
    prepareTemperaLayerImage,
    saveTemperaLayerImages,
    type StoredTemperaLayerImage,
} from './temperaLayerImages';
import { buildTemperaArchiveEntryPath, collectTemperaArchiveEntries } from './temperaImageArchiveFormat';

// src/services/temperaImageArchive.ts
// Moves the Tempera canvas-image pool in and out of a zip.
//
// The files themselves only ever live in IndexedDB keyed by `tempera_layer_image_${id}`; the
// tuning carries ids and placement, which is what makes it small enough to sync, and also what
// makes the pool invisible to every existing text export - a shortcode or a sync snapshot that
// carried the artwork would blow its own size budget. So the pool gets a binary sidecar: a zip
// holding the placements plus the original bytes, rebuilt on import through the same
// `prepareTemperaLayerImage` path a drag-and-drop upload takes, thumbnails included.
//
// The zip carries the pool and nothing else: `layerImageDepth` / `layerImageFrequency` are
// pool-wide tuning the user is still looking at in the settings panel, so writing them back would
// change when and where images the backup never touched are drawn. Import only touches placements.
//
// Compression and decompression run off-thread through fflate's async `zip`/`unzip`: the pool holds
// up to sixteen images at print resolution, and deflating tens of megabytes on the main thread is
// long enough to be visible as a stall in the lyric animation that is usually playing behind this
// dialog. fflate buffers each file into the worker rather than transferring it, so the pool is
// briefly held twice - the alternative is detaching the bytes the pool is still showing.

const ARCHIVE_KIND = 'folia-tempera-pool';
const SCHEMA_VERSION = 1;

// 解压后总大小上限。超过即视为损坏或压缩炸弹并拒绝导入，避免把整个 zip 一次性
// inflate 进内存（实测 51KB 的 zip 可产出 50MB 字节，令浏览器瞬间吃掉数百 MB）。
const TEMPERA_ARCHIVE_MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB

/** 备份解压后预计超过上限时抛出，UI 据此显示警告并取消导入。 */
export class TemperaArchiveTooLargeError extends Error {
    constructor() {
        super('Tempera pool backup is too large to import');
        this.name = 'TemperaArchiveTooLargeError';
    }
}

/**
 * 只解析 zip 中央目录、对每条目的 originalSize 求和，不做任何解压：filter 始终返回
 * false，fflate 因此不会 inflate 任何条目。返回解压后的总字节数。
 */
const probeUncompressedSize = (bytes: Uint8Array): number => {
    let total = 0;
    const paths = new Set<string>();
    unzipSync(bytes, {
        filter: file => {
            if (paths.has(file.name)) throw new Error('Duplicate backup entry');
            paths.add(file.name);
            total += file.originalSize;
            return false;
        },
    });
    return total;
};

export interface TemperaImagePoolSnapshot {
    layerImages: TemperaLayerImage[];
}

export interface TemperaImageArchiveExportResult {
    blob: Blob;
    /** Placements whose bytes made it into the zip. */
    exported: number;
}

export interface TemperaImageArchiveImportResult {
    layerImages: TemperaLayerImage[];
    /** Files that were skipped because they were not images the pool accepts. */
    skipped: number;
    /** Files dropped because the pool was already full. */
    truncated: number;
}

const digest = async (bytes: Uint8Array) => {
    const hash = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
};

// Check bytes before touching the database. Existing v1 exports have no digest, so also decode in WebView.
async function verifyImage(file: Blob) {
    if (!file.size) throw new Error('Empty canvas image');
    if (typeof Image === 'undefined') return;
    const image = new Image();
    const url = URL.createObjectURL(file);
    try {
        image.src = url;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Empty canvas image');
    } finally { URL.revokeObjectURL(url); }
}

const encodeJson = (value: unknown) => strToU8(JSON.stringify(value, null, 2));

const readJsonEntry = (files: Unzipped, path: string): unknown => {
    const file = files[path];
    if (!file) throw new Error(`Tempera pool zip is missing ${path}`);
    return JSON.parse(strFromU8(file));
};

/**
 * Runs fflate's async entry points as promises. Both hand back a terminator that nothing calls:
 * a cancelled export leaves the worker to finish and be collected, which is cheaper than tracking
 * the operation through the dialog's close path.
 */
const runZip = (files: AsyncZippable): Promise<Uint8Array<ArrayBuffer>> => new Promise((resolve, reject) => {
    zip(files, { level: 6 }, (error, data) => (error ? reject(error) : resolve(data)));
});

const runUnzip = (bytes: Uint8Array): Promise<Unzipped> => new Promise((resolve, reject) => {
    unzip(bytes, (error, files) => (error ? reject(error) : resolve(files)));
});

// Only offer a file for saving if every placement has a distinct, readable image.
// Decode sequentially so full-resolution assets do not all need a pixel buffer at once.
export const createTemperaImageArchive = async (
    snapshot: TemperaImagePoolSnapshot,
): Promise<TemperaImageArchiveExportResult> => {
    const files: Record<string, Uint8Array> = {};
    const digests: Record<string, string> = Object.create(null);
    let uncompressed = 0;
    const ordered = snapshot.layerImages;
    if (!ordered.length || ordered.length > TEMPERA_MAX_LAYER_IMAGES || new Set(ordered.map(image => image.id)).size !== ordered.length)
        throw new Error('Invalid image pool');
    for (const image of ordered) {
        const stored = await getTemperaLayerImage(image.id);
        if (!stored?.blob) throw new Error('Missing canvas image');
        uncompressed += stored.blob.size;
        if (uncompressed > TEMPERA_ARCHIVE_MAX_UNCOMPRESSED_BYTES) throw new TemperaArchiveTooLargeError();
        await verifyImage(stored.blob);
        const bytes = new Uint8Array(await stored.blob.arrayBuffer());
        files[buildTemperaArchiveEntryPath(image, stored.mimeType || stored.blob.type)] = bytes;
        digests[image.id] = await digest(bytes);
    }
    if (collectTemperaArchiveEntries(files, ordered).length !== ordered.length) throw new Error('Invalid image placements');
    files['pool.json'] = encodeJson({ layerImages: ordered });
    files['meta.json'] = encodeJson({
        kind: ARCHIVE_KIND,
        schemaVersion: SCHEMA_VERSION,
        imageCount: ordered.length,
        poolDigest: await digest(files['pool.json']),
        digests,
    });

    if (uncompressed + files['pool.json'].length + files['meta.json'].length > TEMPERA_ARCHIVE_MAX_UNCOMPRESSED_BYTES)
        throw new TemperaArchiveTooLargeError();
    return {
        blob: new Blob([await runZip(files)], { type: 'application/zip' }),
        exported: ordered.length,
    };
};

/**
 * Restores a pool from a zip. Rebuilds those bytes through `prepareTemperaLayerImage`
 * instead of storing them as-is, so an import arrives in exactly the state a fresh drag-and-drop
 * would leave it in - thumbnails and all - and so the shape is validated on the way in.
 */
export const readTemperaImageArchiveFile = async (
    file: File,
    options: { existing: TemperaLayerImage[]; maxImages?: number; signal?: AbortSignal },
): Promise<TemperaImageArchiveImportResult> => {
    const maxImages = options.maxImages ?? TEMPERA_MAX_LAYER_IMAGES;
    if (file.size > 520 * 1024 * 1024) throw new TemperaArchiveTooLargeError();
    const bytes = new Uint8Array(await file.arrayBuffer());

    // 解压前先判断总体积：中央目录里声明的解压后大小之和超过阈值就直接拒绝，
    // 这样永远不会把整个 zip inflate 进内存。
    if (probeUncompressedSize(bytes) > TEMPERA_ARCHIVE_MAX_UNCOMPRESSED_BYTES) {
        throw new TemperaArchiveTooLargeError();
    }

    const files = await runUnzip(bytes);
    const meta = readJsonEntry(files, 'meta.json') as { kind?: unknown; schemaVersion?: unknown; imageCount?: unknown; poolDigest?: unknown; digests?: Record<string, string> };
    if (meta.kind !== ARCHIVE_KIND || meta.schemaVersion !== SCHEMA_VERSION) {
        throw new Error('Not a Folia canvas-image backup');
    }

    // Older backups also wrote `layerImageDepth` / `layerImageFrequency` here. Ignored rather than
    // rejected: the pool is still restorable, and those settings belong to the importer, not the zip.
    const pool = readJsonEntry(files, 'pool.json') as { layerImages?: unknown };
    const manifest = Array.isArray(pool.layerImages) ? pool.layerImages : [];
    const entries = collectTemperaArchiveEntries(files, manifest);
    // Missing or duplicate rows must never turn a replacement into a partial restore.
    if (!entries.length || entries.length !== manifest.length || new Set(entries.map(row => row.image.id)).size !== entries.length
        || (meta.imageCount !== undefined && meta.imageCount !== entries.length)
        || ((meta.digests !== undefined || meta.poolDigest !== undefined) && meta.poolDigest !== await digest(files['pool.json']))) {
        throw new Error('Incomplete or damaged image backup');
    }
    if (entries.length + options.existing.length > maxImages) {
        return { layerImages: [], skipped: 0, truncated: entries.length };
    }
    const layerImages: TemperaLayerImage[] = [];
    const prepared: StoredTemperaLayerImage[] = [];
    for (const entry of entries) {
        options.signal?.throwIfAborted();
        if ((meta.digests !== undefined || meta.poolDigest !== undefined)
            && meta.digests?.[entry.image.id] !== await digest(entry.bytes)) throw new Error('Damaged image backup');
        const source = new File([entry.bytes as Uint8Array<ArrayBuffer>], entry.image.name, { type: entry.mimeType });
        await verifyImage(source);
        const stored = await prepareTemperaLayerImage(source);
        prepared.push(stored);
        layerImages.push({ ...entry.image, id: stored.id, name: stored.name || entry.image.name });
    }
    // Import is all-or-nothing. A quota error or cancellation must not leave orphan records.
    await saveTemperaLayerImages(prepared, options.signal);
    if (options.signal?.aborted) {
        await Promise.all(prepared.map(image => clearTemperaLayerImage(image.id)));
        options.signal.throwIfAborted();
    }
    return { layerImages, skipped: 0, truncated: 0 };
};
