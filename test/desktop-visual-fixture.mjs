import assert from 'node:assert/strict';
import { openDesktopMenu } from './desktop-select.mjs';

// test/desktop-visual-fixture.mjs — isolated UI helpers and read-only production renderer/storage observations.
export const visualDialog = page => page.locator('[data-desktop-visual-studio]').getByRole('dialog', { name: '歌词样式', exact: true });
export const backgroundDialog = visualDialog;
export const visualSurface = page => page.locator('[data-desktop-visual-studio]');
export const visualFrame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
export const emitVisual = (page, type, data) => page.evaluate(({ type, data }) => window.__foliaEmit(type, data), { type, data });

// Read a control's final colors only after its CSS transitions finish, including replacements caused by hover.
export async function waitForControlSkin(page, controls) {
  await visualFrame(page);
  const element = await controls.elementHandle();
  try {
    await page.waitForFunction(element => {
      if (!element.isConnected) throw new Error('Control detached while its skin was changing');
      return !element.getAnimations({ subtree: true }).some(animation =>
        animation instanceof CSSTransition && (animation.pending || animation.playState === 'running'));
    }, element, { polling: 100, timeout: 90_000 });
  } finally { await element.dispose(); }
}

export async function openVisualSettings(page, section = 'visualizer') {
  if (!await visualDialog(page).count()) {
    if (section === 'background') await page.locator('[data-background-settings-trigger]').click();
    else {
      await openDesktopMenu(page, '歌词样式');
      await page.locator('.desktop-top-menu [data-custom-select-footer]').click();
    }
    await visualDialog(page).waitFor();
    await page.locator('.desktop-top-menu').waitFor({ state: 'detached' });
  }
  const name = { common: '字体', visualizer: '歌词动画', subtitle: '字幕', background: '背景', global: '全局' }[section];
  // Switching tabs can rebuild the stage and preview while Playwright waits for the input to complete.
  await visualDialog(page).getByRole('tab', { name, exact: true }).click({ timeout: 90_000 });
  const panel = visualDialog(page).locator(`[data-visual-section="${section}"]`);
  await panel.waitFor(); return panel;
}

// The mode selector can update while the previous stage is still the only layer on screen.
export async function waitForVisualStage(page, mode) {
  await page.waitForFunction(mode => {
    if (mode === 'still') return Boolean(document.querySelector('.desktop-stage .visualizer-still'));
    const layers = document.querySelectorAll('.desktop-stage [data-visualizer-style]');
    return layers.length === 1 && !layers[0].inert && layers[0].dataset.visualizerStyle === mode;
  }, mode, { timeout: 60_000 });
  // A studio preview can retire its previous style after the main stage. Finish both before pointer input.
  await page.locator('[data-visualizer-style][inert]').first().waitFor({ state: 'detached', timeout: 60_000 });
}

// Hold just the second renderer while inspecting controls. The actual desktop stage and its settings stay live.
export async function pauseVisualPreview(page) {
  const studio = visualSurface(page);
  const resume = studio.getByRole('button', { name: '继续预览', exact: true });
  if (!await resume.count()) await studio.getByRole('button', { name: '暂停预览', exact: true }).click({ timeout: 90_000 });
  await resume.waitFor();
}

export async function closeVisualSettings(page) {
  if (await visualDialog(page).count()) {
    await visualDialog(page).getByRole('button', { name: '返回', exact: true }).click();
    await visualDialog(page).waitFor({ state: 'detached' });
  }
}

// The topbar background opener lands on the same studio's background tab.
export async function openBackgroundSettings(page) {
  return openVisualSettings(page, 'background');
}

export async function closeBackgroundSettings(page) {
  await closeVisualSettings(page);
}

// Read the original renderer's committed props rather than a second implementation or settings draft.
export const readVisual = page => page.evaluate(() => {
  const props = window.__foliaReadVisualizerProps?.();
  if (!props) return null;
  const font = theme => ({ fontStyle: theme?.fontStyle, fontFamily: theme?.fontFamily ?? null,
    fontWeight: theme?.fontWeight ?? null, fontFamilyStack: theme?.fontFamilyStack ?? [], animationIntensity: theme?.animationIntensity,
    backgroundColor: theme?.backgroundColor, accentColor: theme?.accentColor });
  return { mode: props.mode, isPreviewMode: props.isPreviewMode, theme: font(props.theme), subtitleTheme: font(props.subtitleTheme),
    clock: props.currentTime.get(), paused: props.paused, lines: structuredClone(props.lines),
    visualizerTunings: structuredClone(props.visualizerTunings), background: structuredClone(props.background),
    lyricsFontScale: props.lyricsFontScale, subtitleFontScale: props.subtitleFontScale,
    visualizerOpacity: props.visualizerOpacity, subtitleOverlayOpacity: props.subtitleOverlayOpacity,
    subtitleOverlayBackground: props.subtitleOverlayBackground, subtitleUpcomingLyricsBlur: props.subtitleUpcomingLyricsBlur,
    showHarmonySubtitle: props.showHarmonySubtitle, harmonySubtitleBackground: props.harmonySubtitleBackground,
    showSubtitleTranslation: props.showSubtitleTranslation, hideTranslationSubtitle: props.hideTranslationSubtitle,
    subtitleContentMode: props.subtitleContentMode, staticMode: props.staticMode };
});
export async function waitVisual(page, expected) {
  await page.waitForFunction(expected => {
    const props = window.__foliaReadVisualizerProps?.();
    return props && Object.entries(expected).every(([path, value]) => {
      const actual = path.split('.').reduce((part, key) => part?.[key], props);
      return JSON.stringify(actual) === JSON.stringify(value);
    });
  }, expected, { timeout: 15000 });
  return readVisual(page);
}

