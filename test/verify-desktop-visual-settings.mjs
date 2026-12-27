import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { assertDynamicModes, dynamicModes, desktopSelect, openDesktopMenu, selectDesktopOption } from './desktop-select.mjs';
import { visualDialog, visualSurface, backgroundDialog, visualFrame, emitVisual, openVisualSettings, closeVisualSettings, readVisual, waitVisual,
  dragVisualRange, pauseVisualPreview, reloadVisualSong, waitForVisualStage } from './desktop-visual-fixture.mjs';
import { verifyDesktopVisualAssets } from './verify-desktop-visual-assets.mjs';
import { verifyDesktopSegmentation } from './verify-desktop-segmentation.mjs';
import { verifyDesktopMonetAudio } from './verify-desktop-monet-audio.mjs';

// test/verify-desktop-visual-settings.mjs — real original settings, committed renderer props, persistence and appearance roundtrips.
export async function verifyDesktopVisualSettings(page, song, output) {
  const checks = [], samples = [], viewport = page.viewportSize();
  const saved = await page.evaluate(() => ({ storage: Object.fromEntries(Object.entries(localStorage)), prefs: window.__foliaMockPreferences(),
    testPrefs: sessionStorage.getItem('folia.test.mockPreferences'), appearance: {
      acrylic: document.querySelector('.desktop-lyrics').classList.contains('native-acrylic'),
      transparent: document.querySelector('.desktop-lyrics').classList.contains('transparent-background'),
      solid: document.querySelector('.desktop-lyrics').classList.contains('solid-surfaces'),
      highContrast: document.querySelector('.desktop-lyrics').classList.contains('high-contrast') } }));
  const packet = { key: song.key, title: song.title, artist: song.artist, cover: '', source: '原版视觉设置验证', format: 'lrc',
    content: '[00:01.000]保留原版歌词画面\n[00:33.000]参数直接传给原版渲染器\n[00:42.000]下一行歌词', translation: '[00:33.000]实际字幕译文', romanization: '[00:33.000]yuan ban zi mu' };
  let stage = 'fixture';
  const record = async context => { const snapshot = await readVisual(page); assert(snapshot); samples.push({ context, ...snapshot }); return snapshot; };
  const setTab = section => openVisualSettings(page, section);
  const styleShelf = () => visualDialog(page).locator('[data-style-shelf]');
  const chooseStyle = async mode => {
    await styleShelf().locator(`[role="radio"][data-value="${mode}"]`).click({ timeout: 90_000 });
    await waitVisual(page, { mode });
  };
  // A codec round trip stays in the same card. Do not restart its animation for every paste.
  const openConfig = async () => {
    const details = visualSurface(page).locator('[data-visual-config]');
    if (!await details.isVisible()) await setTab('global');
    await pauseVisualPreview(page);
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    return details;
  };
  const exportText = async format => {
    const details = await openConfig();
    await details.getByRole('button', { name: format === 'json' ? '复制 JSON' : '复制配置短码', exact: true }).click();
    const input = details.getByRole('textbox', { name: '视觉配置内容', exact: true });
    await page.waitForFunction(format => {
      const value = document.querySelector('[aria-label="视觉配置内容"]')?.value || '';
      return format === 'json' ? value.startsWith('{') : value.startsWith('folia-theme:');
    }, format);
    return input.inputValue();
  };
  const importText = async text => {
    const details = await openConfig();
    const input = details.getByRole('textbox', { name: '视觉配置内容', exact: true });
    await input.fill(text, { timeout: 90_000 });
    assert(await input.inputValue() === text, 'the entire JSON or shortcode must be present before applying');
    await details.getByRole('button', { name: '应用配置', exact: true }).click({ timeout: 90_000 });
    await page.waitForFunction(() => document.querySelector('.desktop-visual-feedback')?.textContent.includes('视觉配置已应用'));
    await visualFrame(page);
  };
  try {
    // Start from isolated settings; the application's static-mode controls remain part of this flow.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      localStorage.setItem('folia.desktop.mode.v1', 'classic'); localStorage.removeItem('folia.desktop.backgroundEnabled.v1');
      // Restored non-HTTP media must remain rejected; the real supported video flow has its own verification.
      localStorage.setItem('video_layer_enabled', 'true'); localStorage.setItem('video_layer_url', 'data:video/mp4;base64,AAAA');
      sessionStorage.setItem('folia.test.mockPreferences', JSON.stringify({ autoImmersive: false, audioReactive: false, transparentBackground: false }));
    });
    await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet);
    await page.waitForFunction(() => window.__foliaReadVisualizerProps?.()?.currentTime.get() === 36);
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false });
    const initial = await record('initial'); assert.equal(initial.background.transparent, true);
    const originalClock = await page.evaluate(() => { const props = window.__foliaReadVisualizerProps(); window.__foliaVisualOriginalClock = props.currentTime; window.__foliaVisualOriginalLines = props.lines; return props.currentTime.get(); });
    stage = 'menu-footer';
    await desktopSelect(page, '歌词样式').focus(); await page.keyboard.press('ArrowDown');
    const menu = page.locator('.desktop-top-menu'); await menu.waitFor();
    assert.equal(await menu.getAttribute('role'), 'group');
    assert.equal(await menu.getByRole('listbox', { name: '歌词样式', exact: true }).getByRole('option').count(), dynamicModes.length + 1);
    assert.equal(await menu.getByRole('option').filter({ hasText: '静止' }).count(), 0);
    const footer = menu.getByRole('button', { name: '更多设置', exact: false });
    assert.equal(await footer.getAttribute('role'), null); assert.equal(await footer.count(), 1);
    await page.keyboard.press('Tab'); assert(await footer.evaluate(element => element === document.activeElement));
    await page.keyboard.press('Shift+Tab'); assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-value')), 'classic');
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await verifyStudio(page, output, checks); await visualDialog(page).waitFor(); await menu.waitFor({ state: 'detached' });
    assert.equal((await record('more-settings-open')).mode, 'classic');
    assert.equal(await visualDialog(page).getByRole('tab').count(), 5);
    assert.deepEqual(await visualDialog(page).getByRole('tab').allTextContents(), ['歌词动画', '背景', '字体', '字幕', '全局']);
    assert.equal(await page.locator('[data-desktop-visual-settings]').count(), 0);
    assert.equal(await visualDialog(page).getByRole('button', { name: '桌面选项', exact: true }).count(), 0);
    await page.screenshot({ path: `${output}/visual-settings-original-panel.png` });
    checks.push('the real more-settings footer supports Tab/Shift+Tab and opens one studio with five tabs, a persistent search and no desktop-options button or duplicate settings dialog');

    stage = 'registry-cards';
    const panel = await setTab('visualizer'), grid = styleShelf();
    // verifyStudio exercised ongoing playback. Inspect all real style cards without a second running clock.
    await pauseVisualPreview(page);
    const modes = await grid.locator('[role="radio"][data-value]:not([data-value="still"]):not([data-value="__random__"])').evaluateAll(elements => elements.map(element => ({ value: element.dataset.value, label: element.textContent.trim() })));
    assertDynamicModes(modes); assert(!modes.some(mode => mode.value === 'still'));
    assert.equal(modes.filter(mode => mode.value === 'metaphor' && mode.label === '隐喻').length, 1);
    assert.equal(modes.filter(mode => mode.value === 'tune' && mode.label === '调谐').length, 1);
    assert.equal(modes.filter(mode => mode.value === 'miro' && mode.label === '米偌').length, 1);
    assert.equal(await grid.locator('[role="radio"][data-value="still"]').count(), 1);
    let withPanel = 0, withoutPanel = 0;
    for (const mode of [...modes, { value: 'still', label: '静止' }]) {
      await chooseStyle(mode.value);
      if (mode.value === 'still') await page.locator('.desktop-lyrics > .desktop-stage .visualizer-still').waitFor();
      else await page.waitForFunction(mode => Boolean(window.__foliaReadResolvedVisualizerProps(mode)), mode.value);
      assert.equal((await readVisual(page)).isPreviewMode, false); assert.equal(await page.locator('audio,video').count(), 0);
      if (mode.value !== 'still') assert.equal(await page.evaluate(mode => window.__foliaReadResolvedVisualizerProps(mode)?.isPreviewMode, mode.value), false);
      const originalPanel = panel.locator(`[data-visualizer-settings="${mode.value}"]`); await originalPanel.waitFor();
      const none = mode.value === 'still';
      assert.equal(await originalPanel.getByText('这个样式没有参数', { exact: true }).count(), none ? 1 : 0);
      if (none) { withoutPanel++; assert.equal(await originalPanel.locator('input,button').count(), 0); }
      else { withPanel++; assert(await originalPanel.locator('input,button').count() > 0, `${mode.value}: the real registry panel exposes its own controls`); }
      assert.equal(await grid.locator(`[role="radio"][data-value="${mode.value}"]`).getAttribute('aria-checked'), 'true');
      const canSegment = ['classic', 'partita', 'sonnet', 'tempera', 'lumiere', 'nebbia', 'hanabi', 'metaphor'].includes(mode.value);
      // Both the preview and the main stage render the switch. Let their outgoing layers retire before opening the next tab.
      await page.locator('[data-visualizer-style][inert]').first().waitFor({ state: 'detached', timeout: 60_000 });
      const grouping = await setTab('global');
      assert.equal(await grouping.getByRole('button', { name: '本曲歌词分词', exact: true }).isDisabled(), !canSegment);
      await setTab('visualizer');
      samples.push({ context: 'registry-card', ...mode, dedicatedPanel: !none, canSegment });
    }
    assert.equal(withPanel, dynamicModes.length); assert.equal(withoutPanel, 1);
    assert.equal(await desktopSelect(page, '歌词样式').getAttribute('data-value'), 'still');
    await closeVisualSettings(page);
    const stillMenu = await openDesktopMenu(page, '歌词样式');
    assert.equal(await stillMenu.getByRole('option').count(), dynamicModes.length + 1); assert.equal(await stillMenu.locator('[data-value="still"]').count(), 0);
    await page.keyboard.press('Escape'); await stillMenu.waitFor({ state: 'detached' });
    stage = 'nebbia';
    await setTab('visualizer');
    await pauseVisualPreview(page);
    await chooseStyle('nebbia');
    await waitForVisualStage(page, 'nebbia');
    const nebbia = panel.locator('[data-visualizer-settings="nebbia"]');
    const directWrite = nebbia.getByRole('switch', { name: '直接手写', exact: true });
    const directFade = nebbia.getByRole('slider', { name: '淡出', exact: true });
    await directWrite.click();
    await waitVisual(page, { 'visualizerTunings.nebbia.directWrite': true });
    await directFade.waitFor();
    await directWrite.click();
    await waitVisual(page, { 'visualizerTunings.nebbia.directWrite': false });
    await directFade.waitFor({ state: 'detached' });
    // Each switch rebuilds the stage and preview WebGL contexts. On SwiftShader the click can
    // finish after the selection has committed. Keep the usual assertion deadline after input.
    const selectNebbiaLayer = async (name, expected) => {
      const button = nebbia.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded({ timeout: 90_000 });
      await button.click({ timeout: 90_000 });
      await waitVisual(page, expected);
      assert.equal(await button.getAttribute('aria-pressed'), 'true', name);
    };
    await selectNebbiaLayer('雪夜街道', { 'visualizerTunings.nebbia.behind': 'snowNight' });
    await selectNebbiaLayer('融雪', { 'visualizerTunings.nebbia.behind': 'snowNight', 'visualizerTunings.nebbia.glass': 'snow' });
    await nebbia.getByRole('slider', { name: '雪地的亮度', exact: true }).waitFor();
    await nebbia.getByRole('slider', { name: '地面积雪化得多快', exact: true }).waitFor();
    // A disabled background intentionally leaves the glass translucent. Verify both actual WebGL targets.
    const waitForGlass = transparent => page.waitForFunction(alpha => {
      const canvas = document.querySelector('.desktop-stage [data-visualizer-style="nebbia"]:not([inert]) canvas');
      return canvas && canvas.width && canvas.height && canvas.getContext('webgl2')?.getContextAttributes()?.alpha === alpha;
    }, transparent);
    const toggleBackground = async enabled => {
      const background = await setTab('background');
      // Reopening the studio starts a new live preview alongside the snow scene on the desktop.
      await pauseVisualPreview(page);
      const control = background.getByRole('switch', { name: '启用原版歌词背景', exact: true });
      assert.equal(await control.getAttribute('aria-checked'), String(!enabled));
      await control.click({ timeout: 90_000 });
      await waitVisual(page, { 'background.transparent': !enabled });
    };
    await waitForGlass(true);
    await closeVisualSettings(page);
    await page.locator('.desktop-stage [data-visualizer-style][inert]').waitFor({ state: 'detached' });
    await page.screenshot({ path: `${output}/nebbia-snow-glass.png` });
    await toggleBackground(true);
    await waitForGlass(false);
    await closeVisualSettings(page);
    await page.screenshot({ path: `${output}/nebbia-snow-night.png` });
    await toggleBackground(false);
    await waitForGlass(true);
    await setTab('visualizer');
    await visualDialog(page).getByRole('button', { name: '默认', exact: true }).click();
    checks.push('Nebbia renders snowy street and melting glass in opaque and transparent modes and restores background preferences');
    stage = 'miro';
    await chooseStyle('miro');
    await waitForVisualStage(page, 'miro');
    await page.locator('[data-visualizer-style][inert]').first().waitFor({ state: 'detached', timeout: 60_000 });
    const miro = panel.locator('[data-visualizer-settings="miro"]');
    const miroSwitch = name => miro.getByRole('switch', { name, exact: true });
    const mix = miro.getByRole('slider', { name: '主题色占比', exact: true });
    const setMiroSnow = async enabled => {
      await pauseVisualPreview(page);
      const snow = miroSwitch('雾笺 · 雪夜街道');
      assert.equal(await snow.getAttribute('aria-checked'), String(!enabled));
      await snow.scrollIntoViewIfNeeded({ timeout: 90_000 });
      await snow.click({ timeout: 90_000 });
      await waitVisual(page, { 'visualizerTunings.miro.snowNight': enabled });
      assert.equal(await snow.getAttribute('aria-checked'), String(enabled));
    };
    await setMiroSnow(true);
    await miro.getByText(/纸面和雪夜已隐藏/).waitFor();
    // The settings kit disables a whole row with inert, including its range and readout.
    const mixDisabled = () => mix.evaluate(input => Boolean(input.closest('[inert]')));
    assert(await mixDisabled());
    // Inspect the live stage, not the always-opaque studio preview.
    const miroStage = page.locator('.desktop-stage [data-visualizer-style="miro"]:not([inert])');
    const checkMiroPaper = async alpha => {
      await page.waitForFunction(({ surface, alpha }) => {
        const canvas = surface.querySelector('canvas.pointer-events-none');
        return canvas?.width > 0 && canvas.getContext('2d')?.getImageData(2, 2, 1, 1).data[3] === alpha;
      }, { surface: await miroStage.elementHandle(), alpha });
    };
    await checkMiroPaper(0);
    await toggleBackground(true);
    await closeVisualSettings(page);
    await miroStage.locator('canvas.opacity-70').waitFor();
    await page.waitForFunction(surface => {
      const street = surface.querySelector('canvas.opacity-70');
      if (street?.style.visibility !== 'visible') return false;
      const gl = street.getContext('webgl2');
      return gl && Boolean(gl.getParameter(gl.CURRENT_PROGRAM));
    }, await miroStage.elementHandle());
    await page.screenshot({ path: `${output}/miro-snow-night.png` });
    await setTab('visualizer');
    await setMiroSnow(false);
    await miroStage.locator('canvas.opacity-70').waitFor({ state: 'detached' });
    await checkMiroPaper(255);
    await closeVisualSettings(page);
    await page.screenshot({ path: `${output}/miro-paper.png` });
    await toggleBackground(false);
    await checkMiroPaper(0);
    await setTab('visualizer');
    await setMiroSnow(true);
    checks.push('Miro paints its snow scene and opaque paper only when the desktop background is enabled');
    await miroSwitch('背景透明').click();
    await waitVisual(page, { 'visualizerTunings.miro.snowNight': false, 'visualizerTunings.miro.transparent': true });
    assert.equal(await mixDisabled(), false);
    assert.equal(await miro.getByText(/纸面和雪夜已隐藏/).count(), 0);
    await miroSwitch('主歌词与译文互换').click();
    await miroSwitch('关键字着色').click();
    await mix.press('Home');
    await waitVisual(page, { 'visualizerTunings.miro.themeColorMix': 0, 'visualizerTunings.miro.swapTranslation': true,
      'visualizerTunings.miro.keywordColors': false });
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('miro_tuning'))), (await readVisual(page)).visualizerTunings.miro);
    await visualDialog(page).getByRole('button', { name: '默认', exact: true }).click();
    await waitVisual(page, { 'visualizerTunings.miro.transparent': false, 'visualizerTunings.miro.themeColorMix': 1,
      'visualizerTunings.miro.swapTranslation': false, 'visualizerTunings.miro.keywordColors': true });
    await miroSwitch('雾笺 · 雪夜街道').evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.mouse.move(20, 20);
    await visualFrame(page);
    await page.screenshot({ path: `${output}/miro-studio.png` });
    checks.push('Miro theme mix, subtitle swap, colours and mutually exclusive backdrops reach the active renderer and reset');
    stage = 'registry-cards';
    await chooseStyle('metaphor');
    const metaphorPanel = panel.locator('[data-visualizer-settings="metaphor"]');
    const metaphorBefore = (await readVisual(page)).visualizerTunings.metaphor;
    const metaphorStored = await page.evaluate(() => localStorage.getItem('metaphor_tuning'));
    const cutPace = await dragVisualRange(page, metaphorPanel.getByRole('slider', { name: '切换快慢', exact: true }), 0.8, async draft => {
      assert.notEqual(draft, metaphorBefore.cutPace);
      assert.deepEqual((await readVisual(page)).visualizerTunings.metaphor, metaphorBefore);
      assert.equal(await page.evaluate(() => localStorage.getItem('metaphor_tuning')), metaphorStored);
    });
    await waitVisual(page, { 'visualizerTunings.metaphor.cutPace': cutPace });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('metaphor_tuning')).cutPace), cutPace);
    const keywordColors = metaphorPanel.getByRole('switch', { name: '关键字着色', exact: true });
    const keywordColorsBefore = await keywordColors.getAttribute('aria-checked') === 'true';
    await keywordColors.click(); await waitVisual(page, { 'visualizerTunings.metaphor.keywordColors': !keywordColorsBefore });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('metaphor_tuning')).keywordColors), !keywordColorsBefore);
    await visualDialog(page).getByRole('button', { name: '默认', exact: true }).click();
    await waitVisual(page, { 'visualizerTunings.metaphor.cutPace': 1, 'visualizerTunings.metaphor.keywordColors': false });
    checks.push('Metaphor slider drafts preserve committed settings until release; its scalar, keyword-color switch and reset reach the renderer and original storage key');
    await chooseStyle('classic');
    checks.push('all upstream dynamic modes and separate still mode mount with their dedicated cards and one explicit no-card state');
    console.log('PASS visual settings', { dynamicModes: dynamicModes.length, withPanel, withoutPanel });
    stage = 'monet-live-spectrum'; checks.push(...await verifyDesktopMonetAudio(page, output, samples));
    await setTab('visualizer'); await chooseStyle('classic');

    stage = 'common-and-draft';
    const global = await setTab('global');
    const staticToggle = global.getByRole('switch', { name: '减少动态效果', exact: true });
    if (await staticToggle.getAttribute('aria-checked') !== 'true') await staticToggle.click();
    await waitVisual(page, { staticMode: true }); await staticToggle.click(); await waitVisual(page, { staticMode: false });
    const common = await setTab('common');
    await visualDialog(page).getByRole('button', { name: '默认', exact: true }).click();
    await waitVisual(page, { staticMode: false, 'theme.fontStyle': 'sans', lyricsFontScale: 1, visualizerOpacity: 1 });
    checks.push('the global static-mode switch reaches the existing store and the font tab Default resets typography and opacity in the same studio');
    await setTab('global');
    await selectDesktopOption(page, '动画强度', { value: 'chaotic' }); await waitVisual(page, { 'theme.animationIntensity': 'chaotic' });
    await setTab('common');
    await common.getByRole('radiogroup', { name: '字体', exact: true }).locator('[role="radio"][data-value="serif"]').click(); await waitVisual(page, { 'theme.fontStyle': 'serif' });
    await common.getByRole('radiogroup', { name: '字体', exact: true }).locator('[role="radio"][data-value="custom"]').click();
    const fontPicker = page.getByRole('dialog', { name: '选择自定义字体', exact: true });
    await fontPicker.getByRole('textbox', { name: '搜索字体', exact: true }).fill('yahei');
    await fontPicker.getByRole('button', { name: 'Microsoft YaHei Microsoft YaHei', exact: true }).click();
    await fontPicker.getByRole('button', { name: '关闭', exact: true }).click();
    await fontPicker.waitFor({ state: 'detached' });
    await waitVisual(page, { 'theme.fontFamily': 'Microsoft YaHei' });
    const scale = common.getByRole('slider', { name: '字号', exact: true }), beforeScale = await readVisual(page);
    const scaleStorageBefore = await page.evaluate(() => localStorage.getItem('lyrics_font_scale'));
    let scaleValue = await dragVisualRange(page, scale, 0.8, async draft => {
      assert.notEqual(draft, beforeScale.lyricsFontScale);
      assert.equal((await readVisual(page)).lyricsFontScale, beforeScale.lyricsFontScale, 'the slider draft must not reconfigure the original renderer while held');
      assert.equal(await page.evaluate(() => localStorage.getItem('lyrics_font_scale')), scaleStorageBefore);
    });
    await waitVisual(page, { lyricsFontScale: scaleValue });
    assert.equal(await page.evaluate(() => Number(localStorage.getItem('lyrics_font_scale'))), scaleValue);
    // Shared studio sliders hold pointer drags as drafts; each keyboard step is a discrete committed edit.
    await scale.focus();
    const scaleStep = Number(await scale.getAttribute('step'));
    for (let count = 1; count <= 2; count++) {
      await page.keyboard.down('ArrowLeft');
      const expected = Number((scaleValue - scaleStep * count).toFixed(6));
      await waitVisual(page, { lyricsFontScale: expected });
      assert.equal(Number(await scale.inputValue()), expected, 'each keyboard press moves exactly one slider step');
      assert.equal(await page.evaluate(() => Number(localStorage.getItem('lyrics_font_scale'))), expected);
    }
    const keyboardScale = Number((scaleValue - scaleStep * 2).toFixed(6));
    await page.keyboard.up('ArrowLeft'); await visualFrame(page);
    assert.equal((await readVisual(page)).lyricsFontScale, keyboardScale, 'releasing the key does not add another edit');
    assert.equal(await page.evaluate(() => Number(localStorage.getItem('lyrics_font_scale'))), keyboardScale);
    scaleValue = keyboardScale;
    const opacityValue = await dragVisualRange(page, common.getByRole('slider', { name: '整体透明度', exact: true }), 0.6);
    await waitVisual(page, { visualizerOpacity: opacityValue });
    const commonChanged = await record('common-committed');
    assert.equal(commonChanged.theme.backgroundColor, initial.theme.backgroundColor); assert.equal(commonChanged.theme.accentColor, initial.theme.accentColor);
    assert(await page.evaluate(() => { const props = window.__foliaReadVisualizerProps(); return props.currentTime === window.__foliaVisualOriginalClock && props.lines === window.__foliaVisualOriginalLines; }));
    assert.equal(commonChanged.clock, originalClock);
    await page.screenshot({ path: `${output}/visual-settings-common-committed.png` });
    checks.push('intensity, font, size and opacity reach original props; pointer slider drafts commit on release and keyboard steps commit individually while preserving song colors, lyric references and clock');

    stage = 'tuning';
    const tuning = (await setTab('visualizer')).locator('[data-visualizer-settings="classic"]');
    const beforeTuning = await readVisual(page);
    const tuningValue = await dragVisualRange(page, tuning.getByRole('slider', { name: '呼吸浮动范围', exact: true }), 0.7, async draft => {
      assert.notEqual(draft, beforeTuning.visualizerTunings.classic.breathingFloatMultiplier);
      assert.deepEqual((await readVisual(page)).visualizerTunings.classic, beforeTuning.visualizerTunings.classic);
    });
    await waitVisual(page, { 'visualizerTunings.classic.breathingFloatMultiplier': tuningValue });
    checks.push('a genuine upstream tuning slider keeps its committed tuning unchanged during drag and applies its exact released value');

    stage = 'subtitle';
    const subtitle = await setTab('subtitle');
    const subtitleContent = subtitle.getByRole('combobox', { name: /^副字幕内容/ });
    // Compact menus close when an ancestor scrolls; keyboard selection avoids pointer auto-scroll moving the anchor.
    await subtitleContent.scrollIntoViewIfNeeded(); await visualFrame(page);
    await subtitleContent.press('ArrowDown');
    const subtitleMenu = page.getByRole('listbox', { name: '副字幕内容', exact: true });
    await subtitleMenu.waitFor();
    await subtitleContent.press('Home'); await subtitleContent.press('ArrowDown');
    assert.equal(await subtitleMenu.getByRole('option', { name: '罗马音', exact: true }).getAttribute('data-active'), 'true');
    await subtitleContent.press('Enter'); await subtitleMenu.waitFor({ state: 'detached' });
    await waitVisual(page, { subtitleContentMode: 'romanization' });
    const subtitleOpacity = await dragVisualRange(page, subtitle.getByRole('slider', { name: '字幕透明度', exact: true }), 0.5);
    await waitVisual(page, { subtitleOverlayOpacity: subtitleOpacity });
    const backgroundToggle = subtitle.getByRole('switch', { name: '字幕背景', exact: true });
    const previousBackground = await backgroundToggle.getAttribute('aria-checked') === 'true'; await backgroundToggle.click();
    await waitVisual(page, { subtitleOverlayBackground: !previousBackground });
    await page.screenshot({ path: `${output}/visual-settings-subtitle.png` });
    checks.push('subtitle content, opacity and background switches change the original subtitle props without inventing translation or timing');

    stage = 'background-priority';
    const bg = await setTab('background'), enable = bg.getByRole('switch', { name: '启用原版歌词背景', exact: true });
    assert.equal(await backgroundDialog(page).getByRole('tablist').count(), 1); assert.equal(await visualDialog(page).count(), 1);
    assert.equal(await enable.getAttribute('aria-checked'), 'false'); await enable.click(); await waitVisual(page, { 'background.transparent': false });
    const backgroundBefore = await readVisual(page);
    for (const value of ['common', 'latent', 'monet', 'nomand', 'sora']) {
      await bg.getByRole('radiogroup', { name: '背景类型', exact: true }).locator(`[role="radio"][data-value="${value}"]`).click(); await waitVisual(page, { 'background.mode': value });
      const card = bg.locator(`[data-background-settings="${value}"]`); await card.waitFor();
      assert(await card.locator('input,button').count() > 0, `${value}: the original background registry card has actual controls`);
      samples.push({ context: 'original-background-card', mode: value, controls: await card.locator('input,button').count() });
    }
    const backgroundMode = backgroundBefore.background.mode ?? null;
    await importText(JSON.stringify({ visualizerBackgroundMode: backgroundMode }));
    await waitVisual(page, { 'background.mode': backgroundMode });
    await setTab('background');
    await emitVisual(page, 'appearance', { acrylic: false, transparent: true, solid: false, highContrast: false });
    await waitVisual(page, { 'background.transparent': true });
    assert.equal(await enable.getAttribute('aria-checked'), 'true');
    assert(await bg.getByText('当前开启了透明背景，原版背景暂时不绘制', { exact: false }).isVisible());
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false });
    await waitVisual(page, { 'background.transparent': false });
    checks.push('the background tab in the same studio exposes all five supported original cards; background defaults off and transparent playback suppresses drawing without clearing the enabled selection');

    stage = 'codec';
    const json = await exportText('json'), exported = JSON.parse(json), code = await exportText('code');
    assert.equal(exported.desktopBackgroundEnabled, true); assert.equal(exported.visualizerMode, 'classic');
    assert.equal(exported.theme.dark.animationIntensity, 'chaotic'); assert.equal(exported.lyricsCustomFontFamily, 'Microsoft YaHei');
    assert.equal(exported.lyricsFontScale, scaleValue); assert.equal(exported.subtitleContentMode, 'romanization');
    assert.equal(exported.visualizerTunings.classic.breathingFloatMultiplier, tuningValue);
    assert.equal(Object.hasOwn(exported.theme.dark, 'backgroundColor'), false, 'appearance export must not overwrite per-song cover colors');
    await writeFile(`${output}/visual-settings-export.json`, json); await writeFile(`${output}/visual-settings-export.txt`, code);
    for (const [name, text] of [['JSON', json], ['original shortcode', code]]) {
      const changed = { ...exported, desktopBackgroundEnabled: false, lyricsFontScale: 0.9,
        theme: { light: { ...exported.theme.light, animationIntensity: 'calm' }, dark: { ...exported.theme.dark, animationIntensity: 'calm' } } };
      await importText(JSON.stringify(changed)); await waitVisual(page, { lyricsFontScale: 0.9, 'theme.animationIntensity': 'calm', 'background.transparent': true });
      await importText(text); await waitVisual(page, { lyricsFontScale: scaleValue, 'theme.animationIntensity': 'chaotic', 'background.transparent': false,
        'theme.fontFamily': 'Microsoft YaHei', subtitleContentMode: 'romanization', 'visualizerTunings.classic.breathingFloatMultiplier': tuningValue });
      samples.push({ context: `${name}-roundtrip`, ...await readVisual(page) });
    }
    checks.push('JSON and the original compressed shortcode roundtrip desktop background, mode, motion, fonts, subtitle settings and genuine tuning while excluding song colors and binary files');
    console.log('PASS visual settings: committed motion / typography / tuning / subtitles / five backgrounds / JSON and shortcode');

    stage = 'reload';
    await closeVisualSettings(page); await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet);
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false });
    await waitVisual(page, { lyricsFontScale: scaleValue, 'theme.animationIntensity': 'chaotic', 'theme.fontStyle': 'serif',
      'theme.fontFamily': 'Microsoft YaHei', 'background.transparent': false, subtitleContentMode: 'romanization', subtitleOverlayOpacity: subtitleOpacity,
      'visualizerTunings.classic.breathingFloatMultiplier': tuningValue });
    checks.push('a full page reload restores committed visual settings through their original storage keys');

    stage = 'null-and-still-codec';
    await openVisualSettings(page, 'common');
    const clearFonts = { ...exported, desktopBackgroundEnabled: false, lyricsCustomFontFamily: null, lyricsFontFallbackFamilies: [],
      subtitleFontInheritsLyrics: false, subtitleFontFamily: null, subtitleFontFallbackFamilies: [], visualizerBackgroundMode: null, urlBackgroundSelectedId: null };
    await importText(JSON.stringify(clearFonts));
    await waitVisual(page, { 'theme.fontFamily': undefined, 'theme.fontFamilyStack': [], 'subtitleTheme.fontFamily': undefined,
      'subtitleTheme.fontFamilyStack': [], 'background.transparent': true });
    const clearCode = await exportText('code');
    await importText(json); await waitVisual(page, { 'theme.fontFamily': 'Microsoft YaHei', 'background.transparent': false });
    await importText(clearCode); await waitVisual(page, { 'theme.fontFamily': undefined, 'theme.fontFamilyStack': [],
      'subtitleTheme.fontFamily': undefined, 'subtitleTheme.fontFamilyStack': [], 'background.transparent': true });
    await importText(JSON.stringify({ ...clearFonts, visualizerMode: 'still' })); await waitVisual(page, { mode: 'still' });
    await closeVisualSettings(page);
    const staticMenu = await openDesktopMenu(page, '歌词样式');
    assert.equal(await staticMenu.getByRole('option').count(), dynamicModes.length + 1); assert.equal(await staticMenu.locator('[data-value="still"]').count(), 0);
    await page.keyboard.press('Escape'); await staticMenu.waitFor({ state: 'detached' });
    await openVisualSettings(page, 'common');
    await importText(json); await waitVisual(page, { mode: 'classic', 'theme.fontFamily': 'Microsoft YaHei' }); await closeVisualSettings(page);
    checks.push('false background, null system-font families and empty fallback stacks clear old values in JSON and shortcode; importing still preserves the separate static mode and the 18 dynamic styles plus random topbar option');

    stage = 'compact-dialog';
    await page.setViewportSize({ width: 450, height: 300 });
    await emitVisual(page, 'windowState', { fullscreen: true, maximized: false, clickThrough: false });
    await openVisualSettings(page, 'common');
    const bounds = await visualDialog(page).boundingBox(), close = visualDialog(page).getByRole('button', { name: '返回', exact: true });
    assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 450 && bounds.y + bounds.height <= 300);
    assert(await close.evaluate(element => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }));
    await page.screenshot({ path: `${output}/visual-settings-450x300.png` });
    await page.keyboard.press('Escape'); await visualDialog(page).waitFor({ state: 'detached' });
    assert.equal(await page.locator('.native-fullscreen').count(), 1, 'Escape closes visual settings before exiting fullscreen');
    await emitVisual(page, 'windowState', { fullscreen: false, maximized: false, clickThrough: false }); await page.setViewportSize({ width: 1280, height: 800 });
    const intensityBefore = (await readVisual(page)).theme.animationIntensity; await page.locator('.style-intensity-button').click();
    await page.waitForFunction(previous => window.__foliaReadVisualizerProps?.()?.theme.animationIntensity !== previous, intensityBefore);
    samples.push({ context: 'shortcut', ...await readVisual(page) });
    checks.push('450x300 fullscreen settings remain inside the viewport with a usable close button; Escape dismisses the dialog first and the intensity shortcut reaches the same original theme');

    stage = 'real-assets'; checks.push(...await verifyDesktopVisualAssets(page, song, packet, output, samples));
    console.log('PASS visual settings: actual Tempera image dialog / IndexedDB persistence');
    stage = 'segmentation'; checks.push(...await verifyDesktopSegmentation(page, song, output, samples));
    await writeFile(`${output}/visual-settings-results.json`, JSON.stringify({ checks, samples }, null, 2));
    console.log('PASS original desktop visual settings / assets / segmentation checks'); return checks;
  } catch (error) {
    const focus = await page.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 500),
      rootClass: document.querySelector('.desktop-lyrics')?.className,
      segmentationOpener: document.querySelector('.settings-segmentation-entry')?.outerHTML }));
    await writeFile(`${output}/visual-settings-primary-failure.json`, JSON.stringify({ stage, error: String(error), checks, focus, snapshot: await readVisual(page), samples }, null, 2));
    try { await page.screenshot({ path: `${output}/visual-settings-primary-failure.png` }); }
    catch (captureError) { console.warn('[VisualSettings] Could not capture failure screenshot', captureError); }
    throw error;
  } finally {
    await page.evaluate(saved => {
      localStorage.clear(); for (const [key, value] of Object.entries(saved.storage)) localStorage.setItem(key, value);
      if (saved.testPrefs === null) sessionStorage.removeItem('folia.test.mockPreferences'); else sessionStorage.setItem('folia.test.mockPreferences', saved.testPrefs);
    }, saved);
    await page.setViewportSize(viewport); await reloadVisualSong(page, song, packet);
    await page.evaluate(prefs => window.__foliaSetMockPreferences(prefs), saved.prefs); await emitVisual(page, 'appearance', saved.appearance);
  }
}

