import type { Theme, VisualizerMode } from '../types';
import { resolveSmartBeatSettings } from '../services/beatFx/smartBeatSettings';
import { compressConfig, decompressConfig } from '../utils/appearanceCodec';
import { isVisualizerFrameRate } from '../utils/frameRateLimiter';
import { hasVisualizerMode } from '../components/visualizer/registry';
import { hasVisualizerBackgroundMode } from '../components/visualizer/backgrounds/registry';
import { collectVisualizerTunings } from '../components/visualizer/tuningRegistry';
import { useVisualizerSettingsStore } from '../stores/useVisualizerSettingsStore';
import { useTypographySettingsStore } from '../stores/useTypographySettingsStore';
import { useThemeSettingsStore } from '../stores/useThemeSettingsStore';
import { useDesktopPanelSettingsStore } from '../stores/useDesktopPanelSettingsStore';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';
import { applyTypographyPatch, applyVisualizerPatch, typographySetters, visualizerSetters, type DesktopTypographyPatch, type DesktopVisualizerPatch } from './desktopVisualFields';
import { normalizeLyricRenderQuality } from '../utils/lyricRenderQuality';
import { setStoredString, storageRollback } from '../stores/storagePrimitives';
import { desktopBackgroundMode } from './desktopBackgrounds';
import { sanitizeSceneOptions, useSceneSettingsStore } from '../components/scenes/settings/useSceneSettingsStore';
import { isSceneId } from '../types/sceneIds';

// src/desktopLyrics/desktopVisualSettingsCodec.ts — original shortcode/JSON format with a desktop field whitelist; never import song colours or asset URLs.
export type DesktopVisualImportResult = { ok: boolean; error?: string; mode?: VisualizerMode };
type Options = { restoreOverrides?: () => void; animationIntensity: Theme['animationIntensity']; backgroundEnabled: boolean; translated: boolean;
  setAnimationIntensity: (value: Theme['animationIntensity']) => void; setBackgroundEnabled: (value: boolean) => void; setTranslated: (value: boolean) => void };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
// Frozen compatibility fields from before the tuning bundle; new styles travel only inside visualizerTunings.
const legacyTuningKeys = new Set(['classicTuning', 'cadenzaTuning', 'partitaTuning', 'fumeTuning', 'claddaghTuning', 'cappellaTuning',
  'tiltTuning', 'dioramaTuning', 'monetTuning', 'pendoloTuning', 'sonnetTuning', 'temperaTuning', 'lumiereTuning']);

