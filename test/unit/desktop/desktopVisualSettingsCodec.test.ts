import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compressConfig, decompressConfig } from '@/utils/appearanceCodec';
import { exportDesktopVisualConfig, importDesktopVisualConfig } from '@/desktopLyrics/desktopVisualSettingsCodec';
import { applyTypographyPatch } from '@/desktopLyrics/desktopVisualFields';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { useSceneSettingsStore } from '@/components/scenes/settings/useSceneSettingsStore';
import { useDesktopPanelSettingsStore, DEFAULT_SETTINGS_TRANSPARENCY, DESKTOP_SETTINGS_TRANSPARENCY_KEY } from '@/stores/useDesktopPanelSettingsStore';

// test/unit/desktop/desktopVisualSettingsCodec.test.ts — verify portable desktop visual settings at the original store boundary.
vi.mock('@/services/customLyricsFont', async original => ({ ...await original<typeof import('@/services/customLyricsFont')>(), clearUploadedLyricsFont: vi.fn(async () => undefined) }));
const originalVisualizer = useVisualizerSettingsStore.getState(), originalTypography = useTypographySettingsStore.getState(), originalTheme = useThemeSettingsStore.getState();
let storage: Storage;

function makeStorage(): Storage {
  const values = new Map<string, string>();
  return { get length() { return values.size; }, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); },
    clear: () => values.clear(), key: index => Array.from(values.keys())[index] ?? null };
}
function makeOptions() {
  return { animationIntensity: 'calm' as const, backgroundEnabled: false, translated: true,
    setAnimationIntensity: vi.fn(), setBackgroundEnabled: vi.fn(), setTranslated: vi.fn((visible: boolean) => {
      const store = useTypographySettingsStore.getState();
      store.handleSetSubtitleContentMode(visible ? store.subtitleContentMode === 'none' ? 'translation' : store.subtitleContentMode : 'none');
      if (visible) store.handleToggleHidePlayerTranslationSubtitle(false);
    }) };
}
const encode = (format: 'json' | 'code', config: object) => format === 'code' ? compressConfig(config) : JSON.stringify(config);

beforeEach(() => {
  useSceneSettingsStore.setState({ sceneId: null, sceneOptions: {} });
  storage = makeStorage(); vi.stubGlobal('localStorage', storage); vi.stubGlobal('window', { localStorage: storage });
  useVisualizerSettingsStore.setState(originalVisualizer); useTypographySettingsStore.setState(originalTypography); useThemeSettingsStore.setState(originalTheme);
  useDesktopPanelSettingsStore.setState({ settingsTransparency: DEFAULT_SETTINGS_TRANSPARENCY });
});
afterEach(() => {
  usePlayerChromeSettingsStore.setState({ progressBarChorusMarker: true });
  useSceneSettingsStore.setState({ sceneId: null, sceneOptions: {} });
  useVisualizerSettingsStore.setState(originalVisualizer); useTypographySettingsStore.setState(originalTypography); useThemeSettingsStore.setState(originalTheme);
  vi.unstubAllGlobals();
});

