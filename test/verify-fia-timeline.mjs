import assert from 'node:assert/strict';

// Check timeline gestures against a standalone file with no player or lyric library binding.
export async function verifyOfflineFiaTimeline({ page, dialog, edit, external, button, phrases, command, reply, save }) {
    const file = {
        format: 'folia-lyricdata', version: 1, song: { title: '离线校时测试' },
        lyrics: { isWordByWord: true, lines: [0.4, 1.5, 5].map((start, i) => ({
            startTime: start, endTime: start + 0.8, fullText: '第' + (i + 1) + '行', words: [
                { text: '第', startTime: start, endTime: start + 0.3 },
                { text: (i + 1) + '行', startTime: start + 0.3, endTime: start + 0.8 },
            ],
        })) },
    };
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload({ waitUntil: 'networkidle' });
    // A cold reload can be network-idle before the bridge and welcome screen are ready.
    // Use the navigation budget for both, keeping the shorter deadline for editor actions.
    await Promise.all([
        page.waitForFunction(() => Number.isFinite(window.__foliaReadyAt), null, { timeout: 60_000 }),
        page.locator('.waiting-screen h1').waitFor({ timeout: 60_000 }),
    ]);
    await page.locator('.desktop-topbar [data-settings-trigger]').click();
    assert(await edit.isDisabled());
    await external.click();
    const offline = await command('openFia');
    await reply('fiaFile', { requestId: offline.requestId, status: 'opened', name: 'offline.fia', content: JSON.stringify(file) });
    await dialog.waitFor();
    assert.equal(await button('使用当前播放器试听').count(), 0);
    assert.equal(await button('另存并应用').count(), 0);
    assert(await button('从选区前试听').isDisabled());

    // Cross another phrase with a drag. Undo, redo and seek must use the new order without changing row identity.
    const original = dialog.locator('[data-phrase="0"][data-word="-1"]');
    await original.waitFor();
    await dialog.evaluate(async el => {
        const entry = el.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect.getComputedTiming().endTime));
        await Promise.allSettled(entry.map(a => a.finished));
    });
    const drag = async (x, y, dx) => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y, { steps: 8 });
        await page.mouse.up();
    };
    const start = dialog.getByRole('spinbutton', { name: '开始（毫秒）' });
    const bounds = await original.boundingBox();
    const scale = await original.evaluate(el => parseFloat(el.style.left) / 0.4);
    await drag(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, scale * 2.4);
    assert.equal(await start.inputValue(), '2800');
    await button('撤销').click();
    assert.equal(await start.inputValue(), '400');
    await button('重做').click();
    assert.equal(await start.inputValue(), '2800');
    const strip = dialog.locator('.fia-strip');
    const ruler = await strip.boundingBox();
    const selected = dialog.locator('.fia-phrases [aria-pressed=true]');
    await page.mouse.move(ruler.x + scale * 1.9, ruler.y + 10);
    await page.mouse.down();
    await selected.filter({ hasText: '第2行' }).waitFor();
    await page.mouse.move(ruler.x + scale * 3.1, ruler.y + 10, { steps: 4 });
    await selected.filter({ hasText: '第1行' }).waitFor();
    await page.mouse.up();
    assert.match(await selected.innerText(), /第1行/);

    // The lower ticks pan the strip without seeking. Zoom then changes the geometry, preserving times.
    const scroll = () => strip.evaluate(el => el.parentElement.scrollLeft);
    const readout = dialog.locator('.fia-timeline output').first();
    const before = await scroll(), time = await readout.textContent();
    await drag(ruler.x + 460, ruler.y + 32, -160);
    assert.equal((await scroll()) - before, 160);
    assert.equal(await readout.textContent(), time);
    const width = await original.evaluate(el => parseFloat(el.style.width));
    await dialog.locator('.fia-zoom').getByRole('slider').press('ArrowRight');
    await page.waitForFunction(({ block, width }) => parseFloat(block.style.width) > width,
        { block: await original.elementHandle(), width });
    await phrases.last().click();
    await start.fill('5125');
    const copy = await save(false, 'saved');
    assert.deepEqual(copy.lyrics.lines.map(line => line.fullText), ['第2行', '第1行', '第3行']);
    assert.equal(copy.lyrics.lines[1].words[0].startTime, 2.8);
    assert.equal(copy.lyrics.lines[2].startTime, 5.125);
    assert.deepEqual(copy.song, file.song);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await external.waitFor();
    assert.equal(await page.evaluate(() => window.__foliaCommands.filter(m => ['import', 'mediaControl'].includes(m.type)).length), 0);
}
