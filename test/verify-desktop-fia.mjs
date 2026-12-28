import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { desktopSettingsPanel } from './desktop-segmentation-actions.mjs';
import { verifyOfflineFiaTimeline } from './verify-fia-timeline.mjs';
import { captureDesktopSurface, secondaryStrongBackground } from './secondary-contrast-fixture.mjs';

// Validate the actual editor against isolated player and file-dialog replies.
export async function verifyDesktopFia(page, base, output) {
    page.setDefaultTimeout(10_000);
    page.setDefaultNavigationTimeout(60_000);
    const song = { ...base, key: 'fia-current', position: 1.2, controls: { ...base.controls, seek: true } };
    const file = {
        format: 'folia-lyricdata', version: 1, song: { title: '独立示例' }, offsetMs: 200,
        custom: { note: 'keep' }, lyrics: { isWordByWord: true, lines: [
            { startTime: 1, endTime: 4, fullText: '试验样本', translation: 'Sample', words: [
                { startTime: 1, endTime: 2, text: '试验' }, { startTime: 2, endTime: 4, text: '样本' },
            ] },
            { startTime: 5, endTime: 8, fullText: '检查时间轴', words: [] },
        ] },
    };
    await page.evaluate(({ song, file }) => {
        window.__foliaEmit('session', song);
        window.__foliaEmit('lyrics', { key: song.key, title: song.title, artist: song.artist, source: 'sample.fia',
            embedded: false, content: JSON.stringify(file), cover: '' });
    }, { song, file });
    const settings = desktopSettingsPanel(page);
    await page.locator('.desktop-topbar [data-settings-trigger]').click();
    const edit = settings.locator('[data-settings-target="fia-current"]');
    const external = settings.locator('[data-settings-target="fia-external"]');
    // A file picker may finish its background read after the user has opened the current song.
    await external.click();
    await edit.click();
    const dialog = page.getByRole('dialog', { name: 'FIA 歌词编辑器', exact: true });
    const button = name => dialog.getByRole('button', { name, exact: true });
    const command = async type => {
        await page.waitForFunction(type => window.__foliaCommands.some(m => m.type === type), type);
        return page.evaluate(type => {
            const index = window.__foliaCommands.findIndex(m => m.type === type);
            return window.__foliaCommands.splice(index, 1)[0].value;
        }, type);
    };
    const reply = (type, data) => page.evaluate(({ type, data }) => window.__foliaEmit(type, data), { type, data });
    const save = async (apply, status) => {
        await button(apply ? '另存并应用' : '另存为 .fia').click();
        const value = await command('saveFia');
        assert.equal(value.apply, apply);
        assert(!Object.hasOwn(value, 'path'));
        // The native reply resolves a promise before React commits the footer and re-enables Esc.
        const pending = dialog.getByText('正在另存 FIA 文件…', { exact: true });
        await pending.waitFor();
        if (status === 'cancelled') {
            await page.keyboard.press('Escape');
            assert(await pending.isVisible(), 'Esc cannot dismiss a pending native file request');
        }
        await reply('fiaFile', { requestId: value.requestId, status });
        await pending.waitFor({ state: 'detached' });
        if (status === 'saved') await dialog.getByText('已另存 FIA 副本', { exact: true }).waitFor();
        return JSON.parse(value.content);
    };

    await dialog.waitFor();
    const stale = await command('openFia');
    await reply('fiaFile', { requestId: stale.requestId, status: 'opened', name: 'stale.fia', content: JSON.stringify(file) });
    await dialog.getByText(song.title, { exact: true }).waitFor();
    assert.equal(await settings.count(), 0);
    assert.equal(await page.locator('audio').count(), 0);
    const phrases = dialog.locator('.fia-phrases button');
    assert.equal(await phrases.evaluateAll(rows => rows.filter(row => row.tabIndex === 0).length), 1);
    await phrases.first().focus();
    await page.keyboard.press('ArrowDown');
    assert(await phrases.last().evaluate(row => row.matches(':focus[aria-pressed=true]')));
    await page.keyboard.press('Home');
    assert(await phrases.first().evaluate(row => row.matches(':focus[aria-pressed=true]')));
    assert.equal(await page.evaluate(() => window.__foliaCommands.filter(m => m.type === 'mediaControl').length), 0);
    const word = dialog.locator('[data-phrase="0"][data-word="0"]');
    await word.click();
    const end = dialog.getByRole('spinbutton', { name: '结束（毫秒）' });
    assert.equal(await end.inputValue(), '2000');
    await button('修改整句内容').click();
    assert.equal(await end.inputValue(), '4000');
    await word.click();
    assert.equal(await end.inputValue(), '2000');
    await dialog.getByRole('textbox', { name: '词块内容' }).waitFor();
    await end.fill('1667');
    await end.press('Escape');
    assert.equal(await end.inputValue(), '2000');
    assert.equal(await button('放弃修改').count(), 0);
    await end.fill('2300');
    await end.press('Enter');
    await button('撤销').click();
    await word.click();
    assert.equal(await end.inputValue(), '2000');
    await button('重做').click();
    await word.click();
    assert.equal(await end.inputValue(), '2300');
    const correction = dialog.getByRole('textbox', { name: '词块内容' });
    await correction.fill('测试');
    await dialog.locator('[data-phrase="0"][data-word="1"]').click();
    await word.click();
    assert.equal(await correction.inputValue(), '测试', 'a timeline click commits the previous word');
    await dialog.getByRole('button', { name: 'Sample' }).click();
    const translation = dialog.getByRole('textbox', { name: '译文' });
    await translation.fill('Edited');
    await translation.press('Enter');
    const dirty = () => page.evaluate(() => window.__foliaCommands.filter(m => m.type === 'fiaDraftDirty').at(-1)?.value);
    assert.equal(await dirty(), true);
    const currentWord = dialog.locator('button[aria-current="time"][aria-pressed="true"]');
    assert.equal(await currentWord.evaluate(el => getComputedStyle(el).backgroundColor), await word.evaluate(el => getComputedStyle(el).backgroundColor));
    await captureDesktopSurface(page, output + '/fia-editor.png');
    // A cover arriving after opening the sheet should recolour every control without losing the draft.
    const accent = () => dialog.evaluate(el => {
        const style = getComputedStyle(el);
        const head = getComputedStyle(el.querySelector('.fia-head')).backgroundColor;
        const primary = getComputedStyle(el.querySelector('footer button:last-child')).backgroundColor;
        return { accent: style.getPropertyValue('--st-accent').trim().toLowerCase(),
            desktop: style.getPropertyValue('--desktop-glass-accent').trim().toLowerCase(), head, primary };
    });
    const initial = await accent();
    assert.equal(initial.accent, '#66ccff');
    assert.equal(initial.accent, initial.desktop);
    assert.equal(initial.head, initial.primary);
    // Artwork decoding and palette extraction can finish several frames after the host replies.
    // Wait for both the desktop and the editor to adopt the palette before sampling painted colours.
    const waitForPalette = async enabled => {
        await page.waitForFunction(({ enabled, baseline }) => {
            const root = document.querySelector('.desktop-lyrics');
            const editor = root?.querySelector('[data-ponder="fia-editor"]');
            if (!editor || root.classList.contains('cover-theme') !== enabled) return false;
            const style = getComputedStyle(editor);
            const accent = style.getPropertyValue('--st-accent').trim().toLowerCase();
            const desktop = style.getPropertyValue('--desktop-glass-accent').trim().toLowerCase();
            return accent && accent === desktop && (accent !== baseline) === enabled;
        }, { enabled, baseline: initial.accent }, { polling: 100, timeout: 60_000 });
        assert(await page.locator('.desktop-lyrics').isVisible());
    };
    const panelOpacity = () => dialog.evaluate(el => {
        const color = getComputedStyle(el).backgroundColor;
        return Number(color.match(/(?:\/\s*|,\s*)(0?\.\d+)\)$/)?.[1] ?? 1);
    });
    assert.equal(await panelOpacity(), 0.75, 'the editor follows the desktop panel opacity');
    const typography = await dialog.locator('.fia-original').evaluate(element => {
        const original = getComputedStyle(element.querySelector('div button'));
        const subtitle = getComputedStyle(element.querySelector(':scope > button'));
        return [original.fontWeight, subtitle.fontWeight, subtitle.fontFamily];
    });
    assert.deepEqual(typography.slice(0, 2), ['700', '500']);
    assert.match(typography[2], /monospace/);
    const samples = [];
    await secondaryStrongBackground(page, [
        [currentWord, 'word'], [dialog.locator('.fia-original > button'), 'translation'],
        [dialog.locator('.fia-guide'), 'guide'], [button('另存并应用'), 'primary'],
    ], 'fia', output, samples);
    await writeFile(output + '/fia-contrast.json', JSON.stringify(samples, null, 2));
    const cover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#22b465"/></svg>');
    await reply('session', { ...song, cover });
    await waitForPalette(true);
    const green = await accent();
    assert.notEqual(green.accent, initial.accent);
    assert.equal(green.accent, green.desktop);
    assert.equal(green.head, green.primary);
    assert.notEqual(green.head, initial.head);
    assert.equal(await correction.inputValue(), '测试');
    assert.equal(await end.inputValue(), '2300');
    await captureDesktopSurface(page, output + '/fia-cover.png');
    await reply('appearance', { acrylic: false, solid: true, highContrast: true });
    await page.locator('.high-contrast').waitFor();
    assert.equal(await panelOpacity(), 1);
    assert(await word.evaluate(el => getComputedStyle(el).outlineStyle !== 'none'));
    await captureDesktopSurface(page, output + '/fia-contrast.png');
    await reply('appearance', { acrylic: false, solid: false, highContrast: false });
    await page.locator('.high-contrast').waitFor({ state: 'detached' });
    assert.equal(await panelOpacity(), 0.75);
    await reply('session', song);
    await waitForPalette(false);
    const updateArtwork = cover => reply('lyrics', { key: song.key, title: song.title, artist: song.artist,
        source: 'sample.fia', embedded: false, content: JSON.stringify(file), cover });
    await updateArtwork(cover);
    await waitForPalette(true);
    assert(await button('另存并应用').isEnabled());
    assert(await button('从选区前试听').isEnabled());
    await updateArtwork('');
    await waitForPalette(false);
    assert.deepEqual(await accent(), initial);
    await reply('connectionError', { text: '播放器已断开' });
    await dialog.getByText('当前无法定位外部播放器，仍可编辑和另存。').waitFor();
    assert(await button('从选区前试听').isDisabled());
    assert(await button('另存为 .fia').isEnabled());
    await reply('session', song);
    await dialog.getByText('当前无法定位外部播放器，仍可编辑和另存。').waitFor({ state: 'detached' });
    assert(await button('从选区前试听').isEnabled());
    const grip = word.locator('span').last();
    const box = await grip.boundingBox();
    await page.mouse.move(box.x, box.y + 3);
    await page.mouse.down();
    await page.mouse.move(box.x + 32, box.y + 3, { steps: 6 });
    await page.mouse.up();
    assert.equal(await end.inputValue(), '2500');

    await button('从选区前试听').click();
    const listen = await command('mediaControl');
    assert.equal(listen.action, 'listen');
    assert.equal(listen.position, 0.6);
    await reply('transport', { requestId: listen.requestId, success: true, message: '' });
    await button('单句循环').click();
    await reply('session', { ...song, playing: true, position: 4.1 });
    const loop = await command('mediaControl');
    assert.equal(loop.action, 'seek');
    assert.equal(loop.position, 1);
    await reply('transport', { requestId: loop.requestId, success: true, message: '' });
    await reply('session', song);
    await button('单句循环').click();

    const cancelled = await save(true, 'cancelled');
    const line = cancelled.lyrics.lines[0];
    assert.equal(line.fullText, '测试样本');
    assert.equal(line.translation, 'Edited');
    assert.equal(line.words[0].endTime, 2.5);
    assert.equal(line.words[1].startTime, 2.5);
    assert(!('renderHints' in line));
    assert.equal(cancelled.lyrics.lines[1].words.length, 0);
    await page.keyboard.press('Escape');
    await dialog.getByText('有未保存的修改，要放弃吗？').waitFor();
    assert(await button('撤销').isDisabled());
    assert(await button('继续编辑').evaluate(el => document.activeElement === el));
    await button('继续编辑').click();
    const failed = await save(true, 'failed');
    assert.deepEqual(failed.lyrics, cancelled.lyrics);
    await dialog.getByRole('alert').filter({ hasText: '保存或应用失败，草稿已保留。' }).waitFor();
    assert.equal(await dirty(), true);
    assert(await button('另存并应用').isEnabled());
    assert.deepEqual((await save(true, 'cancelled')).lyrics, failed.lyrics, 'retry preserves the draft');
    await reply('openSettings', { target: { id: 'local-import' } });
    await reply('session', { ...song, key: 'changed' });
    await dialog.getByText('歌曲或歌词已切换，仍可另存草稿。').waitFor();
    assert.equal(await settings.count(), 0, 'tray navigation cannot steal focus from the editor');
    assert(await button('另存并应用').isDisabled());
    assert(await button('从选区前试听').isDisabled());
    await reply('session', song);
    await updateArtwork(cover);
    await waitForPalette(true);
    assert(await button('另存并应用').isDisabled(), 'a later replay cannot rebind the old draft');
    const saved = await save(false, 'saved');
    assert.deepEqual(saved.lyrics, cancelled.lyrics);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.matches('[data-settings-target="local-import"]'));

    await external.click();
    const open = await command('openFia');
    await reply('fiaFile', { requestId: open.requestId, status: 'opened', name: 'example.fia', content: '\uFEFF' + JSON.stringify(file) });
    await dialog.waitFor();
    assert.equal(await button('另存并应用').count(), 0);
    assert(await button('从选区前试听').isDisabled());
    await button('使用当前播放器试听').click();
    assert(await button('从选区前试听').isEnabled());
    await button('从选区前试听').click();
    const audition = await command('mediaControl');
    assert.equal(audition.action, 'listen');
    assert(Math.abs(audition.position - 0.4) < 1e-6, 'standalone preview respects the exported 200ms offset');
    await reply('transport', { requestId: audition.requestId, success: true, message: '' });
    await button('断开试听').click();
    await button('修改整句内容').click();
    const text = dialog.getByRole('textbox', { name: /原文/ });
    await text.fill('独立编辑');
    await word.click();
    await button('修改整句内容').click();
    assert.equal(await text.inputValue(), '独立编辑', 'a timeline click commits the whole line');
    await page.setViewportSize({ width: 650, height: 460 });
    await captureDesktopSurface(page, output + '/fia-small.png');
    const lane = await dialog.locator('[data-phrase="0"][data-word="0"]').boundingBox();
    const footer = await dialog.locator('footer').boundingBox();
    assert(lane.y + lane.height <= footer.y, 'the timeline is visible above the footer in a compact window');
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    for (const [width, height] of [[580, 450], [450, 300], [320, 224]]) {
        await page.setViewportSize({ width, height });
        const body = dialog.locator(':scope > .st-scroll');
        assert(await body.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'no lateral clipping at ' + width);
        await word.scrollIntoViewIfNeeded();
        const bounds = await word.boundingBox();
        assert(bounds.y + bounds.height <= (await dialog.locator('footer').boundingBox()).y + 1);
        assert((await button('另存为 .fia').boundingBox()).y < height);
    }
    await phrases.first().focus();
    await page.keyboard.press('ArrowRight');
    assert(await phrases.last().evaluate(row => row.matches(':focus[aria-pressed=true]')));
    await page.keyboard.press('ArrowLeft');
    assert(await phrases.first().evaluate(row => row.matches(':focus[aria-pressed=true]')));
    await page.setViewportSize({ width: 650, height: 460 });
    await text.fill('这次按 Esc 取消编辑');
    await text.press('Escape');
    assert.equal(await text.inputValue(), '独立编辑');
    const standalone = await save(false, 'saved');
    assert.equal(await dirty(), false);
    assert.deepEqual(standalone.custom, file.custom);
    assert.deepEqual(standalone.song, file.song);
    assert.equal(standalone.offsetMs, file.offsetMs);
    assert.equal(standalone.lyrics.lines[0].fullText, '独立编辑');
    assert(standalone.lyrics.lines[0].estimatedWordTiming);
    await page.keyboard.press('Escape');
    await external.waitFor();
    assert(await external.evaluate(el => document.activeElement === el));
    await reply('session', song);
    await reply('lyrics', { key: song.key, title: song.title, artist: song.artist, source: 'sample.lrc',
        embedded: false, format: 'lrc', content: '[00:01.00]示例文本\n[00:06.00]下一条', cover: '' });
    await edit.click();
    await dialog.waitFor();
    await dialog.getByText('示例文本', { exact: true }).first().waitFor();
    await dialog.getByRole('spinbutton', { name: '开始（毫秒）' }).fill('1550');
    const applied = await save(true, 'applied');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(applied.lyrics.lines[0].fullText, '示例文本');
    assert.equal(applied.lyrics.lines[0].startTime, 1.55);
    assert.equal(applied.lyrics.lines[0].estimatedWordTiming, true);
    assert.equal(await page.evaluate(() => window.__foliaCommands.filter(m => ['import', 'mediaControl'].includes(m.type)).length), 0);

    await verifyOfflineFiaTimeline({ page, dialog, edit, external, button, phrases, command, reply, save });
}
