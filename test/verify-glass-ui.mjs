import assert from 'node:assert/strict';
import { assertDynamicModes, desktopSelect, openDesktopMenu, readDesktopOptions, selectDesktopOption, setDesktopCoverTheme } from './desktop-select.mjs';
import { verifyClosePreference } from './verify-close-preference.mjs';
import { waitForControlSkin } from './desktop-visual-fixture.mjs';
import { verifyStyleCapsule } from './verify-style-capsule.mjs';

// test/verify-glass-ui.mjs — quiet desktop controls, glass floating panels, focus, themes and small-window behavior.
export async function verifyGlassUi(page, song, output) {
  const checks = [];
  const emit = (type, data) => page.evaluate(({ type, data }) => window.__foliaEmit(type, data), { type, data });
  const openSettings = () => page.getByRole('button', { name: '打开歌词设置', exact: true }).click();
  const closeSettings = () => page.locator('.desktop-topbar [data-settings-trigger]').click();
  const mode = desktopSelect(page, '歌词样式'), player = desktopSelect(page, '选择播放器');
  const style = (locator, property) => locator.evaluate((el, property) => getComputedStyle(el)[property], property);
  const themeColor = property => page.locator('.desktop-lyrics').evaluate((root, property) => {
    const reference = document.createElement('span'); reference.style.cssText = `display:none;color:var(${property})`;
    root.append(reference); const color = getComputedStyle(reference).color; reference.remove(); return color;
  }, property);
  // Persistent controls leave the lyric canvas visible even when floating panels use an opaque fallback.
  const quietChrome = async context => {
    for (const selector of ['.desktop-topbar', '.desktop-statusbar']) {
      const surface = await page.locator(selector).evaluate(element => {
        const css = getComputedStyle(element);
        return { image: css.backgroundImage, background: css.backgroundColor, shadow: css.boxShadow,
          blur: css.backdropFilter, borders: [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth] };
      });
      assert.equal(surface.background, 'rgba(0, 0, 0, 0)', `${context}: ${selector} stays transparent`);
      assert.equal(surface.image, 'none'); assert.equal(surface.shadow, 'none'); assert.equal(surface.blur, 'none');
      assert(surface.borders.every(width => width === '0px'), `${context}: ${selector} has no enclosing rim`);
    }
  };
  const fullscreenCommands = () => page.evaluate(() => window.__foliaCommands.filter(m => ['fullscreen', 'exitFullscreen'].includes(m.type)).length);
  const settle = name => page.waitForFunction(name => {
    const el = name === '歌词样式' ? document.querySelector('.desktop-top-menu')
      : [...document.querySelectorAll('[role="listbox"]')].find(el => el.getAttribute('aria-label') === name);
    return el && getComputedStyle(el).opacity === '1';
  }, name);
  const menuFor = async name => {
    const list = await openDesktopMenu(page, name); await settle(name);
    return name === '歌词样式' ? page.locator('.desktop-top-menu') : list;
  };
  const dismiss = async menu => { await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' }); };
  // Match both menu edges to the whole style capsule, allowing only viewport-edge clamping.
  const topbarAlignment = async (menu, context) => {
    const diagnostics = () => page.evaluate(() => {
      const picker = document.querySelector('.topbar-mode-picker'), menu = document.querySelector('.desktop-top-menu');
      const anchor = picker?.getBoundingClientRect(), bounds = menu?.getBoundingClientRect();
      const width = anchor && Math.min(Math.max(anchor.width, 160), innerWidth - 16);
      return { anchor: anchor?.toJSON(), bounds: bounds?.toJSON(),
        expected: anchor && { left: Math.max(8, Math.min(anchor.left, innerWidth - width - 8)), width },
        transform: menu && getComputedStyle(menu).transform, viewport: { width: innerWidth, height: innerHeight } };
    });
    try {
      await page.waitForFunction(() => {
        const picker = document.querySelector('.topbar-mode-picker'), menu = document.querySelector('.desktop-top-menu');
        if (!picker || !menu) return false;
        const anchor = picker.getBoundingClientRect(), bounds = menu.getBoundingClientRect();
        const width = Math.min(Math.max(anchor.width, 160), innerWidth - 16), left = Math.max(8, Math.min(anchor.left, innerWidth - width - 8));
        return getComputedStyle(menu).opacity === '1' && Math.abs(bounds.left - left) <= 0.75 && Math.abs(bounds.width - width) <= 0.75;
      }, undefined, { timeout: 5000 });
    } catch {
      assert.fail(`${context}: style menu must align with the complete capsule: ${JSON.stringify(await diagnostics())}`);
    }
    const actual = await menu.boundingBox(), { anchor, expected } = await diagnostics();
    assert(actual && anchor && Math.abs(actual.x - expected.left) <= 0.75 && Math.abs(actual.width - expected.width) <= 0.75
      && Math.abs(actual.x + actual.width - expected.left - expected.width) <= 0.75,
    `${context}: style menu must respect the capsule anchor and minimum width: ${JSON.stringify(await diagnostics())}`);
  };
  // Check the actual rendered label, including the longest names, rather than only its accessible name.
  const readableModeLabel = async (expected, context, control = mode) => {
    const label = await control.evaluate(el => {
      const label = el.querySelector('.custom-select-option-label') ?? el.querySelector(':scope > span.truncate'), box = label?.getBoundingClientRect();
      return { text: label?.textContent?.trim(), width: label?.clientWidth, scrollWidth: label?.scrollWidth,
        bounds: box?.toJSON(), font: label && getComputedStyle(label).font };
    });
    assert.equal(label.text, expected, `${context}: the selected style name must remain complete`);
    const readable = label.bounds?.width > 0 && label.bounds?.height > 0 && label.scrollWidth <= label.width + 1;
    if (!readable) {
      const { width, height } = page.viewportSize(), value = await control.getAttribute('data-value');
      await page.screenshot({ path: `${output}/glass-label-failed-${width}x${height}-${value}.png` });
    }
    assert(readable,
      `${context}: the visible style name must not be clipped or replaced by ellipsis: ${JSON.stringify(label)}`);
  };
  // Wait for placement animation before checking the actual clipped viewport, rather than its initial scale.
  const containment = async (menu, width, height) => {
    const name = await menu.getAttribute('aria-label');
    const diagnostics = () => page.evaluate(name => {
      const el = name === '歌词样式' ? document.querySelector('.desktop-top-menu')
        : [...document.querySelectorAll('[role="listbox"]')].find(el => el.getAttribute('aria-label') === name);
      if (!el) return { menuAbsent: true, rootClass: document.querySelector('.desktop-lyrics')?.className,
        focus: { tag: document.activeElement?.tagName, role: document.activeElement?.getAttribute('role'), name: document.activeElement?.getAttribute('aria-label') } };
      const box = el.getBoundingClientRect(), css = getComputedStyle(el);
      const trigger = [...document.querySelectorAll('[role="combobox"]')].find(trigger => trigger.getAttribute('aria-label') === el.getAttribute('aria-label'))?.getBoundingClientRect();
      return { bounds: { x: box.x, y: box.y, width: box.width, height: box.height }, trigger: trigger && { x: trigger.x, y: trigger.y, width: trigger.width, height: trigger.height },
        transform: css.transform, height: css.height, maxHeight: css.maxHeight, overflow: css.overflowY, font: css.font, viewport: { width: innerWidth, height: innerHeight } };
    }, name);
    const initial = await diagnostics();
    if (initial.menuAbsent || initial.bounds.x < 7.5 || initial.bounds.y < 7.5 || initial.bounds.x + initial.bounds.width > width - 7.5 || initial.bounds.y + initial.bounds.height > height - 7.5)
      console.log('WAIT menu placement after viewport change:', JSON.stringify(initial));
    // An existing menu is already opaque when resize schedules its next animation-frame measurement.
    try {
      await page.waitForFunction(({ name, width, height }) => {
        const menu = name === '歌词样式' ? document.querySelector('.desktop-top-menu')
          : [...document.querySelectorAll('[role="listbox"]')].find(el => el.getAttribute('aria-label') === name);
        const box = menu?.getBoundingClientRect();
        return box && box.x >= 7.5 && box.y >= 7.5 && box.x + box.width <= width - 7.5 && box.y + box.height <= height - 7.5;
      }, { name, width, height }, { timeout: 5000 });
    } catch {
      const failure = await diagnostics();
      await page.screenshot({ path: `${output}/glass-menu-failed-${name === '歌词样式' ? 'style' : 'player'}-${width}x${height}.png` });
      assert.fail(`menu placement did not settle inside ${width}x${height}: ${JSON.stringify(failure)}`);
    }
    const bounds = await menu.boundingBox();
    assert(bounds && bounds.x >= 7.5 && bounds.y >= 7.5 && bounds.x + bounds.width <= width - 7.5
      && bounds.y + bounds.height <= height - 7.5, `menu must stay inside ${width}x${height} with a usable edge gutter: ${JSON.stringify(await diagnostics())}`);
    assert(await menu.evaluate(el => { const scroll = el.querySelector('.custom-select-options-scroll[role="listbox"]') || el;
      return scroll.scrollHeight > scroll.clientHeight; }), 'long selector menus must scroll instead of overflowing');
    assert(await menu.evaluate(el => { const scroll = el.querySelector('.custom-select-options-scroll[role="listbox"]') || el;
      return ['auto', 'scroll'].includes(getComputedStyle(scroll).overflowY); }));
  };
  await emit('windowState', { maximized: false, fullscreen: false, clickThrough: false }); await emit('restore', {});
  await page.locator('.immersive').waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const previousCoverTheme = await setDesktopCoverTheme(page);
  checks.push(...await verifyClosePreference(page, song, output));
  await openSettings();
  const automatic = page.getByRole('checkbox', { name: '闲置时自动进入沉浸模式', exact: true });
  const delay = page.getByRole('spinbutton', { name: '无操作等待时间', exact: true });
  const originalAutomatic = await automatic.isChecked(), originalDelay = await delay.inputValue();
  const originalSource = await player.getAttribute('data-value');
  const transparent = page.getByRole('checkbox', { name: '播放页面透明背景', exact: true });
  const originalTransparent = await transparent.isChecked();
  await automatic.uncheck(); await transparent.uncheck();
  await page.getByRole('checkbox', { name: '主题跟随歌曲封面', exact: true }).check();
  await closeSettings();
  await emit('appearance', { acrylic: false, solid: false, highContrast: false });
  const sources = [
    ...song.sources, { id: 'glass-salt', label: '椒盐音乐' },
    ...Array.from({ length: 7 }, (_, i) => ({ id: `glass-player-${i}`, label: `测试播放器 ${i + 1}` })),
    { id: 'glass-long', label: '播放器名称与歌曲来源较长时仍需保持菜单在窗口内'.repeat(8) },
  ];
  const setCover = async color => {
    const cover = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${color}"/></svg>`)}`;
    const previous = await page.locator('.desktop-lyrics').evaluate(el => el.style.getPropertyValue('--cover-background'));
    await emit('session', { ...song, sources, cover });
    await page.waitForFunction(previous => {
      const root = document.querySelector('.desktop-lyrics');
      return root?.classList.contains('cover-theme') && root.style.getPropertyValue('--cover-background') !== previous;
    }, previous);
  };
  await selectDesktopOption(page, '歌词样式', { label: '流光' });
  const choices = await readDesktopOptions(page, '歌词样式');
  assertDynamicModes(choices);
  assert.equal(choices.filter(choice => choice.value === '__random__').length, 1); assert(!choices.some(choice => choice.value === 'still'));
  assert.equal(await page.locator('.topbar-mode-picker select, .control-panel select').count(), 0);
  await setCover('#dc5432');
  let menu = await menuFor('歌词样式');
  await topbarAlignment(menu, '1280x800 window');
  assert(await menu.evaluate(el => el.classList.contains('desktop-glass-menu') && el.classList.contains('desktop-top-menu')));
  assert(await menu.evaluate(el => Boolean(el.closest('main.desktop-lyrics'))), 'nested menus must inherit the active cover theme');
  assert.equal(await mode.getAttribute('aria-haspopup'), 'listbox');
  assert.equal(await mode.getAttribute('aria-controls'), await menu.getByRole('listbox', { name: '歌词样式', exact: true }).getAttribute('id'));
  const selected = menu.locator('[role="option"][aria-selected="true"]');
  assert.equal(await selected.count(), 1); assert.equal(await selected.getAttribute('data-value'), 'classic');
  assert.notEqual(await style(selected, 'backgroundColor'), await style(menu.locator('[role="option"][aria-selected="false"]').first(), 'backgroundColor'));
  assert(await selected.locator('.lucide-check').isVisible(), 'chosen items retain a visible check indicator');
  assert.equal(await style(menu, 'color'), await themeColor('--glass-text'), 'floating menu text uses the current theme foreground');
  assert.notEqual(await style(menu, 'color'), await style(page.locator('.track-caption strong'), 'color'), 'song metadata is quieter than floating menu text');
  const red = await style(menu, 'backgroundColor');
  await page.screenshot({ path: `${output}/glass-menu-red.png` });
  await dismiss(menu);
  await setCover('#246edc'); menu = await menuFor('歌词样式');
  await topbarAlignment(menu, '1280x800 next-cover window');
  assert.notEqual(await style(menu, 'backgroundColor'), red, 'portaled menus must change color with the next cover');
  await page.screenshot({ path: `${output}/glass-menu-blue.png` }); await dismiss(menu);
  checks.push('desktop selectors expose all registered dynamic styles plus random selection through accessible themed listboxes', 'nested menus inherit each cover theme and preserve selected-item indication');
  checks.push(...await verifyStyleCapsule(page, output));

  await openSettings();
  const panel = page.locator('.control-panel');
  const controls = [page.getByRole('button', { name: '最小化窗口', exact: true }), page.getByRole('button', { name: '沉浸显示', exact: true }),
    page.locator('.desktop-topbar [data-settings-trigger]')];
  // Opening settings moves the pointer off the toolbar. Avoid sampling the previous hover fill as it fades.
  await Promise.all(controls.map(control => waitForControlSkin(page, control)));
  await quietChrome('normal appearance');
  for (const control of [...controls, player]) {
    assert.equal(await style(control, 'backgroundImage'), 'none', 'ordinary controls use a flat fill');
    assert.equal(await style(control, 'boxShadow'), 'none', 'ordinary controls have no inset reflection or elevation');
    assert.equal(await control.evaluate(el => getComputedStyle(el, '::before').display), 'none', 'ordinary controls have no pointer reflection');
    assert(parseFloat(await style(control, 'borderTopLeftRadius')) <= 10, 'ordinary controls use a small corner radius');
  }
  for (const control of controls.slice(0, 2)) assert.equal(await style(control, 'backgroundColor'), 'rgba(0, 0, 0, 0)', 'toolbar controls gain a local fill only when needed');
  assert.notEqual(await style(controls[2], 'backgroundColor'), 'rgba(0, 0, 0, 0)', 'settings controls retain a quiet local fill');
  assert.equal(await panel.locator('.panel-heading').count(), 0, 'ordinary settings have no redundant title row');
  const nestedGroups = await panel.locator('details,.lyric-source,.online-status').evaluateAll(elements => elements.map(element => {
    const css = getComputedStyle(element);
    return { image: css.backgroundImage, background: css.backgroundColor, shadow: css.boxShadow, radius: css.borderTopLeftRadius, border: css.borderTopWidth };
  }));
  assert(nestedGroups.length > 0, 'settings still expose their functional groups');
  assert(nestedGroups.every(group => group.image === 'none' && group.background === 'rgba(0, 0, 0, 0)'
    && group.shadow === 'none' && group.radius === '0px' && group.border === '0px'), 'settings groups use spacing instead of nested glass cards');
  const transport = page.getByRole('button', { name: '下一首', exact: true });
  assert.equal(await style(transport, 'color'), await themeColor('--glass-text'), 'playback icons share the current theme foreground');
  assert.equal(await style(transport, 'backgroundImage'), 'none');
  assert.equal(await style(transport, 'backgroundColor'), 'rgba(0, 0, 0, 0)', 'playback icons remain transparent at rest');
  assert.equal(await style(transport, 'boxShadow'), 'none');
  assert.equal(await transport.evaluate(el => getComputedStyle(el, '::before').display), 'none');
  await transport.hover();
  await page.waitForFunction(() => {
    const button = document.querySelector('.transport-buttons button:last-child');
    return button && getComputedStyle(button).backgroundColor !== 'rgba(0, 0, 0, 0)';
  });
  assert.equal(await style(transport, 'backgroundImage'), 'none'); assert.equal(await style(transport, 'boxShadow'), 'none');
  assert.equal(await transport.evaluate(el => getComputedStyle(el, '::before').display), 'none', 'playback hover uses a local fill without a reflection');
  await page.mouse.move(450, 400);
  menu = await menuFor('选择播放器');
  assert.equal(await style(menu, 'backgroundColor'), await style(panel, 'backgroundColor'));
  const blurs = await Promise.all([menu, panel].map(surface => style(surface, 'backdropFilter')));
  assert(blurs.every(blur => blur !== 'none' && blur === blurs[0]), 'settings and floating menus retain the same glass backdrop');
  // The current transparency material uses the theme background as a uniform fill on both surfaces.
  assert.equal(await style(menu, 'backgroundImage'), 'none'); assert.equal(await style(panel, 'backgroundImage'), 'none');
  assert.notEqual(await style(panel, 'boxShadow'), 'none');
  await quietChrome('floating menu open');
  await dismiss(menu);
  await selectDesktopOption(page, '选择播放器', { label: '椒盐音乐' });
  assert.equal(await player.getAttribute('data-value'), 'glass-salt');
  assert.equal(await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'source').at(-1).value), 'glass-salt');
  await player.scrollIntoViewIfNeeded();
  menu = await menuFor('选择播放器');
  assert.equal(await menu.locator('[aria-selected="true"]').getAttribute('data-value'), 'glass-salt');
  const beforeTrigger = await player.boundingBox(), beforeMenu = await menu.boundingBox();
  const scroll = await panel.locator(':scope > .desktop-settings-scroll').evaluate(el => {
    const before = el.scrollTop; el.scrollTop += before > 20 ? -12 : 12;
    return { before, after: el.scrollTop, max: el.scrollHeight - el.clientHeight };
  });
  assert(Math.abs(scroll.after - scroll.before) > 1, `the settings panel must actually scroll: ${JSON.stringify(scroll)}`);
  // A small scroll may cross the available-space threshold and legitimately flip the menu to the other side.
  try {
    await page.waitForFunction(({ beforeTrigger }) => {
      const trigger = document.querySelector('[role="combobox"][aria-label="选择播放器"]')?.getBoundingClientRect();
      const element = document.querySelector('[role="listbox"][aria-label="选择播放器"]'), bounds = element?.getBoundingClientRect();
      if (!trigger || !bounds || Math.abs(trigger.y - beforeTrigger.y) <= 1) return false;
      return element.dataset.menuPlacement === 'top' ? Math.abs(bounds.bottom - trigger.top + 4) < 2
        : element.dataset.menuPlacement === 'viewport' ? Math.abs(bounds.top - 8) < 2
          : Math.abs(bounds.top - trigger.bottom - 4) < 2;
    }, { beforeTrigger }, { timeout: 5000 });
  } catch {
    const after = await page.evaluate(() => {
      const trigger = document.querySelector('[role="combobox"][aria-label="选择播放器"]');
      const menu = document.querySelector('[role="listbox"][aria-label="选择播放器"]');
      return { trigger: trigger?.getBoundingClientRect().toJSON(), menu: menu?.getBoundingClientRect().toJSON(),
        placement: menu?.dataset.menuPlacement, viewport: { width: innerWidth, height: innerHeight } };
    });
    assert.fail(`the scrolled menu must remain anchored after any placement flip: ${JSON.stringify({ beforeTrigger, beforeMenu, scroll, after })}`);
  }
  await panel.locator(':scope > .desktop-settings-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await menu.waitFor({ state: 'detached' });
  await player.scrollIntoViewIfNeeded(); await selectDesktopOption(page, '选择播放器', { value: originalSource });
  await closeSettings();
  checks.push('persistent toolbar and playback surfaces stay transparent while floating settings and menus retain glass',
    'ordinary controls use flat local fills without reflection and settings groups avoid nested cards',
    'player selection sends native preferences and selected state follows the reply', 'settings scroll repositions the menu and closes it when its trigger is clipped');

  await mode.focus(); await page.keyboard.press('ArrowDown');
  menu = page.getByRole('listbox', { name: '歌词样式', exact: true }); await menu.waitFor();
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-value')), choices.at(-1).value);
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-value')), choices[0].value);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-value')), choices[0].value);
  for (let i = 0; i < choices.findIndex(choice => choice.value === 'classic'); i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter'); await menu.waitFor({ state: 'detached' });
  assert.equal(await mode.getAttribute('data-value'), 'classic'); assert(await mode.evaluate(el => el === document.activeElement));
  menu = await menuFor('歌词样式'); await page.keyboard.press('Tab');
  assert(await menu.locator('[data-custom-select-footer]').evaluate(el => el === document.activeElement), 'Tab reaches the real more-settings action');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-value')), 'classic');
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await menu.waitFor({ state: 'detached' });
  assert(await mode.evaluate(el => el !== document.activeElement), 'a second Tab continues normal focus navigation outside the dropdown');
  menu = await menuFor('歌词样式'); await page.mouse.click(450, 400); await menu.waitFor({ state: 'detached' });
  assert.equal(await mode.getAttribute('aria-expanded'), 'false');
  checks.push('arrow keys, Home, End and Enter navigate and select with focus restoration', 'Tab reaches more settings, Shift+Tab returns to the selected option, and Tab departure/outside click dismiss the menu');

  const currentCover = await page.getByRole('img', { name: '专辑封面', exact: true }).getAttribute('src');
  const virtualSources = [...song.sources, ...Array.from({ length: 32 }, (_, index) => ({ id: `glass-virtual-${index}`, label: `长列表播放器 ${index + 1}` }))];
  if (originalSource && !virtualSources.some(source => source.id === originalSource)) virtualSources.unshift({ id: originalSource, label: '原播放器' });
  const virtualSize = virtualSources.length + 1, lastSource = virtualSources.at(-1).id;
  const activeChoice = value => page.waitForFunction(value => document.activeElement?.getAttribute('role') === 'option'
    && document.activeElement.getAttribute('data-value') === value, value);
  await emit('session', { ...song, sources: virtualSources, cover: currentCover });
  await openSettings(); await player.scrollIntoViewIfNeeded(); menu = await menuFor('选择播放器');
  assert(await menu.getByRole('option').count() < virtualSize, 'large menus preserve virtualized rendering');
  await page.keyboard.press('End'); await activeChoice(lastSource);
  let focusedOption = menu.locator('[role="option"]:focus');
  assert.equal(await focusedOption.getAttribute('aria-posinset'), String(virtualSize));
  assert.equal(await focusedOption.getAttribute('aria-setsize'), String(virtualSize));
  await page.keyboard.press('ArrowUp'); await activeChoice(virtualSources.at(-2).id);
  await page.keyboard.press('ArrowDown'); await activeChoice(lastSource);
  await page.keyboard.press('Enter'); await menu.waitFor({ state: 'detached' });
  assert.equal(await player.getAttribute('data-value'), lastSource);
  assert.equal(await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'source').at(-1).value), lastSource);
  menu = await menuFor('选择播放器'); await page.keyboard.press('Home'); await activeChoice('');
  focusedOption = menu.locator('[role="option"]:focus');
  assert.equal(await focusedOption.getAttribute('aria-posinset'), '1'); assert.equal(await focusedOption.getAttribute('aria-setsize'), String(virtualSize));
  await page.keyboard.press('ArrowDown'); await activeChoice(virtualSources[0].id);
  await page.keyboard.press('Tab'); await menu.waitFor({ state: 'detached' });
  assert(await player.evaluate(el => el !== document.activeElement));
  await emit('session', { ...song, sources, cover: currentCover });
  await selectDesktopOption(page, '选择播放器', { value: originalSource }); await closeSettings();
  checks.push('30-plus player lists retain virtualized rendering with full aria position and size', 'virtualized End, Home and arrow navigation reach the complete source list', 'virtualized selection sends native preferences and Tab continues focus navigation');

  const beforeEscape = await fullscreenCommands();
  await emit('windowState', { maximized: false, fullscreen: true, clickThrough: false });
  menu = await menuFor('歌词样式'); await topbarAlignment(menu, 'native fullscreen'); await dismiss(menu);
  assert.equal(await fullscreenCommands(), beforeEscape, 'Escape first closes a menu without leaving native fullscreen');
  assert.equal(await page.locator('.native-fullscreen').count(), 1); assert(await mode.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape'); await page.locator('.native-fullscreen').waitFor({ state: 'detached' });
  assert.equal(await fullscreenCommands(), beforeEscape + 1);
  assert.equal(await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'exitFullscreen').at(-1).type), 'exitFullscreen');
  checks.push('Escape dismisses a focused menu before a second Escape exits native fullscreen');

  await emit('appearance', { acrylic: false, solid: true, highContrast: false }); menu = await menuFor('歌词样式');
  assert.equal(await style(menu, 'backdropFilter'), 'none');
  assert.equal(await style(menu, 'backgroundColor'), await themeColor('--desktop-glass-base'), 'solid fallback makes the floating menu opaque');
  assert.equal(await style(menu, 'backgroundImage'), 'none'); await quietChrome('solid appearance');
  await dismiss(menu);
  await openSettings();
  assert.equal(await style(panel, 'backgroundColor'), await themeColor('--desktop-glass-base'), 'solid fallback makes settings opaque');
  assert.equal(await style(panel, 'backdropFilter'), 'none'); assert.equal(await style(panel, 'backgroundImage'), 'none');
  await quietChrome('solid settings open'); await closeSettings();
  await emit('appearance', { acrylic: false, solid: true, highContrast: true }); menu = await menuFor('歌词样式');
  assert.equal(await style(menu, 'backdropFilter'), 'none'); assert.equal(await style(menu, 'boxShadow'), 'none');
  assert.equal(await style(menu.locator('[aria-selected="true"]'), 'borderTopStyle'), 'double');
  assert.equal(await style(menu.locator('[aria-selected="false"]').first(), 'borderTopStyle'), 'solid');
  assert.notEqual(await style(menu, 'backgroundColor'), await style(menu, 'color')); await dismiss(menu);
  await emit('appearance', { acrylic: false, solid: false, highContrast: false });
  await page.emulateMedia({ forcedColors: 'active' }); menu = await menuFor('歌词样式');
  assert.equal(await style(menu, 'backdropFilter'), 'none'); assert.equal(await style(menu.locator('[aria-selected="true"]'), 'borderTopStyle'), 'double');
  assert.equal(await style(menu.locator('[aria-selected="false"]').first(), 'borderTopStyle'), 'solid');
  await dismiss(menu); await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' });
  menu = await menuFor('歌词样式');
  assert.equal(await style(menu, 'transform'), 'none'); assert.equal(await style(menu, 'transitionDuration'), '0s');
  assert.equal(await style(menu.getByRole('option').first(), 'transitionDuration'), '0s');
  await dismiss(menu); await page.emulateMedia({ reducedMotion: 'no-preference' });
  checks.push('solid fallback makes floating menus and settings opaque while persistent controls stay transparent', 'high contrast keeps menu text and selection distinguishable', 'forced colors preserves selected-state feedback', 'reduced motion disables menu movement and control transitions');

  await openSettings(); await transparent.check(); await closeSettings();
  await page.locator('.transparent-background').waitFor(); menu = await menuFor('歌词样式');
  assert.equal(await page.locator('.acrylic-backdrop').count(), 0);
  assert(await menu.getByRole('option', { name: '流光', exact: true }).isVisible());
  await page.screenshot({ path: `${output}/glass-menu-transparent.png` }); await dismiss(menu);
  await openSettings(); await transparent.uncheck(); await automatic.check(); await delay.fill('2'); await delay.press('Enter'); await automatic.uncheck(); await closeSettings();
  await page.getByRole('button', { name: '沉浸显示', exact: true }).click();
  await page.mouse.move(450, 400); await page.mouse.move(450, 18); await page.locator('.top-controls-revealed').waitFor();
  menu = await menuFor('歌词样式');
  await topbarAlignment(menu, '1280x800 windowed immersion');
  const deepChoice = menu.getByRole('option', { name: '流光', exact: true }); await deepChoice.hover();
  const deepBounds = await deepChoice.boundingBox(); assert(deepBounds && deepBounds.y + deepBounds.height / 2 > 128);
  assert.equal(await page.locator('.immersive.top-controls-revealed').count(), 1, 'moving into the second-level menu must keep the immersive topbar usable');
  await deepChoice.click(); await menu.waitFor({ state: 'detached' }); assert.equal(await mode.getAttribute('data-value'), 'classic');
  menu = await menuFor('歌词样式'); await dismiss(menu);
  assert.equal(await page.locator('.immersive').count(), 1, 'menu Escape preserves manual immersion');
  menu = await menuFor('歌词样式'); await page.locator('.immersive.cursor-idle').waitFor(); await menu.waitFor({ state: 'detached' });
  await page.locator('.top-controls-revealed').waitFor({ state: 'detached' });
  assert(await page.locator('.desktop-lyrics').evaluate(el => !el.querySelector('.desktop-glass-menu') && !el.querySelector('.desktop-topbar')?.contains(document.activeElement)));
  await page.mouse.move(451, 18); await page.locator('.top-controls-revealed').waitFor(); menu = await menuFor('歌词样式');
  await emit('windowState', { maximized: false, fullscreen: false, clickThrough: true }); await menu.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.top-controls-revealed').count(), 0);
  await emit('windowState', { maximized: false, fullscreen: false, clickThrough: false }); await emit('restore', {});
  await page.locator('.immersive').waitFor({ state: 'detached' });
  checks.push('transparent playback retains readable and usable glass menus', 'windowed immersive top hover keeps deeply nested menu choices usable', 'menu Escape preserves immersion and idle releases menu focus and chrome', 'click-through closes nested menus before restoring interaction');

  for (const { width, height } of [{ width: 600, height: 450 }, { width: 450, height: 300 }]) {
    await page.setViewportSize({ width, height });
    for (const choice of choices) {
      await selectDesktopOption(page, '歌词样式', { value: choice.value });
      await readableModeLabel(choice.label, `${width}x${height} ${choice.label}`);
      menu = await menuFor('歌词样式');
      await readableModeLabel(choice.label, `${width}x${height} selected menu option ${choice.label}`, menu.locator('[aria-selected="true"]'));
      await dismiss(menu);
    }
    await selectDesktopOption(page, '歌词样式', { value: 'classic' });
    menu = await menuFor('歌词样式');
    await containment(menu, width, height); await topbarAlignment(menu, `${width}x${height} window`);
    await page.keyboard.press('End');
    const lastBounds = await menu.getByRole('option').last().boundingBox(), menuBounds = await menu.boundingBox();
    assert(lastBounds && menuBounds && lastBounds.y >= menuBounds.y && lastBounds.y + lastBounds.height <= menuBounds.y + menuBounds.height);
    await page.screenshot({ path: `${output}/glass-style-menu-${width}x${height}.png` }); await dismiss(menu);
    if (height === 300) {
      await page.getByRole('button', { name: '沉浸显示', exact: true }).click();
      await page.mouse.move(width / 2, height / 2); await page.mouse.move(width / 2, 18);
      await page.locator('.top-controls-revealed').waitFor(); menu = await menuFor('歌词样式');
      await topbarAlignment(menu, `${width}x${height} windowed immersion`);
      const choice = menu.getByRole('option', { name: '流光', exact: true }); await choice.hover();
      const choiceBounds = await choice.boundingBox();
      assert(choiceBounds && choiceBounds.y + choiceBounds.height / 2 >= 200, 'a small-window menu must exercise the same screen area as bottom hover');
      assert.equal(await page.locator('.immersive.top-controls-revealed').count(), 1);
      assert.equal(await page.locator('.controls-revealed').count(), 0, 'a top menu extending into the bottom zone must not reveal playback controls');
      await page.screenshot({ path: `${output}/glass-immersive-menu-${width}x${height}.png` });
      await choice.click(); await menu.waitFor({ state: 'detached' });
      await page.keyboard.press('Escape'); await page.locator('.immersive').waitFor({ state: 'detached' });
      checks.push('small-window top menus entering the bottom hover area keep playback controls hidden');
    }
    await openSettings();
    if (height === 300) {
      const panelBounds = await panel.boundingBox(), settingsTrigger = page.locator('.desktop-topbar [data-settings-trigger]');
      const triggerBounds = await settingsTrigger.boundingBox();
      assert(panelBounds && panelBounds.height >= 120, 'minimum-window settings must remain tall enough to use');
      assert(triggerBounds && triggerBounds.y >= 0 && triggerBounds.y + triggerBounds.height <= height,
        'settings trigger must remain visible outside the short panel');
      assert(await settingsTrigger.evaluate(el => {
        const box = el.getBoundingClientRect(), target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return target === el || el.contains(target);
      }), 'the settings trigger must remain reachable at the native minimum size');
      checks.push('minimum-window settings remain at least 120px tall with an immediately usable topbar toggle');
    }
    await player.scrollIntoViewIfNeeded(); menu = await menuFor('选择播放器'); await containment(menu, width, height);
    await page.keyboard.press('End'); await page.keyboard.press('Enter'); await menu.waitFor({ state: 'detached' });
    assert.equal(await player.getAttribute('data-value'), 'glass-long');
    assert.equal(await page.evaluate(() => window.__foliaCommands.filter(command => command.type === 'source').at(-1).value), 'glass-long');
    menu = await menuFor('选择播放器'); await containment(menu, width, height);
    const overflow = await page.evaluate(() => ({ width: innerWidth, html: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
    assert(overflow.html <= overflow.width && overflow.body <= overflow.width, 'long player names must not widen the document');
    await page.screenshot({ path: `${output}/glass-player-menu-${width}x${height}.png` }); await dismiss(menu);
    await selectDesktopOption(page, '选择播放器', { value: originalSource }); await closeSettings();
    checks.push(`${width}x${height} style menus align with the complete capsule and scroll inside the viewport`,
      `${width}x${height} all dynamic style names and random selection remain complete in the trigger and selected menu option`, `${width}x${height} player menus support long labels and native selection without overflow`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  menu = await menuFor('歌词样式');
  await topbarAlignment(menu, '1280x800 before resize');
  // Keep the pointer inside both viewports: an actual window exit intentionally blurs and closes its menu.
  await page.mouse.move(225, 18);
  await page.setViewportSize({ width: 450, height: 300 }); await settle('歌词样式'); await containment(menu, 450, 300);
  await topbarAlignment(menu, '450x300 open-menu resize'); await dismiss(menu);
  await page.setViewportSize({ width: 1280, height: 800 });
  checks.push('an already open menu stays aligned with the complete capsule after viewport resize',
    'style menus align both edges to their complete capsule in windows, native fullscreen and immersion');
  await openSettings(); await automatic.check(); await delay.fill(originalDelay); await delay.press('Enter'); await automatic.setChecked(originalAutomatic);
  await transparent.setChecked(originalTransparent); await closeSettings();
  await emit('session', song);
  await setDesktopCoverTheme(page, previousCoverTheme);
  console.log('PASS quiet desktop controls / glass floating menus / keyboard / viewport checks');
  return checks;
}