// Only plain values matching known setting shapes reach the original setters, which own clamping.
function sanitize(value: unknown, current: unknown): unknown {
  if (typeof current === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  if (typeof current === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (typeof current === 'string') return typeof value === 'string' ? value : undefined;
  if (current === null) return value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  if (Array.isArray(current)) return Array.isArray(value) ? value : undefined;
  if (!object(current) || !object(value)) return undefined;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(current)) {
    if (!has(value, key)) continue;
    const item = sanitize(value[key], current[key]);
    if (item !== undefined) next[key] = item;
  }
  return Object.keys(next).length ? next : undefined;
}
function configInput(text: string): string {
  const value = text.trim();
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    // New appearance links keep cfg in the fragment; older links use the query. This only reads text.
    return new URLSearchParams(url.hash.slice(1)).get('cfg') || url.searchParams.get('cfg') || value;
  }
  return value;
}
export function exportDesktopVisualConfig(format: 'json' | 'code', options: Options, mode?: VisualizerMode): string {
  const v = useVisualizerSettingsStore.getState(), t = useTypographySettingsStore.getState(), theme = useThemeSettingsStore.getState();
  const typography = Object.fromEntries(Object.keys(typographySetters).filter(key => key !== 'lyricsCustomFont').map(key => [key, t[key as keyof typeof t]]));
  const visualizer: Record<string, unknown> = Object.fromEntries(Object.keys(visualizerSetters).filter(key => !key.endsWith('Tuning') || key.endsWith('BackgroundTuning') || legacyTuningKeys.has(key))
    .map(key => [key, key === 'visualizerBackgroundMode' ? desktopBackgroundMode(v.visualizerBackgroundMode) : v[key as keyof typeof v]]));
  // Placements reference local IndexedDB records. Only the image ZIP can restore them.
  const visualizerTunings = collectVisualizerTunings(v as unknown as Record<string, unknown>);
  if (visualizerTunings.tempera) {
    const { layerImages: _localImages, ...portable } = visualizerTunings.tempera;
    visualizer.temperaTuning = portable;
    // Keep the in-memory tuning intact. Only the serialized bundle omits device-specific placement ids.
    Object.assign(visualizerTunings, { tempera: portable });
  }
  // Partial theme metadata is enough for the original codec; colour fields intentionally stay absent.
  const metadata = { name: 'Desktop typography', fontStyle: t.lyricsFontStyle, animationIntensity: options.animationIntensity };
  const config = { ...visualizer, ...typography, visualizerTunings,
    visualizerMode: mode, theme: { light: metadata, dark: metadata }, desktopBackgroundEnabled: options.backgroundEnabled,
    desktopSettingsTransparency: useDesktopPanelSettingsStore.getState().settingsTransparency,
    progressBarChorusMarker: usePlayerChromeSettingsStore.getState().progressBarChorusMarker,
    desktopScene: { id: useSceneSettingsStore.getState().sceneId, options: useSceneSettingsStore.getState().sceneOptions },
    aiThemeWordColorsEnabled: theme.aiThemeWordColorsEnabled, aiThemeLyricsIconsEnabled: theme.aiThemeLyricsIconsEnabled,
    useCoverColorBg: theme.useCoverColorBg, staticMode: theme.staticMode,
    showSubtitleTranslation: t.showSubtitleTranslation, subtitleContentMode: t.subtitleContentMode,
    lyricsCustomFontFamily: t.lyricsCustomFont?.source === 'system' ? t.lyricsCustomFont.family : null };
  return format === 'code' ? compressConfig(config) : JSON.stringify(config, null, 2);
}
export function importDesktopVisualConfig(text: string, options: Options): DesktopVisualImportResult {
  let rollback: (() => void) | undefined;
  try {
    const config: unknown = decompressConfig(configInput(text));
    if (!object(config)) throw new Error('Invalid visual settings configuration');
    const v = useVisualizerSettingsStore.getState(), t = useTypographySettingsStore.getState();
    const visualizer: DesktopVisualizerPatch = {}, typography: DesktopTypographyPatch = {};
    const tunings = object(config.visualizerTunings) ? config.visualizerTunings : {};
    for (const key of Object.keys(visualizerSetters) as (keyof typeof visualizerSetters)[]) {
      const modeKey = key.endsWith('Tuning') ? key.slice(0, -6) : '';
      const raw = modeKey && has(tunings, modeKey) ? tunings[modeKey] : config[key];
      if (raw === undefined) continue;
      if (key === 'lyricRenderQuality') { if (object(raw)) visualizer.lyricRenderQuality = normalizeLyricRenderQuality(raw); continue; }
      if (key === 'smartBeat') { if (object(raw)) visualizer.smartBeat = resolveSmartBeatSettings(raw, v.smartBeat); continue; }
      if (key === 'visualizerFrameRate') { if (isVisualizerFrameRate(raw)) visualizer.visualizerFrameRate = raw; continue; }
      if (key === 'visualizerBackgroundMode' && raw === 'url') { visualizer.visualizerBackgroundMode = 'common'; continue; }
      if (key === 'visualizerBackgroundMode' && raw !== null && !hasVisualizerBackgroundMode(raw)) continue;
      const nullable = key === 'visualizerBackgroundMode';
      const value = raw === null && nullable ? null : sanitize(raw, v[key]);
      // Old shortcodes and JSON carried stale device-local ids. Either restore order must preserve the live pool.
      if (key === 'temperaTuning' && object(value)) delete value.layerImages;
      if (value !== undefined) (visualizer as Record<string, unknown>)[key] = value;
    }
    for (const key of Object.keys(typographySetters) as (keyof typeof typographySetters)[]) {
      if (key === 'lyricsCustomFont' || !has(config, key)) continue;
      const raw = config[key];
      if ((key === 'lyricsFontStyle' || key === 'subtitleFontStyle') && !['sans', 'serif', 'mono'].includes(String(raw))) continue;
      if (key === 'subtitleContentMode' && !['translation', 'romanization', 'both', 'none'].includes(String(raw))) continue;
      if (key.includes('FontWeight') && raw !== null && (typeof raw !== 'number' || !Number.isFinite(raw))) continue;
      if (key === 'subtitleFontFamily' && raw !== null && typeof raw !== 'string') continue;
      if (key.endsWith('FallbackFamilies') && (!Array.isArray(raw) || !raw.every(item => typeof item === 'string'))) continue;
      const nullable = key === 'lyricsFontWeight' || key === 'subtitleFontWeight' || key === 'subtitleFontFamily';
      const value = raw === null && nullable ? null : sanitize(raw, t[key]);
      if (value !== undefined) (typography as Record<string, unknown>)[key] = value;
    }
    const dual = object(config.theme) ? config.theme : {}, metadata = object(dual.dark) ? dual.dark : object(dual.light) ? dual.light : {};
    const restoreStorage = storageRollback();
    const theme = useThemeSettingsStore.getState(), panel = useDesktopPanelSettingsStore.getState();
    const sceneState = useSceneSettingsStore.getState(), chrome = usePlayerChromeSettingsStore.getState();
    rollback = () => {
      useVisualizerSettingsStore.setState(v, true);
      useTypographySettingsStore.setState(t, true);
      useThemeSettingsStore.setState(theme, true);
      useSceneSettingsStore.setState(sceneState, true);
      useDesktopPanelSettingsStore.setState(panel, true);
      usePlayerChromeSettingsStore.setState(chrome, true);
      options.restoreOverrides?.();
      restoreStorage();
    };
    const intensity = metadata.animationIntensity;
    if (intensity === 'calm' || intensity === 'normal' || intensity === 'chaotic') options.setAnimationIntensity(intensity);
    if (!has(config, 'lyricsFontStyle') && ['sans', 'serif', 'mono'].includes(String(metadata.fontStyle))) typography.lyricsFontStyle = metadata.fontStyle as Theme['fontStyle'];
    // An appearance file contains no uploaded font bytes and must never delete the local copy.
    if (has(config, 'lyricsCustomFontFamily') && t.lyricsCustomFont?.source !== 'uploaded') {
      const family = config.lyricsCustomFontFamily;
      if (family === null || typeof family === 'string') typography.lyricsCustomFont = family ? { source: 'system', family, label: family } : null;
    }
    // Notify the host before applying exact subtitle fields: its quick toggle must not clear an imported hide flag or romanization mode.
    if (typography.subtitleContentMode !== undefined) options.setTranslated(typography.subtitleContentMode !== 'none');
    else if (typeof typography.showSubtitleTranslation === 'boolean') options.setTranslated(typography.showSubtitleTranslation);
    applyVisualizerPatch(visualizer); applyTypographyPatch(typography);
    if (typeof config.desktopBackgroundEnabled === 'boolean') options.setBackgroundEnabled(config.desktopBackgroundEnabled);
    if (typeof config.desktopSettingsTransparency === 'number' && Number.isFinite(config.desktopSettingsTransparency)) useDesktopPanelSettingsStore.getState().setSettingsTransparency(config.desktopSettingsTransparency);
    if (typeof config.useCoverColorBg === 'boolean') useThemeSettingsStore.getState().handleToggleCoverColorBg(config.useCoverColorBg);
    const colors = config.aiThemeWordColorsEnabled ?? config.aiThemeDecorationsEnabled;
    const icons = config.aiThemeLyricsIconsEnabled ?? config.aiThemeDecorationsEnabled;
    if (typeof colors === 'boolean') useThemeSettingsStore.getState().handleToggleAiThemeWordColors(colors);
    if (typeof icons === 'boolean') useThemeSettingsStore.getState().handleToggleAiThemeLyricsIcons(icons);
    if (typeof config.staticMode === 'boolean') useThemeSettingsStore.getState().handleToggleStaticMode(config.staticMode);
    if (typeof config.progressBarChorusMarker === 'boolean') usePlayerChromeSettingsStore.getState().handleToggleProgressBarChorusMarker(config.progressBarChorusMarker);
    // Scenes belong to this desktop backup; upstream OBS configurations do not carry them.
    if (object(config.desktopScene)) {
      const scene = useSceneSettingsStore.getState();
      for (const [id, value] of Object.entries(sanitizeSceneOptions(config.desktopScene.options))) {
        if (value) scene.setSceneOptions(id, value);
      }
      if (config.desktopScene.id === null || isSceneId(config.desktopScene.id)) scene.setSceneId(config.desktopScene.id);
    }
    const mode = hasVisualizerMode(String(config.visualizerMode)) ? config.visualizerMode as VisualizerMode : undefined;
    if (mode) {
      useVisualizerSettingsStore.getState().handleSetVisualizerMode(mode, { notify: false, preserveRandom: true });
      setStoredString('folia.desktop.mode.v1', mode);
    }
    return { ok: true, ...(mode ? { mode } : {}) };
  } catch (error) {
    try { rollback?.(); } catch (failure) { console.error('[VisualBackup] Rollback failed', failure); }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
