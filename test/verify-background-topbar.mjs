import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { visualDialog, backgroundDialog, visualFrame, emitVisual, openVisualSettings, closeVisualSettings,
  openBackgroundSettings, closeBackgroundSettings, readVisual, waitVisual, dragVisualRange, reloadVisualSong } from './desktop-visual-fixture.mjs';
import { verifyColdSettingsOpen, verifySettingsSurfaceParity } from './desktop-settings-surface-checks.mjs';

// test/verify-background-topbar.mjs — direct desktop background entry, compact spacing and unchanged original rendering/settings persistence.
export async function verifyBackgroundTopbar(page, song, output) {
  const checks = [], samples = [], viewport = page.viewportSize();
  const saved = await page.evaluate(() => ({ storage: Object.fromEntries(Object.entries(localStorage)), prefs: window.__foliaMockPreferences(),
    testPrefs: sessionStorage.getItem('folia.test.mockPreferences'), appearance: {
      acrylic: document.querySelector('.desktop-lyrics').classList.contains('native-acrylic'),
      transparent: document.querySelector('.desktop-lyrics').classList.contains('transparent-background'),
      solid: document.querySelector('.desktop-lyrics').classList.contains('solid-surfaces'),
      highContrast: document.querySelector('.desktop-lyrics').classList.contains('high-contrast') } }));
  const packet = { key: song.key, title: song.title, artist: song.artist, cover: '', source: '独立背景设置验证', format: 'lrc',
    content: '[00:01.000]保留原版歌词画面\n[00:33.000]背景设置直接打开\n[00:42.000]下一行歌词' };
  const opener = () => page.locator('[data-background-settings-trigger]').and(page.getByRole('button', { name: '背景设置', exact: true }));
  // Each settings entry reflects only its own panel, including when switching directly between them.
  const activeEntry = async active => {
    for (const [name, button] of [['background', opener()], ['main', page.locator('[data-settings-trigger]')]]) {
      assert.equal(await button.getAttribute('aria-expanded'), String(active === name), `${name}: expanded state belongs to its own panel`);
      assert.equal(await button.evaluate(element => element.classList.contains('selected')), active === name, `${name}: only the open panel's entry is highlighted`);
    }
  };
  const windowState = (fullscreen = false, maximized = false) => emitVisual(page, 'windowState', { fullscreen, maximized, clickThrough: false });
  const focusedOpener = async () => {
    await page.waitForFunction(() => document.activeElement?.classList.contains('background-settings-button'));
    assert(await opener().evaluate(element => element === document.activeElement));
    assert.equal(await opener().getAttribute('aria-expanded'), 'false');
  };
  // Check hit targets and pinned header after scrolling, rather than asserting specific CSS padding numbers.
  const geometry = async context => {
    await backgroundDialog(page).evaluate(async element => {
      await Promise.allSettled(element.getAnimations({ subtree: true })
        .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished));
    });
    const content = backgroundDialog(page).locator('aside > .st-scroll');
    await content.evaluate(element => { element.scrollTop = 0; }); await visualFrame(page);
    const initial = await backgroundDialog(page).evaluate(element => {
      const heading = element.querySelector('header'), close = heading.querySelector('button');
      const content = element.querySelector('aside > .st-scroll');
      const card = content.querySelector('[data-visual-section="background"]'), rect = close.getBoundingClientRect();
      return { bounds: element.getBoundingClientRect().toJSON(), heading: heading.getBoundingClientRect().toJSON(), close: rect.toJSON(),
        content: content.getBoundingClientRect().toJSON(), card: card.getBoundingClientRect().toJSON(),
        scrollHeight: content.scrollHeight, clientHeight: content.clientHeight, width: innerWidth, height: innerHeight,
        closeHit: close.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        overflow: content.scrollWidth > content.clientWidth, role: element.getAttribute('role'), labelledBy: element.getAttribute('aria-labelledby') };
    });
    assert(initial.bounds.x >= 0 && initial.bounds.y >= 0 && initial.bounds.right <= initial.width && initial.bounds.bottom <= initial.height,
      `${context}: dialog stays inside the window`);
    assert(initial.closeHit && initial.close.width >= 28 && initial.close.height >= 28, `${context}: close button remains reachable`);
    assert(initial.card.left >= initial.content.left && initial.card.right <= initial.content.right,
      `${context}: original controls fit their content width`);
    assert.equal(initial.overflow, false, `${context}: the compact panel must not require horizontal scrolling`);
    assert.equal(initial.role, 'dialog'); assert(initial.labelledBy);
    await content.evaluate(element => { element.scrollTop = element.scrollHeight; }); await visualFrame(page);
    const scrolled = await backgroundDialog(page).locator('header').boundingBox(); assert(scrolled);
    assert(Math.abs(scrolled.y - initial.heading.y) <= 0.75, `${context}: scrolling content must not move the heading or its close button`);
    assert(await backgroundDialog(page).getByRole('button', { name: '返回', exact: true }).isVisible());
    await content.evaluate(element => { element.scrollTop = 0; }); await visualFrame(page);
    samples.push({ context, geometry: initial }); await page.screenshot({ path: `${output}/background-topbar-${context}.png` });
  };
  const configText = async format => {
    const details = (await openVisualSettings(page, 'global')).locator('[data-visual-config]');
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    await details.getByRole('button', { name: format === 'json' ? '复制 JSON' : '复制配置短码', exact: true }).click();
    await page.waitForFunction(format => {
      const value = document.querySelector('[aria-label="视觉配置内容"]')?.value || '';
      return format === 'json' ? value.startsWith('{') : value.startsWith('folia-theme:');
    }, format);
    return details.getByRole('textbox', { name: '视觉配置内容', exact: true }).inputValue();
  };
  const applyConfig = async text => {
    const details = (await openVisualSettings(page, 'global')).locator('[data-visual-config]');
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    await details.getByRole('textbox', { name: '视觉配置内容', exact: true }).fill(text);
    await details.getByRole('button', { name: '应用配置', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.desktop-visual-feedback')?.textContent.includes('视觉配置已应用'));
    await visualFrame(page);
  };
  let stage = 'fixture';
  try {
    stage = 'cold-first-open'; await verifyColdSettingsOpen(page, checks, samples);
    stage = 'fixture';
    await page.evaluate(() => {
      localStorage.setItem('folia.desktop.mode.v1', 'classic'); localStorage.removeItem('folia.desktop.backgroundEnabled.v1');
      sessionStorage.setItem('folia.test.mockPreferences', JSON.stringify({ autoImmersive: false, audioReactive: false, transparentBackground: false }));
    });
    await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet);
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false }); await windowState();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { const props = window.__foliaReadVisualizerProps(); window.__foliaBackgroundClock = props.currentTime; window.__foliaBackgroundLines = props.lines; });
    stage = 'independent-entry';
    assert.equal(await opener().count(), 1); assert(await opener().isVisible()); assert.equal(await opener().getAttribute('aria-expanded'), 'false');
    assert.equal(await opener().locator('.lucide-wallpaper').count(), 1);
    await opener().locator('svg').click(); await backgroundDialog(page).waitFor();
    assert.equal(await visualDialog(page).count(), 1);
    await activeEntry('background');
    assert.equal(await backgroundDialog(page).getByRole('tab', { name: '背景', exact: true, selected: true }).count(), 1);
    await geometry('window'); await closeBackgroundSettings(page); await focusedOpener(); await activeEntry(null);
    await openVisualSettings(page, 'common');
    assert.deepEqual(await visualDialog(page).getByRole('tab').allTextContents(), ['歌词动画', '背景', '字体', '字幕', '全局']);
    await activeEntry(null); await closeVisualSettings(page);
    checks.push('the topbar Wallpaper button enters the background tab in the same five-tab studio as the style menu');

    stage = 'independent-entry-state';
    for (const [width, height] of [[1280, 800], [450, 300]]) {
      await page.setViewportSize({ width, height });
      await page.locator('[data-settings-trigger]').click(); await page.locator('.desktop-main-settings').waitFor(); await activeEntry('main');
      await opener().click(); await backgroundDialog(page).waitFor();
      assert.equal(await page.locator('.desktop-main-settings').count(), 0); await activeEntry('background');
      await page.keyboard.press('Escape'); await backgroundDialog(page).waitFor({ state: 'detached' }); await activeEntry(null);
      await focusedOpener();
      await page.locator('[data-settings-trigger]').click(); await page.locator('.desktop-main-settings').waitFor(); await activeEntry('main');
      await page.keyboard.press('Escape'); await page.locator('.desktop-main-settings').waitFor({ state: 'detached' }); await activeEntry(null);
      assert(await page.locator('[data-settings-trigger]').evaluate(element => element === document.activeElement));
    }
    checks.push('wide and narrow windows highlight the open entry, switch from main settings to the modal studio and restore each entry focus on Escape');

    stage = 'shared-settings-surfaces'; await verifySettingsSurfaceParity(page, output, checks, samples);

    stage = 'compact-and-fullscreen';
    for (const [context, width, height, fullscreen, maximized] of [
      ['maximized', 1280, 800, false, true], ['fullscreen', 1280, 800, true, false],
      ['450x300-window', 450, 300, false, false], ['450x300-fullscreen', 450, 300, true, false]]) {
      await page.setViewportSize({ width, height }); await windowState(fullscreen, maximized);
      assert(await opener().isVisible(), `${context}: the background action stays directly on the topbar`);
      assert.equal(await page.locator('.topbar-more-menu .background-settings-button').count(), 0);
      await openBackgroundSettings(page); await geometry(context); await closeBackgroundSettings(page); await focusedOpener();
    }
    checks.push('maximized, native fullscreen and 450x300 window/fullscreen keep the direct background action, fitting original controls and a fixed reachable close header while content scrolls');

    stage = 'immersion-entry';
    await page.setViewportSize({ width: 450, height: 300 }); await windowState();
    await page.getByRole('button', { name: '沉浸显示', exact: true }).click(); await page.mouse.move(225, 150); await page.mouse.move(225, 18);
    await page.locator('.immersive.top-controls-revealed').waitFor(); await openBackgroundSettings(page);
    assert.equal(await page.locator('.immersive').count(), 0); await geometry('450x300-immersion-restored'); await closeBackgroundSettings(page); await focusedOpener();
    await windowState(true); await page.getByRole('button', { name: '沉浸显示', exact: true }).click();
    await page.getByRole('button', { name: '显示控制栏', exact: true }).click(); await page.locator('.immersive').waitFor({ state: 'detached' });
    await openBackgroundSettings(page); await closeBackgroundSettings(page); await focusedOpener();
    checks.push('windowed immersion reveals the topbar background button at the upper edge; native fullscreen immersion restores controls through the existing eye button before opening backgrounds');

    stage = 'original-background-cards';
    await page.setViewportSize({ width: 1280, height: 800 }); await windowState();
    const section = await openBackgroundSettings(page), enabled = section.getByRole('switch', { name: '启用原版歌词背景', exact: true });
    assert.equal(await enabled.getAttribute('aria-checked'), 'false'); await enabled.click(); await waitVisual(page, { 'background.transparent': false });
    const chooseBackground = mode => section.getByRole('radiogroup', { name: '背景类型', exact: true })
      .locator(`[role="radio"][data-value="${mode}"]`).click();
    for (const mode of ['common', 'latent', 'monet', 'nomand', 'sora']) {
      await chooseBackground(mode); await waitVisual(page, { 'background.mode': mode });
      const card = section.locator(`[data-background-settings="${mode}"]`); await card.waitFor();
      assert(await card.locator('input,button').count() > 0); assert.equal(await page.locator('audio,video').count(), 0);
      samples.push({ context: 'background-card', mode, controls: await card.locator('input,button').count() });
    }
    checks.push('the studio background tab mounts all five desktop registry cards, applies each genuine mode to the renderer and keeps the lyric-only application free of media elements');

    stage = 'ascii-background';
    const cover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#102035"/><circle cx="160" cy="120" r="81" fill="#EDB170"/></svg>');
    await emitVisual(page, 'session', { ...song, playing: false, position: 36, cover });
    await chooseBackground('nomand');
    const effects = section.locator('[data-background-settings="nomand"]');
    await effects.getByRole('radio', { name: '字符画', exact: true }).click();
    await waitVisual(page, { 'background.nomand.tuning.effect': 'ascii' });
    await effects.getByRole('slider', { name: '字符尺寸', exact: true }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('.desktop-stage canvas')].some(canvas =>
      canvas.style.imageRendering === 'pixelated' && canvas.parentElement.style.opacity === '1' && canvas.width > 0 && canvas.height > 0));
    await closeBackgroundSettings(page);
    await page.screenshot({ path: `${output}/background-ascii.png` });
    await openBackgroundSettings(page);
    checks.push('the local cover renders through the Nomand ASCII WebGL layer and exposes glyph controls without starting media');

    stage = 'draft-and-transparency';
    await chooseBackground('common'); await waitVisual(page, { 'background.mode': 'common' });
    const common = section.locator('[data-background-settings="common"]');
    const coverColor = common.getByRole('switch', { name: '添加封面色彩', exact: true });
    if (await coverColor.getAttribute('aria-checked') !== 'true') await coverColor.click();
    await waitVisual(page, { 'background.common.useCoverColorBg': true });
    const range = common.getByRole('slider', { name: '叠层透明度', exact: true }), previous = await readVisual(page);
    const opacity = await dragVisualRange(page, range, previous.background.common.opacity > 0.5 ? 0.25 : 0.8, async draft => {
      assert.notEqual(draft, previous.background.common.opacity); assert.equal((await readVisual(page)).background.common.opacity, previous.background.common.opacity);
    });
    await waitVisual(page, { 'background.common.opacity': opacity });
    assert(await page.evaluate(() => { const props = window.__foliaReadVisualizerProps(); return props.currentTime === window.__foliaBackgroundClock && props.lines === window.__foliaBackgroundLines; }));
    await emitVisual(page, 'appearance', { acrylic: false, transparent: true, solid: false, highContrast: false }); await waitVisual(page, { 'background.transparent': true });
    assert.equal(await enabled.getAttribute('aria-checked'), 'true'); assert(await section.getByText('当前开启了透明背景，原版背景暂时不绘制', { exact: false }).isVisible());
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false }); await waitVisual(page, { 'background.transparent': false });
    checks.push('the genuine background opacity slider commits only on release while preserving lyric and clock references; transparent playback suppresses drawing without resetting the enabled background');

    stage = 'configuration-roundtrip';
    const json = await configText('json'), code = await configText('code'), exported = JSON.parse(json);
    assert.equal(exported.nomandBackgroundTuning.effect, 'ascii'); assert.equal(exported.desktopBackgroundEnabled, true); assert.equal(exported.visualizerBackgroundMode, 'common'); assert.equal(exported.backgroundOpacity, opacity);
    for (const [format, text] of [['JSON', json], ['original-shortcode', code]]) {
      await applyConfig(JSON.stringify({ ...exported, desktopBackgroundEnabled: false, backgroundOpacity: 0.1 }));
      await waitVisual(page, { 'background.transparent': true, 'background.common.opacity': 0.1 });
      await applyConfig(text); await waitVisual(page, { 'background.transparent': false, 'background.common.opacity': opacity, 'background.mode': 'common' });
      samples.push({ context: `${format}-roundtrip`, ...await readVisual(page) });
    }
    await writeFile(`${output}/background-topbar-export.json`, json); await writeFile(`${output}/background-topbar-export.txt`, code);
    checks.push('the background page retains JSON and original compressed-shortcode import/export and restores the actual enabled mode and opacity after changes');

    stage = 'reload';
    await closeBackgroundSettings(page); await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet);
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false });
    await waitVisual(page, { 'background.transparent': false, 'background.common.opacity': opacity, 'background.mode': 'common' });
    await openBackgroundSettings(page); assert.equal(await backgroundDialog(page).getByRole('switch', { name: '启用原版歌词背景', exact: true }).getAttribute('aria-checked'), 'true');
    checks.push('a real browser reload restores the background selection and released parameters through the existing production storage');

    stage = 'keyboard-and-focus';
    const controls = await backgroundDialog(page).evaluate(element => [...element.querySelectorAll('button:not(:disabled),input:not(:disabled):not([type=hidden]),textarea:not(:disabled),summary,[tabindex="0"]')]
      .filter(control => control.getClientRects().length > 0).length);
    for (const key of ['Tab', 'Shift+Tab']) for (let index = 0; index <= controls; index++) {
      await page.keyboard.press(key); assert(await backgroundDialog(page).evaluate(element => element.contains(document.activeElement)), `${key}: focus stays within the independent background dialog`);
    }
    await windowState(true);
    const selected = backgroundDialog(page).getByRole('radiogroup', { name: '背景类型', exact: true }).getByRole('radio', { checked: true });
    await selected.focus(); assert.equal(await selected.getAttribute('data-value'), 'common');
    await page.keyboard.press('Escape'); await backgroundDialog(page).waitFor({ state: 'detached' }); await focusedOpener();
    assert.equal(await page.locator('.native-fullscreen').count(), 1);
    checks.push('Tab and Shift+Tab remain inside the studio; Escape on the current background returns focus to the permanent topbar button in fullscreen');
    await writeFile(`${output}/background-topbar-results.json`, JSON.stringify({ checks, samples }, null, 2));
    console.log(`PASS independent topbar background: ${checks.length} checks`); return checks;
  } catch (error) {
    await writeFile(`${output}/background-topbar-primary-failure.json`, JSON.stringify({ stage, error: String(error), checks, samples, snapshot: await readVisual(page) }, null, 2));
    await page.screenshot({ path: `${output}/background-topbar-primary-failure.png` }); throw error;
  } finally {
    await closeVisualSettings(page); await windowState(); await emitVisual(page, 'restore', {});
    await page.evaluate(saved => {
      localStorage.clear(); for (const [key, value] of Object.entries(saved.storage)) localStorage.setItem(key, value);
      if (saved.testPrefs === null) sessionStorage.removeItem('folia.test.mockPreferences'); else sessionStorage.setItem('folia.test.mockPreferences', saved.testPrefs);
    }, saved);
    await page.setViewportSize(viewport); await reloadVisualSong(page, song, packet);
    await page.evaluate(prefs => window.__foliaSetMockPreferences(prefs), saved.prefs); await emitVisual(page, 'appearance', saved.appearance);
  }
}
