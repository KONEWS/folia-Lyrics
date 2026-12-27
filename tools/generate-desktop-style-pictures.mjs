import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { installDesktopBridgeMock } from '../test/desktop-bridge-mock.mjs';
import { openDesktopMenu } from '../test/desktop-select.mjs';

// Capture shipped desktop style posters once; the application only loads the resulting PNGs.
const captureBackgrounds = process.argv.includes('--backgrounds');
const selectedMode = process.argv.find(value => value.startsWith('--mode='))?.slice('--mode='.length);
const output = resolve('src/desktopLyrics/visualFeatures', captureBackgrounds ? 'backgroundPictures' : 'stylePictures');
await mkdir(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
    try {
        const path = resolve('dist-desktop', '.' + new URL(req.url, 'http://localhost').pathname);
        res.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream');
        res.end(await readFile(path));
    } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.FOLIA_CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 760 }, deviceScaleFactor: 1 });
    await installDesktopBridgeMock(page);
    await page.addInitScript(() => localStorage.setItem('folia.desktop.mode.v1', 'classic'));
    await page.goto(`http://127.0.0.1:${server.address().port}/desktop.html`);
    await page.locator('.waiting-screen h1').waitFor();
    await page.evaluate(() => {
        window.__foliaEmit('session', { key: 'posters', title: 'Folia', artist: 'Folia', source: 'Preview', playing: false, position: 36.42, duration: 100, rate: 1, hasTimeline: true, sources: [], sessionId: 'posters', controls: { toggle: true } });
        window.__foliaEmit('lyrics', { key: 'posters', title: 'Folia', artist: 'Folia', format: 'lrc', content: '[00:01.000]歌词样式\n[00:33.000]让音乐成为画面\n[00:37.000]下一句歌词', source: 'Preview' });
    });
    await page.locator('.waiting-screen').waitFor({ state: 'detached' });
    await openDesktopMenu(page, '歌词样式');
    await page.locator('.desktop-top-menu [data-custom-select-footer]').click();
    const studio = page.locator('[data-ponder="vis-playground"]');
    await studio.waitFor();
    await studio.getByRole('button', { name: '内置', exact: true }).click();
    if (captureBackgrounds) {
        await studio.getByRole('tab', { name: '背景', exact: true }).click();
        const enabled = studio.getByRole('switch', { name: '启用原版歌词背景', exact: true });
        if (await enabled.getAttribute('aria-checked') !== 'true') await enabled.click();
        const grid = studio.getByRole('radiogroup', { name: '背景类型', exact: true });
        const modes = await grid.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.dataset.value));
        await studio.locator('section').first().evaluate(node => { node.dataset.posterStage = 'true'; });
        await page.addStyleTag({ content: '[data-poster-stage] [data-visualizer-style], [data-poster-stage] button, [data-poster-stage] [role="group"] { visibility:hidden !important }' });
        const selected = modes.filter(mode => mode !== 'url' && (!selectedMode || mode === selectedMode));
        if (!selected.length) throw new Error(`Unknown background mode: ${selectedMode}`);
        for (const mode of selected) {
            const tile = grid.locator(`[data-value="${mode}"]`);
            await tile.click();
            const layer = studio.locator('section').first().locator(`[data-visualizer-background="${mode}"]`).last();
            await layer.waitFor();
            await page.waitForTimeout(4000);
            await layer.screenshot({ path: resolve(output, `${mode}.png`) });
            console.log(`Captured background ${mode}`);
        }
    } else {
        const choices = await studio.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.dataset.value).filter(value => value !== '__random__'));
        // The poster uses a real sample frame, with no controls or hotspots over it.
        const selected = choices.filter(mode => !selectedMode || mode === selectedMode);
        if (!selected.length) throw new Error(`Unknown visualizer mode: ${selectedMode}`);
        for (const mode of selected) {
            await studio.locator(`[role="radio"][data-value="${mode}"]`).click();
            // Freeze Miro on a readable phrase instead of catching a page turn on slow renderers.
            if (mode === 'miro') await studio.getByRole('button', { name: '实时', exact: true }).click();
            await page.waitForTimeout(mode === 'machi' ? 8000 : 2000);
            const box = studio.locator('section div[style*="aspect-ratio"]').first();
            await box.screenshot({ path: resolve(output, `${mode}.png`), timeout: 60000,
                style: '[data-ponder="vis-playground"] section div[style*="aspect-ratio"] :is(button,[role="group"]) { visibility:hidden !important }' });
            if (mode === 'miro') await studio.getByRole('button', { name: '内置', exact: true }).click();
            console.log(`Captured ${mode}`);
        }
    }
} finally { await browser.close(); server.close(); }