describe('desktop appearance codec', () => {
  it.each(['json', 'code'] as const)('round-trips Miro, Nebbia handwriting and independent decorations through %s', format => {
    const miro = { snowNight: true, swapTranslation: true, transparent: false, keywordColors: false, themeColorMix: 0.37 };
    const settings = useVisualizerSettingsStore.getState();
    settings.handleSetMiroTuning(miro);
    settings.handleSetNebbiaTuning({ directWrite: true });
    useThemeSettingsStore.getState().handleToggleAiThemeLyricsIcons(false);
    const saved = exportDesktopVisualConfig(format, makeOptions(), 'miro');
    useVisualizerSettingsStore.setState(originalVisualizer);
    useThemeSettingsStore.setState(originalTheme);
    expect(importDesktopVisualConfig(saved, makeOptions())).toEqual({ ok: true, mode: 'miro' });
    expect(useVisualizerSettingsStore.getState().miroTuning).toEqual(miro);
    expect(useVisualizerSettingsStore.getState().nebbiaTuning.directWrite).toBe(true);
    expect(useThemeSettingsStore.getState()).toMatchObject({ aiThemeWordColorsEnabled: true, aiThemeLyricsIconsEnabled: false });
    importDesktopVisualConfig(encode(format, { aiThemeDecorationsEnabled: false, aiThemeLyricsIconsEnabled: true }), makeOptions());
    expect(useThemeSettingsStore.getState()).toMatchObject({ aiThemeWordColorsEnabled: false, aiThemeLyricsIconsEnabled: true });
  });

  it.each(['json', 'code'] as const)('restores ASCII, snow, tune and marker controls through %s', format => {
    const v = useVisualizerSettingsStore.getState();
    const tune = { character: 'folia', scene: 'snow', keywordColors: false } as const;
    const snow = { behind: 'snowNight', glass: 'snow', snowGroundMelt: 2, snowGroundLight: 0.8 } as const;
    const ascii = { effect: 'ascii', asciiScale: 3, asciiMotion: 0.25, asciiInverted: true, asciiOriginalColors: false } as const;
    const ride = { on: true, strength: 1, parts: { snow: 0, bump: 1.5 } };
    v.handleSetTuneTuning(tune);
    v.handleSetNebbiaTuning(snow);
    v.handleSetNomandBackgroundTuning(ascii);
    v.handleSetSmartBeat({ mode: 'cached', effects: { 'nebbia.snowRide': ride } });
    usePlayerChromeSettingsStore.getState().handleToggleProgressBarChorusMarker(false);
    const saved = exportDesktopVisualConfig(format, makeOptions(), 'tune');
    useVisualizerSettingsStore.setState(originalVisualizer);
    usePlayerChromeSettingsStore.setState({ progressBarChorusMarker: true });
    expect(importDesktopVisualConfig(saved, makeOptions())).toEqual({ ok: true, mode: 'tune' });
    const restored = useVisualizerSettingsStore.getState();
    expect(restored.tuneTuning).toEqual(tune);
    expect(restored.nebbiaTuning).toMatchObject(snow);
    expect(restored.nomandBackgroundTuning).toMatchObject(ascii);
    expect(restored.smartBeat.effects['nebbia.snowRide']).toEqual(ride);
    expect(usePlayerChromeSettingsStore.getState().progressBarChorusMarker).toBe(false);
    expect(storage.getItem('progress_bar_chorus_marker')).toBe('false');
    for (const config of [{ lyricsFontStyle: 'sans' }, { progressBarChorusMarker: 'true' }]) {
      importDesktopVisualConfig(encode(format, config), makeOptions());
      expect(usePlayerChromeSettingsStore.getState().progressBarChorusMarker).toBe(false);
    }
  });

  it.each(['json', 'code'] as const)('restores built-in scene, seat and quality without accepting extensions through %s', format => {
    useSceneSettingsStore.getState().setSceneId('cinema');
    useSceneSettingsStore.getState().setSceneOptions('cinema', { quality: 'high', viewpoint: 'R7-12', values: { houseLights: true, curtainsOnPause: false } });
    const saved = exportDesktopVisualConfig(format, makeOptions(), 'classic');
    useSceneSettingsStore.setState({ sceneId: null, sceneOptions: {} });
    expect(importDesktopVisualConfig(saved, makeOptions())).toEqual({ ok: true, mode: 'classic' });
    expect(useSceneSettingsStore.getState()).toMatchObject({ sceneId: 'cinema', sceneOptions: {
      cinema: { quality: 'high', viewpoint: 'R7-12', values: { houseLights: true, curtainsOnPause: false } },
    } });
    importDesktopVisualConfig(encode(format, { desktopScene: { id: 'mod:remote:scene', options: { 'mod:remote:scene': { quality: 'high' } } } }), makeOptions());
    expect(useSceneSettingsStore.getState().sceneId).toBe('cinema');
    expect(useSceneSettingsStore.getState().sceneOptions).not.toHaveProperty('mod:remote:scene');
    importDesktopVisualConfig(encode(format, { desktopScene: { id: null } }), makeOptions());
    expect(useSceneSettingsStore.getState().sceneId).toBeNull();
  });

  it.each(['json', 'code'] as const)('restores mirror layouts, ring translations and subtitle-only rows through %s', format => {
    const v = useVisualizerSettingsStore.getState();
    v.handleSetMonetTuning({ mirrorLayout: true, portraitSource: 'none', customDescription: 'Local description', descriptionVisibility: 'always' });
    v.handleSetPendoloTuning({ mirrorLayout: true, hubView: true, hubViewBack: 1.6, parallaxDepth: 1.4 });
    v.handleSetCladdaghTuning({ positionX: 12, showTranslation: true, translationScale: 1.5 });
    useTypographySettingsStore.getState().handleSetSubtitleOverlayLayout('translation+romanization|only');
    const saved = exportDesktopVisualConfig(format, makeOptions(), 'pendolo');
    useVisualizerSettingsStore.setState(originalVisualizer);
    useTypographySettingsStore.setState(originalTypography);
    expect(importDesktopVisualConfig(saved, makeOptions())).toEqual({ ok: true, mode: 'pendolo' });
    expect(useVisualizerSettingsStore.getState().monetTuning).toMatchObject({ mirrorLayout: true, portraitSource: 'none', customDescription: 'Local description', descriptionVisibility: 'always' });
    expect(useVisualizerSettingsStore.getState().pendoloTuning).toMatchObject({ mirrorLayout: true, hubView: true, hubViewBack: 1.6, parallaxDepth: 1.4 });
    expect(useVisualizerSettingsStore.getState().claddaghTuning).toMatchObject({ positionX: 12, showTranslation: true, translationScale: 1.5 });
    expect(useTypographySettingsStore.getState().subtitleOverlayLayout).toBe('translation+romanization|only');
  });
  it.each(['json', 'code'] as const)('keeps new styles, subtitle rows and render quality through %s', format => {
    const store = useVisualizerSettingsStore.getState();
    store.handleSetMachiTuning({ timeOfDay: 'night' });
    store.handleSetNebbiaTuning({ behind: 'aquarium' });
    store.handleSetLyricRenderQuality({ scale: 1.5, antialias: 'off' });
    useTypographySettingsStore.getState().handleSetSubtitleOverlayLayout('current+romanization+translation');
    const exported = exportDesktopVisualConfig(format, makeOptions(), 'nebbia');
    store.handleResetMachiTuning(); store.handleResetNebbiaTuning();
    store.handleSetLyricRenderQuality({ scale: 1, antialias: 'auto' });
    useTypographySettingsStore.getState().handleSetSubtitleOverlayLayout('translation');
    expect(importDesktopVisualConfig(exported, makeOptions())).toEqual({ ok: true, mode: 'nebbia' });
    const saved = useVisualizerSettingsStore.getState();
    expect(saved.machiTuning.timeOfDay).toBe('night');
    expect(saved.nebbiaTuning.behind).toBe('aquarium');
    expect(saved.lyricRenderQuality).toEqual({ scale: 1.5, antialias: 'off' });
    expect(useTypographySettingsStore.getState().subtitleOverlayLayout).toBe('current+romanization+translation');
    expect(storage.getItem('subtitle_overlay_layout')).toBe('current+romanization+translation');
  });
  it.each(['json', 'code'] as const)('roundtrips all supported frame budgets through %s without accepting malformed values', format => {
    for (const value of [60, 90, 120, 'off'] as const) {
      useVisualizerSettingsStore.getState().handleSetVisualizerFrameRate(value);
      const exported = exportDesktopVisualConfig(format, makeOptions());
      expect(decompressConfig(exported).visualizerFrameRate).toBe(value);
      useVisualizerSettingsStore.setState({ visualizerFrameRate: value === 'off' ? 60 : 'off' });
      expect(importDesktopVisualConfig(exported, makeOptions()).ok).toBe(true);
      expect(useVisualizerSettingsStore.getState().visualizerFrameRate).toBe(value);
      expect(storage.getItem('visualizer_frame_rate')).toBe(String(value));
    }
    for (const value of [null, 'bad', '60', -1, 1, 30, 240]) {
      importDesktopVisualConfig(encode(format, { visualizerFrameRate: value }), makeOptions());
      expect(useVisualizerSettingsStore.getState().visualizerFrameRate).toBe('off');
    }
    importDesktopVisualConfig(encode(format, { lyricsFontStyle: 'sans' }), makeOptions());
    expect(useVisualizerSettingsStore.getState().visualizerFrameRate).toBe('off');
  });
  it.each(['json', 'code'] as const)('roundtrips settings transparency through %s, clamps finite values and preserves missing or invalid values', format => {
    const store = useDesktopPanelSettingsStore.getState();
    store.setSettingsTransparency(32);
    const exported = exportDesktopVisualConfig(format, makeOptions());
    expect(decompressConfig(exported).desktopSettingsTransparency).toBe(32);
    store.setSettingsTransparency(75);
    expect(importDesktopVisualConfig(exported, makeOptions()).ok).toBe(true);
    expect(useDesktopPanelSettingsStore.getState().settingsTransparency).toBe(32);
    expect(storage.getItem(DESKTOP_SETTINGS_TRANSPARENCY_KEY)).toBe('32');
    for (const value of ['bad', null, false]) {
      importDesktopVisualConfig(encode(format, { desktopSettingsTransparency: value }), makeOptions());
      expect(useDesktopPanelSettingsStore.getState().settingsTransparency).toBe(32);
    }
    importDesktopVisualConfig(encode(format, { lyricsFontStyle: 'sans' }), makeOptions());
    expect(useDesktopPanelSettingsStore.getState().settingsTransparency).toBe(32);
    for (const [value, expected] of [[-10, 0], [120, 100], [23.7, 24]]) {
      importDesktopVisualConfig(encode(format, { desktopSettingsTransparency: value }), makeOptions());
      expect(useDesktopPanelSettingsStore.getState().settingsTransparency).toBe(expected);
    }
    store.setSettingsTransparency(NaN); store.setSettingsTransparency(Infinity);
    expect(useDesktopPanelSettingsStore.getState().settingsTransparency).toBe(24);
  });
  it.each(['json', 'code'] as const)('ignores obsolete theme presets when importing %s and does not export them again', format => {
    const key = 'folia.desktop.themePreset.v1'; storage.setItem(key, 'cover');
    for (const preset of ['luotianyi-ado', 'cover', 'custom']) {
      const legacy = format === 'json'
        ? JSON.stringify({ visualizerMode: 'classic', lyricsFontStyle: 'mono', desktopThemePreset: preset })
        : `folia-theme://${btoa(JSON.stringify({ vm: 'classic', lfs: 'mono', dtp: preset }))}`;
      expect(importDesktopVisualConfig(legacy, makeOptions())).toEqual({ ok: true, mode: 'classic' });
      expect(useTypographySettingsStore.getState().lyricsFontStyle).toBe('mono');
      expect(storage.getItem(key)).toBe('cover');
      const exported = decompressConfig(exportDesktopVisualConfig(format, makeOptions(), 'classic'));
      expect(exported).not.toHaveProperty('desktopThemePreset'); expect(exported).not.toHaveProperty('dtp');
      expect(storage.getItem('custom_dual_theme')).toBeNull();
    }
  });
  it.each(['json', 'code'] as const)('falls back from imported webpage backgrounds and excludes remote assets through %s', format => {
    const options = makeOptions();
    expect(importDesktopVisualConfig(encode(format, { visualizerBackgroundMode: 'url', urlBackgroundList: [{ id: 'remote', url: 'https://example.com/' }] }), options).ok).toBe(true);
    expect(useVisualizerSettingsStore.getState().visualizerBackgroundMode).toBe('common');
    const exported = decompressConfig(exportDesktopVisualConfig(format, options));
    expect(exported).toMatchObject({ visualizerBackgroundMode: 'common' });
    expect(exported).not.toHaveProperty('urlBackgroundList');
  });

  it.each([true, false])('keeps standalone desktop background enabled=%s in the original JSON and shortcode codec', enabled => {
    expect(decompressConfig(compressConfig({ desktopBackgroundEnabled: enabled }))).toEqual({ desktopBackgroundEnabled: enabled });
    expect(decompressConfig(JSON.stringify({ desktopBackgroundEnabled: enabled }))).toEqual({ desktopBackgroundEnabled: enabled });
    expect(decompressConfig(JSON.stringify({ dbe: enabled }))).toEqual({ desktopBackgroundEnabled: enabled });
  });

  it.each(['json', 'code'] as const)('clears saved fonts, empty fallbacks, weights, background mode through %s', format => {
    const v = useVisualizerSettingsStore.getState(), t = useTypographySettingsStore.getState();
    v.handleSetVisualizerBackgroundMode('latent');
    t.handleSetLyricsCustomFont({ source: 'system', family: 'Old Lyrics Font', label: 'Old Lyrics Font' });
    t.handleSetLyricsFontFallbackFamilies(['Fallback']); t.handleSetLyricsFontWeight(700);
    t.handleSetSubtitleFontFamily('Old Subtitle Font'); t.handleSetSubtitleFontFallbackFamilies(['Subtitle Fallback']); t.handleSetSubtitleFontWeight(600);
    const options = makeOptions();
    expect(importDesktopVisualConfig(encode(format, { lyricsCustomFontFamily: null, lyricsFontFallbackFamilies: [], lyricsFontWeight: null,
      subtitleFontFamily: null, subtitleFontFallbackFamilies: [], subtitleFontWeight: null, visualizerBackgroundMode: null,
      desktopBackgroundEnabled: false, staticMode: false }), options)).toEqual({ ok: true });
    expect(useTypographySettingsStore.getState()).toMatchObject({ lyricsCustomFont: null, lyricsFontFallbackFamilies: [], lyricsFontWeight: null,
      subtitleFontFamily: null, subtitleFontFallbackFamilies: [], subtitleFontWeight: null });
    expect(useVisualizerSettingsStore.getState()).toMatchObject({ visualizerBackgroundMode: null });
    expect(storage.getItem('visualizer_background_mode')).toBeNull();
    expect(storage.getItem('lyrics_font_weight')).toBeNull(); expect(storage.getItem('subtitle_font_weight')).toBeNull();
    expect(options.setBackgroundEnabled).toHaveBeenCalledWith(false);
  });

  it.each(['json', 'code'] as const)('returns still mode and preserves imported hidden romanization after the host quick toggle in %s', format => {
    const options = makeOptions();
    expect(importDesktopVisualConfig(encode(format, { visualizerMode: 'still', hidePlayerTranslationSubtitle: true,
      subtitleContentMode: 'romanization', showSubtitleTranslation: true }), options)).toEqual({ ok: true, mode: 'still' });
    expect(useTypographySettingsStore.getState()).toMatchObject({ subtitleContentMode: 'romanization', showSubtitleTranslation: true, hidePlayerTranslationSubtitle: true });
    expect(options.setTranslated).toHaveBeenCalledOnce(); expect(options.setTranslated).toHaveBeenCalledWith(true);
  });

  it.each(['json', 'code'] as const)('exports portable settings and the exact subtitle visibility combination through %s', format => {
    useTypographySettingsStore.setState({ hidePlayerTranslationSubtitle: true, showSubtitleTranslation: true, subtitleContentMode: 'romanization' });
    const config = decompressConfig(exportDesktopVisualConfig(format, makeOptions(), 'lumiere'));
    expect(config).toMatchObject({ visualizerMode: 'lumiere', desktopBackgroundEnabled: false,
      hidePlayerTranslationSubtitle: true, showSubtitleTranslation: true, subtitleContentMode: 'romanization' });
    expect(config.theme.dark).toMatchObject({ fontStyle: useTypographySettingsStore.getState().lyricsFontStyle, animationIntensity: 'calm' });
    // JSON stays colour-free. The original shortcode decoder supplies colour defaults, which desktop imports ignore.
    if (format === 'json') expect(config.theme.dark).not.toHaveProperty('primaryColor');
    expect(config).not.toHaveProperty('cappellaCustomEmojiImages'); expect(config).not.toHaveProperty('monetPortraitImage');
  });

  it.each(['json', 'code'] as const)('preserves Hanabi tuning and dual subtitles through %s without legacy style fields', format => {
    const options = makeOptions();
    expect(importDesktopVisualConfig(encode(format, { visualizerMode: 'hanabi', subtitleContentMode: 'both',
      visualizerTunings: { hanabi: { collage: 0, overlayFrame: false } } }), options).ok).toBe(true);
    expect(useVisualizerSettingsStore.getState().hanabiTuning).toMatchObject({ collage: 0, overlayFrame: false });
    expect(useTypographySettingsStore.getState().subtitleContentMode).toBe('both');
    const exported = decompressConfig(exportDesktopVisualConfig(format, options, 'hanabi'));
    expect(exported.visualizerTunings.hanabi).toMatchObject({ collage: 0, overlayFrame: false });
    expect(exported.subtitleContentMode).toBe('both');
    expect(exported).not.toHaveProperty('hanabiTuning');
  });

  it.each(['json', 'code'] as const)('roundtrips Metaphor tuning and beat effects through %s', format => {
    const options = makeOptions();
    const tuning = { cutPace: 1.4, flip: true, keywordColors: true, grain: 0.4 };
    const smartBeat = { mode: 'cached', effects: { 'metaphor.annihilation': { on: false, strength: 1.5 } } };
    const input = { visualizerMode: 'metaphor', visualizerTunings: { metaphor: tuning }, smartBeat };
    expect(importDesktopVisualConfig(encode(format, input), options)).toEqual({ ok: true, mode: 'metaphor' });
    expect(useVisualizerSettingsStore.getState().metaphorTuning).toMatchObject(tuning);
    expect(useVisualizerSettingsStore.getState().smartBeat).toMatchObject(smartBeat);
    const exported = exportDesktopVisualConfig(format, options, 'metaphor');
    const decoded = decompressConfig(exported);
    expect(decoded.visualizerTunings.metaphor).toMatchObject(tuning);
    expect(decoded.smartBeat).toMatchObject(smartBeat);
    expect(decoded).not.toHaveProperty('metaphorTuning');
    useVisualizerSettingsStore.getState().handleResetMetaphorTuning();
    expect(importDesktopVisualConfig(exported, options)).toEqual({ ok: true, mode: 'metaphor' });
    expect(useVisualizerSettingsStore.getState().metaphorTuning).toMatchObject(tuning);
    expect(useVisualizerSettingsStore.getState().smartBeat).toMatchObject(smartBeat);
    expect(storage.getItem('folia.desktop.mode.v1')).toBe('metaphor');
  });

  it.each(['query', 'fragment', 'fragment-first', 'query-fallback'])('reads pasted appearance links using %s without opening them', location => {
    const code = compressConfig({ visualizerMode: 'metaphor', visualizerTunings: { metaphor: { flip: true } } });
    const url = new URL('https://example.invalid/');
    if (location === 'query' || location === 'query-fallback') url.searchParams.set('cfg', code);
    if (location === 'fragment' || location === 'fragment-first') url.hash = new URLSearchParams({ cfg: code }).toString();
    if (location === 'fragment-first') url.searchParams.set('cfg', compressConfig({ visualizerMode: 'classic' }));
    if (location === 'query-fallback') url.hash = 'home';
    expect(importDesktopVisualConfig(url.href, makeOptions())).toEqual({ ok: true, mode: 'metaphor' });
    expect(useVisualizerSettingsStore.getState().metaphorTuning.flip).toBe(true);
  });

  it('ignores unrelated host fields, validates numeric settings and delegates tuning clamping to the original setters', () => {
    const options = makeOptions(), frameRate = useVisualizerSettingsStore.getState().visualizerFrameRate;
    expect(importDesktopVisualConfig(JSON.stringify({ lyricsFontScale: 'bad', visualizerFrameRate: 1,
      theme: { dark: { primaryColor: '#ff0000', animationIntensity: 'chaotic' } },
      visualizerTunings: { classic: { breathingFloatMultiplier: 999, unknownControl: true } } }), options)).toEqual({ ok: true });
    expect(useTypographySettingsStore.getState().lyricsFontScale).toBe(originalTypography.lyricsFontScale);
    expect(useVisualizerSettingsStore.getState().visualizerFrameRate).toBe(frameRate);
    expect(useVisualizerSettingsStore.getState().classicTuning.breathingFloatMultiplier).toBeLessThan(999);
    expect(useVisualizerSettingsStore.getState().classicTuning).not.toHaveProperty('unknownControl');
    expect(options.setAnimationIntensity).toHaveBeenCalledWith('chaotic'); expect(storage.getItem('custom_dual_theme')).toBeNull();
  });

  it('uses automatic weight when clearing a custom font stack while preserving an explicit imported weight', () => {
    useTypographySettingsStore.setState({ lyricsFontWeight: 700, subtitleFontWeight: 600 });
    applyTypographyPatch({ lyricsCustomFont: null, subtitleFontFallbackFamilies: [] });
    expect(useTypographySettingsStore.getState()).toMatchObject({ lyricsFontWeight: null, subtitleFontWeight: null });
    applyTypographyPatch({ lyricsCustomFont: null, lyricsFontWeight: 500, subtitleFontFamily: null, subtitleFontWeight: 350 });
    expect(useTypographySettingsStore.getState()).toMatchObject({ lyricsFontWeight: 500, subtitleFontWeight: 350 });
  });

  it('rejects malformed configs and ignores mistyped nullable fields without writing settings or host setters', () => {
    const options = makeOptions(), before = useVisualizerSettingsStore.getState(), beforeTypography = useTypographySettingsStore.getState();
    expect(importDesktopVisualConfig('folia-theme://not-base64!!', options).ok).toBe(false);
    expect(importDesktopVisualConfig('{}', options).ok).toBe(false);
    importDesktopVisualConfig(JSON.stringify({ subtitleFontFamily: 123, urlBackgroundSelectedId: 123 }), options);
    expect(useVisualizerSettingsStore.getState()).toBe(before);
    expect(useTypographySettingsStore.getState()).toBe(beforeTypography);
    expect(options.setBackgroundEnabled).not.toHaveBeenCalled(); expect(options.setAnimationIntensity).not.toHaveBeenCalled(); expect(options.setTranslated).not.toHaveBeenCalled();
  });
});