// Exercise the one studio before continuing with its registered and desktop-only controls.
async function verifyStudio(page, output, checks) {
    const studio = page.locator('[data-desktop-visual-studio]');
    await studio.getByRole('dialog', { name: '歌词样式', exact: true }).waitFor();
    assert.deepEqual(await studio.getByRole('tab').allTextContents(), ['歌词动画', '背景', '字体', '字幕', '全局']);
    assert.equal(await studio.getByRole('radiogroup', { name: '歌词样式', exact: true }).getByRole('radio').count(), dynamicModes.length + 2);
    assert.equal(await studio.getByRole('button', { name: '实时', exact: true }).getAttribute('aria-pressed'), 'true');
    const shelf = studio.locator('[data-style-shelf]');
    assert.equal(await shelf.locator('img').count(), dynamicModes.length + 1);
    await shelf.locator('img').first().hover();
    assert.equal(await shelf.locator('canvas,[data-picture]').count(), 0, 'static posters never mount live renderers');
    await studio.getByRole('radio', { name: '绘光', exact: true }).click();
    const slider = studio.getByRole('slider').first();
    await slider.waitFor(); await slider.focus(); await slider.press('End');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lumiere_tuning') || '{}').lightIntensity > 1);
    await studio.getByRole('button', { name: '默认', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lumiere_tuning') || '{}').lightIntensity === 1);
    await page.screenshot({ path: output + '/upstream-studio-wide.png' });
    checks.push('the upstream studio owns the two-column preview, 21 style choices, five tabs, and saved style reset');
    await studio.getByRole('radio', { name: '流光', exact: true }).click();
    await waitVisual(page, { mode: 'classic' });
    await page.locator('[data-visualizer-style][inert]').first().waitFor({ state: 'detached', timeout: 60_000 });
    const clock = await page.evaluate(() => window.__foliaReadVisualizerProps().currentTime.get());
    await studio.getByRole('button', { name: '实时', exact: true }).click();
    await studio.getByRole('button', { name: '暂停预览', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__foliaReadVisualizerProps().currentTime.get()), clock);
    await studio.getByRole('button', { name: '继续预览', exact: true }).click();
    checks.push('live preview can be held and resumed without moving the desktop playback clock');
    await studio.getByRole('tab', { name: '背景', exact: true }).click();
    await studio.getByRole('switch', { name: '启用原版歌词背景', exact: true }).waitFor();
    const backgrounds = studio.getByRole('radiogroup', { name: '背景类型', exact: true });
    assert.equal(await backgrounds.getByRole('radio').count(), 5);
    assert.equal(await backgrounds.locator('img').count(), 5);
    await backgrounds.getByRole('radio', { name: '莫奈', exact: true }).hover();
    assert.equal(await backgrounds.locator('canvas,iframe,[data-picture]').count(), 0, 'background choices use shipped still pictures even on hover');
    await page.screenshot({ path: output + '/static-background-choices.png' });
    await studio.getByRole('tab', { name: '字体', exact: true }).click();
    assert(await studio.getByRole('slider').count() > 0);
    await studio.getByRole('tab', { name: '字幕', exact: true }).click();
    assert(await studio.getByRole('combobox').count() > 0);
    await studio.getByRole('tab', { name: '全局', exact: true }).click();
    await studio.getByRole('button', { name: '选择本曲音频并分析', exact: true }).waitFor();
    checks.push('background, font, subtitle, and desktop audio-analysis controls remain reachable in the studio');
    await page.setViewportSize({ width: 560, height: 760 });
    const stageBounds = await studio.locator('section').first().boundingBox(), choicesBounds = await shelf.boundingBox();
    assert(stageBounds && choicesBounds && stageBounds.x + stageBounds.width <= choicesBounds.x + 2, 'narrow windows keep the stage left of the style choices');
    const scale = await studio.getByRole('dialog', { name: '歌词样式', exact: true }).evaluate(node => node.getBoundingClientRect().width / node.offsetWidth);
    assert(Math.abs(scale - 0.94) < 0.005, 'the complete settings window is reduced by six percent');
    await page.screenshot({ path: output + '/upstream-studio-narrow.png' });
    assert(await studio.getByRole('button', { name: '返回', exact: true }).isVisible());
    await page.setViewportSize({ width: 1280, height: 800 });
    assert.equal(await studio.getByRole('button', { name: '桌面选项', exact: true }).count(), 0);
    assert.equal(await page.locator('[data-desktop-visual-settings]').count(), 0);
}
