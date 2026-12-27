import React, { useContext, useEffect, useMemo, useRef } from 'react';
import { usePlayerSubtitleBottomPx } from '../../../hooks/usePlayerBottomBarBottomPx';
import { useVideoLayerSettingsStore } from '../../../stores/useVideoLayerSettingsStore';
import { resolveThemeFontStack, resolveThemeFontWeight, resolveThemeTranslationFontStack } from '../../../utils/fontStacks';
import { resolveLyricPixelRatio } from '../../../utils/lyricRenderQuality';
import { resolveLyricSubtitleTracks, resolveSubtitleContentMode } from '../../../utils/lyrics/alternateText';
import MiroSnowNight from './MiroSnowNight';
import { miroPage, miroPageMotion, miroTiming, readableMiroText, swapMiroLine } from './miroTiming';
import { computeLyricPhase } from '../../scenes/engine/lyricPhase';
import type { VisualizerSharedProps } from '../definition';
import { createMiroWriter, type MiroWriting } from './miroWriting';
import { HarmonyTopContext } from '../harmonyLayout';
import { getLyricsBackgroundVocals } from '../harmonyRuntime';
import { VideoLayerPlaybackContext } from '../videoLayer/videoLayerPlayback';
import { useLyricRenderQuality } from '../renderQuality/useLyricRenderQuality';
import VisualizerShell from '../VisualizerShell';
import type { MiroTuning } from './tuning';
import { drawMiroPaper, miroPalette } from './miroPaper';

