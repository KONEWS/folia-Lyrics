import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PNG } from 'pngjs';
import { installDesktopBridgeMock } from './desktop-bridge-mock.mjs';
import { openVisualSettings, visualSurface } from './desktop-visual-fixture.mjs';

// Drive the real configuration and pool controls across independent browser profiles.
const hash = data => createHash('sha256').update(data).digest('hex');
const prefer = (page, name) => page.getByRole('button', { name, exact: true });
const panel = page => page.locator('[data-visualizer-settings="tempera"]');
const pool = page => page.getByRole('dialog', { name: '画布图片', exact: true });
const firstFile = 'first.png';
const expected = ['left', 'right'];

export async function openPool(page, existing = false) {
    await openVisualSettings(page, 'visualizer');
    await page.locator('[data-style-shelf] [role="radio"][data-value="tempera"]').click();
    if (existing) await panel(page).getByRole('img', { name: firstFile, exact: true }).click();
    else await prefer(panel(page), '添加图片').locator('..').click();
    await pool(page).waitFor();
    return pool(page);
}

export async function commitPool(page) {
    await prefer(pool(page), '保存').click();
    await pool(page).waitFor({ state: 'detached' });
}

export async function configuration(page) {
    await openVisualSettings(page, 'global');
    const controls = visualSurface(page).locator('[data-visual-config]');
    if (await controls.getAttribute('open') === null) await controls.locator('summary').click();
    return controls;
}

export async function createSource(page) {
    const imageDialog = await openPool(page);
    // A non-compressible PNG forces more than one message through the real native transfer.
    const files = [firstFile, 'second.png'].map((name, index) => {
        const edge = index === 0 ? 360 : 40;
        const image = new PNG({ width: edge, height: edge });
        image.data = randomBytes(image.data.length);
        return { name, mimeType: 'image/png', buffer: PNG.sync.write(image) };
    });
    await imageDialog.locator('input[accept^="image/"]').setInputFiles(files);
    await imageDialog.getByText('second.png', { exact: true }).waitFor();
    await commitPool(page);
    const controls = await configuration(page);
    await prefer(controls, '导出 JSON').click();
    await controls.getByText('已导出视觉配置 JSON。', { exact: true }).waitFor();
    await openPool(page, true);
    await prefer(pool(page), '导出备份').click();
    return files.map(item => hash(item.buffer));
}

export async function restorePool(page, zip, existing = false) {
    const images = await openPool(page, existing);
    await prefer(images, '导入备份').click();
    const picker = page.waitForEvent('filechooser');
    await images.getByRole('menuitem', { name: '替换当前图片池', exact: true }).click();
    if (existing) page.once('dialog', dialog => dialog.accept());
    await (await picker).setFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: zip });
    await images.getByText('second.png', { exact: true }).waitFor();
    await commitPool(page);
}

export async function applyConfig(page, json) {
    const controls = await configuration(page);
    await controls.locator('input[type=file]').setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(json) });
    await controls.getByText('已读取配置，点击“应用配置”即可使用。', { exact: true }).waitFor();
    await prefer(controls, '应用配置').click();
    await controls.getByText('视觉配置已应用。', { exact: true }).waitFor();
}

export async function readSavedImages(page) {
    return page.evaluate(async () => {
        const placements = JSON.parse(localStorage.getItem('tempera_tuning') || '{}').layerImages || [];
        if (!placements.length) return [];
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('KineticPlayerDB');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            const store = db.transaction('api_cache').objectStore('api_cache');
            return await Promise.all(placements.map(async placement => {
                const entry = await new Promise((resolve, reject) => {
                    const request = store.get('tempera_layer_image_' + placement.id);
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });
                const digest = await crypto.subtle.digest('SHA-256', await entry.data.blob.arrayBuffer());
                return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
            }));
        } finally { db.close(); }
    });
}

export async function verifyDesktopBackup(page, browser, song) {
    const files = {};
    let job;
    await page.exposeFunction('backupWrite', value => {
        if (value.action === 'start') {
            assert(!('path' in value));
            job = { ...value, parts: [], offset: 0 };
        }
        assert.equal(value.requestId, job.requestId);
        if (value.action === 'chunk') {
            assert.equal(value.offset, job.offset);
            const data = Buffer.from(value.data, 'base64');
            assert(data.length <= 384 * 1024);
            job.parts.push(data);
            job.offset += data.length;
        }
        if (value.action === 'finish') {
            assert.equal(job.offset, job.length);
            files[job.kind] = Buffer.concat(job.parts);
        }
        return { requestId: value.requestId, status: value.action === 'finish' ? 'saved' : 'ready', offset: job.offset };
    });
    await page.evaluate(() => {
        const host = window.chrome.webview, post = host.postMessage.bind(host);
        host.postMessage = message => {
            if (message.type !== 'saveBackup') return post(message);
            void window.backupWrite(message.value).then(result => {
                window.__foliaEmit('backupFile', result);
                if (result.status === 'saved') window.__backupSaved = (window.__backupSaved || 0) + 1;
            });
        };
    });
    const originals = await createSource(page);
    await page.waitForFunction(() => window.__backupSaved === 2, null, { timeout: 60_000 });
    await commitPool(page);
    assert(files.zip.length > 384 * 1024 && files.json.length > 1000);
    assert.deepEqual(await readSavedImages(page), originals);
    const config = JSON.parse(files.json);
    assert(!('layerImages' in config.visualizerTunings.tempera));
    assert(!('layerImages' in config.temperaTuning));
    // Old exports carried the original device's placement IDs. They must not replace freshly restored IDs.
    config.visualizerTunings.tempera.layerImages = expected.map(id => ({ id }));
    config.temperaTuning.layerImages = [];
    config.lyricsFontScale = 1.28;
    const fresh = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
        const errors = [];
        fresh.on('pageerror', error => errors.push(error.message));
        await installDesktopBridgeMock(fresh);
        const visit = async () => {
            await fresh.goto(page.url(), { waitUntil: 'networkidle' });
            await fresh.waitForFunction(() => window.__foliaReadyAt !== null);
            await fresh.evaluate(song => {
                window.__foliaEmit('session', song);
                window.__foliaEmit('lyrics', { key: song.key, title: song.title, artist: song.artist, source: 'fixture',
                    content: '[00:01.00]Backup check', cover: '', embedded: true });
            }, song);
            await fresh.locator('.waiting-screen').waitFor({ state: 'detached' });
        };
        await visit();
        assert.deepEqual(await readSavedImages(fresh), []);
        await restorePool(fresh, files.zip);
        await applyConfig(fresh, JSON.stringify(config));
        await visit();
        assert.equal(await fresh.evaluate(() => localStorage.getItem('lyrics_font_scale')), '1.28');
        assert.deepEqual(await readSavedImages(fresh), originals);
        assert.deepEqual(errors, []);
    } finally { await fresh.close(); }
    console.log('PASS fresh profile JSON + ZIP restore, legacy placement isolation, SHA-256 after reload');
}