// An appearance message swaps the window surface while background canvases are being retired.
// Observe both commits on a timer: software compositing can stall the next animation frame.
export async function setStudioTransparency(page, transparent) {
  await emitVisual(page, 'appearance', { acrylic: !transparent, transparent, solid: false, highContrast: false });
  await page.waitForFunction(transparent => {
    const root = document.querySelector('.desktop-lyrics');
    const props = window.__foliaReadVisualizerProps?.();
    return root && root.classList.contains('transparent-background') === transparent
      && root.classList.contains('native-acrylic') === !transparent
      && Boolean(root.querySelector('.transparent-veil')) === transparent
      && props?.isPreviewMode === false && props.background?.transparent === transparent;
  }, transparent, { polling: 100, timeout: 60_000 });
}

// Both the preview and the main stage render the switch. Let their outgoing layers retire
// before the next pointer action, including switches outside the registry sweep.
export async function waitForStudioStyle(page, mode) {
  await waitVisual(page, { mode });
  const panel = visualDialog(page).locator(`[data-visual-section="visualizer"] [data-visualizer-settings="${mode}"]`);
  await panel.waitFor();
  await panel.evaluate(async element => {
    await Promise.allSettled(element.getAnimations()
      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map(animation => animation.finished));
  });
  await waitForVisualStage(page, mode);
  return panel;
}

// Use genuine pointer input and keep the pointer held while the settings draft changes.
export async function dragVisualRange(page, range, fraction, whileHeld) {
  // A style switch shows a temporary status row. When it disappears, the shelf resizes and the slider
  // can move by more than its height between hover and mouse down. Let ResizeObserver finish first.
  await page.locator('[data-studio-toolbar] .desktop-visual-service-feedback').waitFor({ state: 'detached' });
  await visualFrame(page);
  // A just-enabled row may still be clipped by its unfolding group, even when the input has a full-size box.
  // The tab and its nested style panel also slide in independently, moving the thumb under the pointer.
  const thumb = await range.evaluate(async input => {
    for (let parent = input.parentElement; parent; parent = parent.parentElement) {
      if (!parent.matches('.st-unfold, .st-page-in')) continue;
      await Promise.allSettled(parent.getAnimations()
        .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map(animation => animation.finished));
    }
    input.scrollIntoView({ behavior: 'instant', block: 'center' });
    const rect = input.getBoundingClientRect();
    const start = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
    return { x: 8 + (rect.width - 16) * start, y: rect.height / 2 };
  });
  // Let Playwright hit-test the actual thumb. Read the final drag coordinates together after scrolling settles.
  await range.hover({ position: thumb });
  await visualFrame(page);
  const drag = await range.evaluate((input, { thumb, fraction }) => {
    const rect = input.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + thumb.x, rect.top + thumb.y);
    return { x: rect.left + 8 + (rect.width - 16) * fraction, y: rect.top + rect.height / 2,
      width: rect.width, ownsPointer: hit === input && input.matches(':hover') };
  }, { thumb, fraction });
  assert(drag.width > 20);
  assert(drag.ownsPointer, 'the visible slider owns the pointer');
  await page.mouse.down();
  try {
    assert(await range.evaluate(input => input.matches(':active')), 'mouse down reached the slider');
    await page.mouse.move(drag.x, drag.y, { steps: 8 });
    await visualFrame(page);
    const value = Number(await range.inputValue());
    if (whileHeld) await whileHeld(value);
    return value;
  } finally {
    await page.mouse.up();
    await visualFrame(page);
  }
}

export async function readVisualCache(page, prefix) {
  return page.evaluate(async prefix => {
    const databases = await indexedDB.databases();
    if (!databases.some(database => database.name === 'KineticPlayerDB')) return [];
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('KineticPlayerDB'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const table = prefix.startsWith('lyric_') ? 'metadata_cache' : 'api_cache';
      const rows = await new Promise((resolve, reject) => {
        const request = db.transaction(table, 'readonly').objectStore(table).getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return rows.filter(row => row.key.startsWith(prefix)).map(row => ({ key: row.key, data: row.data.blob instanceof Blob
        ? { id: row.data.id, name: row.data.name, mimeType: row.data.mimeType, blobSize: row.data.blob.size,
          isBlob: true, thumbnailSize: row.data.thumbnail?.size ?? 0 } : row.data }));
    } finally { db.close(); }
  }, prefix);
}

export async function reloadVisualSong(page, song, packet) {
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__foliaReadyAt !== null);
  await emitVisual(page, 'session', song); await emitVisual(page, 'lyrics', packet);
  await page.locator('.waiting-screen').waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.__foliaReadVisualizerProps?.()?.lines.length > 0);
}