// 米偌把一句歌词当成一页，纸面、字和题注都用同一个播放时钟。
const VisualizerMiro: React.FC<VisualizerSharedProps & { tuning: MiroTuning }> = props => {
    const { currentTime, lines: original, theme, subtitleTheme = theme, audioPower, audioPowerMax, audioBands,
        showText = true, isDaylight = false, lyricsFontScale = 1, subtitleFontScale = 1, hideTranslationSubtitle,
        subtitleContentMode, showSubtitleTranslation, songTitle, songArtist, staticMode, backgroundStaticMode, isPreviewMode } = props;
    const { transparent: hidePaper, swapTranslation, keywordColors, themeColorMix } = props.tuning;
    const playback = useContext(VideoLayerPlaybackContext);
    const video = useVideoLayerSettingsStore(state => state.videoLayerEnabled && state.videoLayerOpacity > 0);
    const desktop = !isPreviewMode && (!!props.background?.transparent
        || (!staticMode && video && !!playback?.localFileUrl && !playback.suppressed));
    const top = useContext(HarmonyTopContext);
    const bottom = usePlayerSubtitleBottomPx(Boolean(props.isPlayerChromeHidden));
    const hasHarmony = useMemo(() => props.showHarmonySubtitle !== false && getLyricsBackgroundVocals(original).length > 0,
        [original, props.showHarmonySubtitle]);
    const snowNight = props.tuning.snowNight && !desktop;
    const transparent = hidePaper || desktop || snowNight;
    const lines = useMemo(() => swapTranslation
        ? original.map((item, i) => swapMiroLine(item, original[i + 1]?.startTime))
        : original, [original, swapTranslation]);
    const ref = useRef<HTMLCanvasElement>(null);
    const paperTheme = useMemo(() => theme.fontFamily?.trim() ? theme : { ...theme, fontFamily: snowNight ? 'KaiTi' : 'SimSun' }, [theme, snowNight]);
    const weight = resolveThemeFontWeight(paperTheme, 400);
    const quality = useLyricRenderQuality();
    const scale = isPreviewMode ? 1 : quality.scale;
    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        const family = resolveThemeFontStack(paperTheme);
        const writer = showText ? createMiroWriter(family, weight) : null;
        const subFamily = subtitleTheme.fontFamily ? resolveThemeTranslationFontStack(subtitleTheme) : 'Georgia, serif';
        const mode = resolveSubtitleContentMode(subtitleContentMode, showSubtitleTranslation);
        const subWeight = resolveThemeFontWeight(subtitleTheme, 400);
        const palette = miroPalette(paperTheme, subtitleTheme, isDaylight, themeColorMix);
        const color = snowNight ? '#fff9ee' : palette.ink;
        // The studio's preview source picker and pause button occupy the upper right.
        const credit = isPreviewMode ? [songTitle, songArtist].filter(Boolean).join(' · ') : songArtist;
        const frozen = staticMode || backgroundStaticMode;
        let width = 0, height = 0, margin = 0;
        const preparePage = (index: number) => {
            const line = lines[index];
            const next = lines[index + 1]?.startTime ?? Infinity;
            const timeline = miroTiming(line, next, keywordColors ? paperTheme.wordColors : undefined);
            const tracks = resolveLyricSubtitleTracks(line, hideTranslationSubtitle ? 'none' : mode, readableMiroText);
            ctx.font = `${weight} 100px ${family}`;
            const advances = timeline.map(g => ctx.measureText(g.char).width / 100 + 0.065);
            const total = advances.reduce((sum, v) => sum + v, 0);
            const fontPx = Math.min(height * 0.23, height * (snowNight ? 0.108 : 0.136) * lyricsFontScale, width * 0.84 / Math.max(1, total));
            let x = -total * fontPx / 2;
            const glyphs = timeline.map((g, i) => {
                const placed = { ...g, x, writing: undefined as MiroWriting | null | undefined };
                x += advances[i] * fontPx;
                return placed;
            });
            return { index, timing: miroPage(line, next), tracks, fontPx, glyphs };
        };
        let page: ReturnType<typeof preparePage> | null = null;

        const draw = () => {
            if (!width || !height) return;
            const t = currentTime.get();
            ctx.save();
            ctx.scale(canvas.width / 1600, canvas.height / 900);
            if (transparent) ctx.clearRect(0, 0, 1600, 900);
            else drawMiroPaper(ctx, frozen ? 74 : t, frozen ? 0 : audioPower.get(), isDaylight, audioPowerMax, palette);
            ctx.restore();
            if (!showText) return;
            // The player can report -1 during a breath. Use the same lyric clock for the page and its fade,
            // including when seeking into a gap or stepping through frames during export.
            const { lineIndex } = computeLyricPhase(lines, t);
            if (page?.index !== lineIndex) page = lineIndex < 0 ? null : preparePage(lineIndex);
            const motion = page && miroPageMotion(page.timing, t, staticMode);
            ctx.save();
            ctx.scale(canvas.width / width, canvas.height / height);
            ctx.textBaseline = 'middle';
            ctx.fillStyle = color;
            const small = Math.min(width / 85, height / 46);
            // 桌面工具栏和播放条在画布之上，窗口太矮时收起题注，优先保留歌词区。
            const topInset = isPreviewMode || typeof top === 'number' ? 0 : top.get();
            const header = Math.max(height * 0.076, topInset + small);
            const footer = Math.min(height * (snowNight ? 0.936 : 0.92), height - (isPreviewMode ? 0 : bottom.get()) - small);
            if (!snowNight && !hasHarmony && header < height * 0.21) {
                ctx.font = `500 ${small}px sans-serif`;
                ctx.letterSpacing = `${small * 0.15}px`;
                ctx.fillText('FOLIA   /   MIRO', margin, header, width * 0.36);
                if (!isPreviewMode) {
                    ctx.textAlign = 'right';
                    ctx.fillText(songTitle || '', width - margin, header, width * 0.48);
                }
                ctx.letterSpacing = '0px';
                ctx.globalAlpha = 0.2;
                ctx.fillRect(margin, header + height * 0.046, width - margin * 2, 1);
                ctx.globalAlpha = 1;
                ctx.textAlign = 'left';
            }
            if (footer > height * 0.78 && snowNight) {
                ctx.textAlign = 'center';
                ctx.font = `italic ${subWeight} ${small * 1.55}px Georgia, serif`;
                ctx.fillText(songTitle || '', width / 2, footer, width * 0.8);
                ctx.textAlign = 'left';
            } else if (footer > height * 0.78) {
                ctx.font = `italic ${small * 1.3}px Georgia, serif`;
                ctx.fillText(String(Math.max(0, lineIndex + 1)).padStart(2, '0'), margin, footer);
                ctx.fillRect(margin + small * 4, footer, small * 4, 1);
                ctx.font = `${small * 1.15}px sans-serif`;
                ctx.fillText(credit || '', margin + small * 10, footer, width * 0.64);
            }
            if (page && writer && motion && motion.opacity > 0) {
                const { tracks, glyphs, fontPx } = page;
                const { zoom, opacity, lift } = motion;
                ctx.translate(width / 2, height * ((tracks.length ? (snowNight ? 0.45 : 0.475) : 0.5) + lift / 900));
                ctx.scale(zoom, zoom);
                const font = `${weight} ${fontPx}px ${family}`;
                ctx.font = font;
                for (const glyph of glyphs) {
                    const { char, startTime, x } = glyph;
                    if (t < startTime) continue;
                    ctx.globalAlpha = opacity;
                    // The stroke source decides availability once per glyph. The reel writes at a linear rate
                    // so a preceding glyph still has visible strokes to finish when the next starts.
                    const progress = Math.min(1, (t - startTime) / glyph.duration);
                    ctx.fillStyle = glyph.color ?? color;
                    if (progress < 1) {
                        if (glyph.writing === undefined) glyph.writing = writer.prepare(ctx, char, fontPx);
                        if (glyph.writing && writer.draw(ctx, glyph.writing, char, fontPx, x, progress)) continue;
                    }
                    ctx.globalAlpha = opacity * progress;
                    ctx.fillText(char, x, 0);
                }
                if (tracks.length) {
                    ctx.globalAlpha = opacity;
                    ctx.fillStyle = snowNight ? '#ffdda6' : palette.caption;
                    ctx.textAlign = 'center';
                    const size = Math.min(height * 0.07, small * (snowNight ? 2.1 : 1.85) * subtitleFontScale);
                    ctx.font = `italic ${subWeight} ${size}px ${subFamily}`;
                    tracks.forEach(({ text }, i) => {
                        ctx.fillText(text, 0, Math.max(fontPx * 0.85, height * (snowNight ? 0.165 : 0.15)) + i * size * 1.25, width * 0.82);
                    });
                }
            }
            ctx.restore();
        };
        const layout = () => {
            width = canvas.clientWidth;
            height = canvas.clientHeight;
            if (!width || !height) return;
            const ratio = resolveLyricPixelRatio(Math.min(2, window.devicePixelRatio || 1), scale);
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
            margin = width * 0.054;
            page = null;
            draw();
        };
        const onFontsLoaded = () => {
            writer?.clear();
            layout();
        };
        const observer = new ResizeObserver(layout);
        observer.observe(canvas);
        document.fonts.addEventListener('loadingdone', onFontsLoaded);
        layout();
        const stop = showText || (!transparent && !frozen) ? currentTime.on('change', draw) : undefined;
        const stopTop = !isPreviewMode && typeof top !== 'number' ? top.on('change', draw) : undefined;
        const stopBottom = !isPreviewMode ? bottom.on('change', draw) : undefined;
        return () => {
            stop?.();
            stopTop?.();
            stopBottom?.();
            observer.disconnect();
            document.fonts.removeEventListener('loadingdone', onFontsLoaded);
        };
    }, [currentTime, lines, snowNight, transparent, keywordColors, themeColorMix, showSubtitleTranslation, paperTheme, weight, audioPower, audioPowerMax, isDaylight, showText, scale,
        lyricsFontScale, subtitleFontScale, subtitleTheme, hideTranslationSubtitle, subtitleContentMode, songTitle, songArtist, staticMode, backgroundStaticMode,
        top, bottom, hasHarmony, isPreviewMode]);

    return (
        <VisualizerShell theme={theme} audioPower={audioPower} audioBands={audioBands} sharedProps={props} renderBackground={hidePaper}>
            {snowNight && <MiroSnowNight theme={theme} currentTime={currentTime} frozen={Boolean(staticMode || backgroundStaticMode)} />}
            <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />
        </VisualizerShell>
    );
};

export default VisualizerMiro;
