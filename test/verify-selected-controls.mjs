import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setDesktopCoverTheme } from './desktop-select.mjs';
import { visualDialog, backgroundDialog, visualFrame, emitVisual, openVisualSettings, closeVisualSettings,
  openBackgroundSettings, readVisual, waitVisual, reloadVisualSong, waitForStudioStyle } from './desktop-visual-fixture.mjs';

// test/verify-selected-controls.mjs — genuine preset state, flat selection skin and persistence without added checkmarks.
export async function verifySelectedControls(page, song, output) {
  const checks = [], samples = [], viewport = page.viewportSize();
  const saved = await page.evaluate(() => ({ storage: Object.fromEntries(Object.entries(localStorage)), prefs: window.__foliaMockPreferences(),
    testPrefs: sessionStorage.getItem('folia.test.mockPreferences'), appearance: {
      acrylic: document.querySelector('.desktop-lyrics').classList.contains('native-acrylic'),
      transparent: document.querySelector('.desktop-lyrics').classList.contains('transparent-background'),
      solid: document.querySelector('.desktop-lyrics').classList.contains('solid-surfaces'),
      highContrast: document.querySelector('.desktop-lyrics').classList.contains('high-contrast') } }));
  const packet = { key: song.key, title: song.title, artist: song.artist, cover: '', source: '选中控件验证', format: 'lrc',
    content: '[00:01.000]保留原版歌词画面\n[00:33.000]选中状态清晰可见\n[00:42.000]下一行歌词' };
  const group = (scope, label) => scope.getByRole('group', { name: label, exact: true });
  const windowState = (fullscreen = false) => emitVisual(page, 'windowState', { fullscreen, maximized: false, clickThrough: false });
  const storageValue = (key, field) => page.evaluate(({ key, field }) => JSON.parse(localStorage.getItem(key) || '{}')[field], { key, field });
  const setMode = async mode => {
    await openVisualSettings(page, 'visualizer');
    await visualDialog(page).locator(`[data-style-shelf] [role="radio"][data-value="${mode}"]`).click();
    return waitForStudioStyle(page, mode);
  };
  // Contrast is observed on the original control, including hovered states; renderer values are read independently below.
  const skin = async (controls, context, systemContrast = false) => {
    await settleSkin(controls);
    const rows = await controls.locator('button[aria-pressed]').evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element);
      return { label: element.textContent.trim(), selected: element.getAttribute('aria-pressed'), disabled: element.disabled,
        background: `${style.backgroundImage}|${style.backgroundColor}`, border: style.borderTopColor, borderWidth: parseFloat(style.borderTopWidth),
        borderStyle: style.borderTopStyle, weight: Number(style.fontWeight), shadow: style.boxShadow, color: style.color,
        checks: element.querySelectorAll('.lucide-check,.lucide-check-check').length, bounds: element.getBoundingClientRect().toJSON() };
    }));
    assert(rows.length >= 2); assert.equal(rows.filter(row => row.selected === 'true').length, 1, `${context}: exactly one preset is selected`);
    const selected = rows.find(row => row.selected === 'true'), other = rows.find(row => row.selected === 'false' && !row.disabled); assert(selected && other);
    for (const row of rows) {
      assert.equal(row.checks, 0, `${context}: the selected state must not add a checkmark icon`);
      assert(!/[✓✔☑]/.test(row.label), `${context}: original option text remains unchanged`);
    }
    if (systemContrast) {
      const selectedOutline = await controls.locator('button[aria-pressed="true"]').evaluate(button => {
        const css = getComputedStyle(button);
        return { style: css.outlineStyle, width: parseFloat(css.outlineWidth) };
      });
      assert.equal(selectedOutline.style, 'double'); assert(selectedOutline.width >= 3);
    } else {
      // The settings kit draws one sliding selection behind otherwise transparent buttons.
      const mark = controls.locator('[data-segmented-mark]');
      const element = await controls.elementHandle();
      try {
        await page.waitForFunction(element => {
          const target = element.querySelector('button[aria-pressed=true]')?.getBoundingClientRect();
          const rect = element.querySelector('[data-segmented-mark]')?.getBoundingClientRect();
          return rect && target && Math.abs(rect.left + rect.width / 2 - target.left - target.width / 2) < 1
            && Math.abs(rect.top + rect.height / 2 - target.top - target.height / 2) < 1;
        }, element);
      } finally { await element.dispose(); }
      const marker = await mark.evaluate(element => ({ fill: getComputedStyle(element).backgroundColor,
        track: getComputedStyle(element.parentElement).backgroundColor, bounds: element.getBoundingClientRect().toJSON() }));
      assert.notEqual(marker.fill, marker.track, `${context}: selected marker stands out from the track`);
      assert.notEqual(marker.fill, 'rgba(0, 0, 0, 0)');
      assert(marker.bounds.width > selected.bounds.width * 0.7 && marker.bounds.height > selected.bounds.height * 0.7);
      selected.background = marker.fill;
      selected.mark = marker.bounds;
    }
    samples.push({ context, rows }); return selected;
  };
  // Compare settled skins rather than snapshots taken partway through the original CSS transitions.
  const settleSkin = async controls => {
    await visualFrame(page);
    const element = await controls.elementHandle();
    try {
      await page.waitForFunction(async element => {
        const transitions = () => element.getAnimations({ subtree: true }).filter(animation =>
          animation instanceof CSSTransition && (animation.pending || animation.playState === 'running'));
        // A new selection or hover can cancel a transition and start its replacement.
        for (let active = transitions(); active.length; active = transitions()) {
          await Promise.allSettled(active.map(animation => animation.finished));
        }
        if (!element.isConnected) throw new Error('Control detached while its skin was changing');
        return true;
      }, element, { timeout: 30000 });
    } finally { await element.dispose(); }
  };
  // Keep the selected treatment stable while moving the actual pointer between the selected and unselected options.
  const hoverSkin = async (controls, context) => {
    await controls.scrollIntoViewIfNeeded(); await page.mouse.move(40, 120);
    const idle = await skin(controls, `${context}-idle`), selected = controls.locator('button[aria-pressed="true"]');
    await selected.hover(); const hovered = await skin(controls, `${context}-selected-hover`);
    assert.equal(hovered.background, idle.background, `${context}: selected hover must not revert to the ordinary hover fill`);
    assert.equal(hovered.border, idle.border); assert.equal(hovered.weight, idle.weight); assert.equal(hovered.shadow, idle.shadow);
    await controls.locator('button[aria-pressed="false"]:not(:disabled)').first().hover();
    const otherHover = await skin(controls, `${context}-other-hover`); assert.equal(otherHover.background, idle.background);
    await selected.hover(); await controls.screenshot({ path: `${output}/selected-controls-${context}.png` });
  };
  // The upstream keyword controls are switches: verify their checked state and moving thumb instead of a removed pair of presets.
  const switchSkin = async (control, context, systemContrast = false) => {
    const sample = await control.evaluate(element => {
      const style = getComputedStyle(element), bounds = element.getBoundingClientRect(), thumb = element.firstElementChild.getBoundingClientRect();
      const thumbStyle = getComputedStyle(element.firstElementChild);
      return { checked: element.getAttribute('aria-checked'), background: `${style.backgroundImage}|${style.backgroundColor}`,
        trackColor: style.backgroundColor, thumbColor: thumbStyle.backgroundColor,
        thumbPosition: [thumbStyle.left, thumbStyle.translate, thumbStyle.transform],
        border: style.borderTopColor, borderWidth: parseFloat(style.borderTopWidth), borderStyle: style.borderTopStyle,
        thumbOffset: thumb.x - bounds.x, thumbWidth: thumb.width, bounds: bounds.toJSON(),
        checks: element.querySelectorAll('.lucide-check,.lucide-check-check').length };
    });
    assert(['true', 'false'].includes(sample.checked), `${context}: the switch exposes its checked state`);
    assert.equal(sample.checks, 0, `${context}: the switch does not add a checkmark`);
    assert(sample.thumbWidth > 0 && sample.thumbOffset >= 0 && sample.thumbOffset + sample.thumbWidth <= sample.bounds.width,
      `${context}: the visible thumb stays inside the switch`);
    if (systemContrast) {
      assert.notEqual(sample.thumbColor, sample.trackColor, `${context}: the thumb remains visible in system colours`);
      if (sample.checked === 'true') {
        assert.equal(sample.borderStyle, 'double'); assert(sample.borderWidth >= 3);
      } else {
        assert.equal(sample.borderStyle, 'solid'); assert.equal(sample.borderWidth, 1);
      }
    }
    samples.push({ context, switch: sample }); return sample;
  };
  const hoverSwitch = async (control, context, systemContrast = false) => {
    await control.scrollIntoViewIfNeeded(); await page.mouse.move(40, 120); await settleSkin(control);
    const idle = await switchSkin(control, `${context}-idle`, systemContrast);
    await control.hover(); await settleSkin(control); const hovered = await switchSkin(control, `${context}-hover`, systemContrast);
    assert.equal(hovered.checked, idle.checked);
    assert.deepEqual(hovered.thumbPosition, idle.thumbPosition, `${context}: hover preserves the thumb's local CSS position`);
    // Subtracting two screen coordinates on a scaled studio panel introduces fractional rounding.
    assert(Math.abs(hovered.thumbOffset - idle.thumbOffset) < 0.01, `${context}: hover moved the switch thumb`);
    if (idle.checked === 'true') {
      assert.equal(hovered.background, idle.background, `${context}: the checked switch keeps its selected fill on hover`);
      assert.equal(hovered.border, idle.border);
    }
    await control.screenshot({ path: `${output}/selected-controls-${context}.png` }); return idle;
  };
  const setKeyword = async (control, value, mode, field) => {
    if ((await control.getAttribute('aria-checked')) === String(value)) {
      await control.click(); await waitVisual(page, { [`visualizerTunings.${mode}.${field}`]: !value });
    }
    await control.click();
    await waitVisual(page, { [`visualizerTunings.${mode}.${field}`]: value });
    assert.equal(await control.getAttribute('aria-checked'), String(value));
    assert.equal(await storageValue(`${mode}_tuning`, field), value);
  };
  let stage = 'fixture';
  try {
    await page.evaluate(() => {
      localStorage.setItem('folia.desktop.mode.v1', 'lumiere');
      sessionStorage.setItem('folia.test.mockPreferences', JSON.stringify({ autoImmersive: false, audioReactive: false, coverTheme: true, transparentBackground: false }));
    });
    await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet); await windowState();
    await emitVisual(page, 'appearance', { acrylic: true, transparent: false, solid: false, highContrast: false });
    await page.setViewportSize({ width: 1280, height: 800 });
    await setDesktopCoverTheme(page);
    stage = 'lumiere-keyword-and-quality';
    let card = await setMode('lumiere'), keyword = card.getByRole('switch', { name: '关键字着色', exact: true });
    // Hold the second WebGL scene while testing control skins. The desktop renderer still
    // receives every quality preset, and the studio resumes on the final saved selection.
    const pausePreview = visualDialog(page).getByRole('button', { name: '暂停预览', exact: true });
    const resumePreview = visualDialog(page).getByRole('button', { name: '继续预览', exact: true });
    await pausePreview.click();
    await resumePreview.waitFor();
    const lumiereSwitch = [];
    for (const value of [false, true]) {
      await setKeyword(keyword, value, 'lumiere', 'keywordColors');
      lumiereSwitch.push(await hoverSwitch(keyword, `lumiere-keyword-${value}`));
    }
    assert.notEqual(lumiereSwitch[0].background, lumiereSwitch[1].background);
    assert(lumiereSwitch[1].thumbOffset > lumiereSwitch[0].thumbOffset, 'Lumiere checked thumb moves to the on side');
    const quality = group(card, '画质');
    for (const [label, value] of [['省电', 'low'], ['全分辨率', 'full'], ['均衡', 'balanced']]) {
      const preset = quality.getByRole('button', { name: label, exact: true });
      await preset.scrollIntoViewIfNeeded();
      await preset.click({ timeout: 60_000 });
      await waitVisual(page, { 'visualizerTunings.lumiere.renderQuality': value });
      assert.equal(await preset.getAttribute('aria-pressed'), 'true');
      assert.equal(await storageValue('lumiere_tuning', 'renderQuality'), value); await skin(quality, `lumiere-quality-${value}`);
    }
    await waitVisual(page, { 'visualizerTunings.lumiere.renderQuality': 'balanced', 'visualizerTunings.lumiere.keywordColors': true });
    checks.push('the original Lumiere keyword switch exposes its checked value and distinct fill/thumb position; quality presets expose exactly one pressed option, matching genuine renderer props/storage without added checkmarks');

    stage = 'monet-keyword'; card = await setMode('monet'); keyword = card.getByRole('switch', { name: '关键字着色', exact: true });
    const monetSwitch = [];
    for (const value of [true, false]) {
      await setKeyword(keyword, value, 'monet', 'keywordColoringEnabled');
      monetSwitch.push(await hoverSwitch(keyword, `monet-keyword-${value}`));
    }
    assert.notEqual(monetSwitch[0].background, monetSwitch[1].background);
    assert(monetSwitch[0].thumbOffset > monetSwitch[1].thumbOffset, 'Monet checked thumb moves to the on side');
    checks.push('the genuine Monet keyword-colouring switch displays the persisted renderer setting with distinct checked/unchecked fill and thumb positions, including hover');

    stage = 'background-preset';
    const background = await openBackgroundSettings(page); assert.equal(await visualDialog(page).count(), 1);
    assert.equal(await backgroundDialog(page).getByRole('tab', { name: '背景', selected: true, exact: true }).count(), 1);
    await background.getByRole('radiogroup', { name: '背景类型', exact: true }).locator('[data-value="monet"]').click(); await waitVisual(page, { 'background.mode': 'monet' });
    const wash = group(background.locator('[data-background-settings="monet"]'), '水洗色彩');
    for (const [label, value] of [['自定义', 'custom'], ['主题色', 'theme']]) {
      await wash.getByRole('button', { name: label, exact: true }).click(); await waitVisual(page, { 'background.monet.tuning.backgroundWashColorMode': value });
      assert.equal(await wash.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await storageValue('monet_background_tuning', 'backgroundWashColorMode'), value); await hoverSkin(wash, `background-wash-${value}`);
    }
    checks.push('the permanent background entry opens the studio background tab and the original Monet theme/custom wash preset applies and clearly marks the same persisted background setting');

    stage = 'cover-themes'; card = await setMode('lumiere'); keyword = card.getByRole('switch', { name: '关键字着色', exact: true });
    const cover = fill => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${fill}"/></svg>`)}`;
    for (const [context, image] of [['monochrome', cover('#888888')], ['green-cover', cover('#23c766')]]) {
      await emitVisual(page, 'session', { ...song, cover: image, playing: false, position: 36 });
      // Artwork decode and the React theme commit are independent of the WebGL frame clock.
      await page.waitForFunction(({ image, green }) => {
        const root = document.querySelector('.desktop-lyrics'), img = document.querySelector('.track-caption img');
        const background = root?.style.getPropertyValue('--cover-background');
        return img?.getAttribute('src') === image && img.complete && img.naturalWidth > 0
          && root.classList.contains('cover-theme') && background
          && window.__foliaReadVisualizerProps?.()?.theme?.backgroundColor === background
          && (background !== '#121212') === green;
      }, { image, green: context === 'green-cover' }, { polling: 100, timeout: 60_000 });
      await visualFrame(page); await hoverSwitch(keyword, context);
      samples.push({ context: `${context}-renderer-theme`, ...await readVisual(page) });
      assert.equal((await readVisual(page)).visualizerTunings.lumiere.keywordColors, true);
    }
    await resumePreview.click();
    await pausePreview.waitFor();
    await waitVisual(page, { 'visualizerTunings.lumiere.renderQuality': 'balanced', 'visualizerTunings.lumiere.keywordColors': true });
    checks.push('actual monochrome and green cover extraction changes the theme while the original checked keyword switch retains its selected fill and thumb position without changing its value');

    stage = 'small-window-keyboard'; card = await setMode('monet'); keyword = card.getByRole('switch', { name: '关键字着色', exact: true });
    const mediaBefore = await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'mediaControl').length);
    await page.setViewportSize({ width: 450, height: 300 });
    for (const fullscreen of [false, true]) {
      await windowState(fullscreen); await keyword.focus(); await page.keyboard.press('Space');
      await waitVisual(page, { 'visualizerTunings.monet.keywordColoringEnabled': true });
      assert.equal(await keyword.getAttribute('aria-checked'), 'true');
      await page.keyboard.press('Tab'); assert(!(await keyword.evaluate(element => element === document.activeElement)));
      await page.keyboard.press('Shift+Tab'); assert(await keyword.evaluate(element => element === document.activeElement));
      await page.keyboard.press('Enter'); await waitVisual(page, { 'visualizerTunings.monet.keywordColoringEnabled': false });
      assert.equal(await keyword.getAttribute('aria-checked'), 'false');
      assert.equal(await storageValue('monet_tuning', 'keywordColoringEnabled'), false);
      await hoverSwitch(keyword, fullscreen ? '450x300-fullscreen' : '450x300-window');
      const bounds = await visualDialog(page).boundingBox(); assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 450 && bounds.y + bounds.height <= 300);
    }
    assert.equal(await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'mediaControl').length), mediaBefore);
    checks.push('450x300 window/fullscreen keeps the original switch usable; Space and Enter toggle its checked/persisted value, Tab returns focus correctly, and no key triggers external-player transport');

    stage = 'solid-and-system-contrast'; await page.setViewportSize({ width: 1280, height: 800 }); await windowState();
    await emitVisual(page, 'appearance', { acrylic: false, transparent: false, solid: true, highContrast: false }); await page.locator('.solid-surfaces').waitFor();
    await setKeyword(keyword, true, 'monet', 'keywordColoringEnabled'); await hoverSwitch(keyword, 'solid-surface');
    await emitVisual(page, 'appearance', { acrylic: false, transparent: false, solid: true, highContrast: true }); await page.locator('.high-contrast').waitFor();
    await hoverSwitch(keyword, 'high-contrast', true);
    const presets = card.locator('[role="group"]:has(> [data-segmented-mark])').first();
    await skin(presets, 'high-contrast-segmented', true);
    await setKeyword(keyword, false, 'monet', 'keywordColoringEnabled'); await hoverSwitch(keyword, 'high-contrast-off', true);
    await setKeyword(keyword, true, 'monet', 'keywordColoringEnabled');
    await emitVisual(page, 'appearance', { acrylic: false, transparent: false, solid: false, highContrast: false });
    await page.locator('.high-contrast').waitFor({ state: 'detached' }); await page.emulateMedia({ forcedColors: 'active' });
    await hoverSwitch(keyword, 'forced-colors', true);
    await skin(presets, 'forced-colors-segmented', true);
    await setKeyword(keyword, false, 'monet', 'keywordColoringEnabled'); await hoverSwitch(keyword, 'forced-colors-off', true);
    await page.emulateMedia({ forcedColors: 'none' });
    checks.push('solid fallback keeps the flat selected treatment without reflection; high contrast and forced colours preserve a distinct double selected border without relying on translucent fills or checkmarks');

    stage = 'reload'; await closeVisualSettings(page); await reloadVisualSong(page, { ...song, playing: false, position: 36 }, packet);
    await waitVisual(page, { mode: 'monet', 'visualizerTunings.monet.keywordColoringEnabled': false, 'visualizerTunings.lumiere.keywordColors': true,
      'visualizerTunings.lumiere.renderQuality': 'balanced', 'background.monet.tuning.backgroundWashColorMode': 'theme' });
    card = await setMode('monet'); keyword = card.getByRole('switch', { name: '关键字着色', exact: true }); assert.equal(await keyword.getAttribute('aria-checked'), 'false');
    await hoverSwitch(keyword, 'reload-monet');
    assert.deepEqual(await visualDialog(page).getByRole('tab').allTextContents(), ['歌词动画', '背景', '字体', '字幕', '全局']);
    await setMode('lumiere'); await waitVisual(page, { 'visualizerTunings.lumiere.keywordColors': true });
    await openBackgroundSettings(page); assert.equal(await backgroundDialog(page).getByRole('tablist').count(), 1);
    checks.push('a real browser reload restores original keyword, quality and background values and their checked/pressed appearance, retaining five studio tabs with the background entry');
    await writeFile(`${output}/selected-controls-results.json`, JSON.stringify({ checks, samples }, null, 2));
    console.log(`PASS selected original controls: ${checks.length} checks`); return checks;
  } catch (error) {
    await writeFile(`${output}/selected-controls-primary-failure.json`, JSON.stringify({ stage, error: String(error), checks, samples, snapshot: await readVisual(page) }, null, 2));
    await page.screenshot({ path: `${output}/selected-controls-primary-failure.png` }); throw error;
  } finally {
    await page.emulateMedia({ forcedColors: 'none' }); await closeVisualSettings(page); await windowState(); await emitVisual(page, 'restore', {});
    await page.evaluate(saved => {
      localStorage.clear(); for (const [key, value] of Object.entries(saved.storage)) localStorage.setItem(key, value);
      if (saved.testPrefs === null) sessionStorage.removeItem('folia.test.mockPreferences'); else sessionStorage.setItem('folia.test.mockPreferences', saved.testPrefs);
    }, saved);
    await page.setViewportSize(viewport); await reloadVisualSong(page, song, packet);
    await page.evaluate(prefs => window.__foliaSetMockPreferences(prefs), saved.prefs); await emitVisual(page, 'appearance', saved.appearance);
  }
}
