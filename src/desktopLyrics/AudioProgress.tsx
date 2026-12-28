import { useEffect, useId, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import { useMotionValueEvent, type MotionValue } from 'framer-motion';
import i18n from '../i18n/config';
import { timeLabel } from './clock';
import type { LyricData } from '../types';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';
import { chorusMarkerFraction, findSourceChorusStart } from './progressChorusMarker';
import { AUDIO_PROGRESS_BARS, smoothSpectrumLevels, spectrumLevels, spectrumPath } from './audioProgressSpectrum';
import './audio-progress.css';

// src/desktopLyrics/AudioProgress.tsx: live output spectrum plus read-only, unshifted media progress.
const SILENT_LEVELS = new Float32Array(AUDIO_PROGRESS_BARS);
const SILENT_PATH = spectrumPath(SILENT_LEVELS);
export default function AudioProgress({ time, duration, spectrum, input, playing, unavailable, lyrics, offset }: {
  lyrics: LyricData; offset: number;
  time: MotionValue<number>; duration: number; spectrum: MotionValue<Uint8Array<ArrayBuffer>>;
  input: RefObject<{ sampleRate: number }>; playing: boolean; unavailable: boolean;
}) {
  const root = useRef<HTMLDivElement>(null), clip = useRef<SVGRectElement>(null), line = useRef<SVGLineElement>(null), bars = useRef<SVGPathElement>(null);
  const levels = useRef(new Float32Array(AUDIO_PROGRESS_BARS)), lastFrame = useRef(0), lastSecond = useRef(-1);
  const id = useId().replace(/:/g, ''), known = !unavailable && Number.isFinite(duration) && duration > 0;
  const markChorus = usePlayerChromeSettingsStore(state => state.progressBarChorusMarker);
  const start = useMemo(() => markChorus ? findSourceChorusStart(lyrics) : null, [lyrics, markChorus]);
  const marker = known ? chorusMarkerFraction(start, offset, duration) : null;
  const update = (value: number) => {
    const position = known && Number.isFinite(value) ? Math.min(duration, Math.max(0, value)) : 0;
    const x = known ? position / duration * 1000 : 0;
    clip.current?.setAttribute('width', String(x)); line.current?.setAttribute('x2', String(x));
    if (root.current && Math.floor(position) !== lastSecond.current) {
      lastSecond.current = Math.floor(position);
      if (known) root.current.setAttribute('aria-valuenow', String(Math.round(position)));
      else root.current.removeAttribute('aria-valuenow');
      root.current.setAttribute('aria-valuetext', known ? `${timeLabel(position)} / ${timeLabel(duration)}` : i18n.t('desktopLyrics.noProgress', { lng: 'zh-CN' }));
    }
  };
  useMotionValueEvent(time, 'change', update);
  useEffect(() => { lastSecond.current = -1; update(time.get()); }, [time, duration, known]);
  // The existing runtime owns the animation loop; update SVG at most 30 times/second without React frame state.
  useMotionValueEvent(spectrum, 'change', bins => {
    const now = performance.now(), delta = now - lastFrame.current;
    if (delta < 33) return;
    lastFrame.current = now;
    // A settled silent spectrum already has the exact initial SVG; preserve nonzero decay without rebuilding it.
    if ((!playing || !bins.some(value => value !== 0)) && levels.current.every(value => value === 0)) return;
    const target = playing ? spectrumLevels(bins, input.current.sampleRate) : SILENT_LEVELS;
    smoothSpectrumLevels(levels.current, target, delta);
    bars.current?.setAttribute('d', spectrumPath(levels.current));
    root.current?.setAttribute('data-energy', Math.max(...levels.current).toFixed(3));
  });
  const label = i18n.t('desktopLyrics.audioProgress', { lng: 'zh-CN' });
  return <div ref={root} style={{ '--desktop-progress-gradient': `url(#${id}-gradient)` } as CSSProperties} className={`audio-progress ${known ? '' : 'unknown-progress'}`} role="progressbar" aria-label={label} data-energy="0.000"
    aria-valuemin={0} aria-valuemax={known ? duration : undefined} title={i18n.t('desktopLyrics.audioProgressHint', { lng: 'zh-CN' })}>
    <svg viewBox="0 0 1000 50" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={`${id}-gradient`} gradientUnits="userSpaceOnUse" x1="0" x2="1000" y1="0" y2="0">
          <stop className="progress-gradient-light" offset="0%"/><stop className="progress-gradient-deep" offset="100%"/>
        </linearGradient><clipPath id={`${id}-clip`}><rect ref={clip} x="0" y="0" width="0" height="50"/></clipPath>
        <path ref={bars} id={`${id}-bars`} d={SILENT_PATH}/></defs>
      <use className="spectrum-remaining" href={`#${id}-bars`}/><use className="spectrum-played" href={`#${id}-bars`} clipPath={`url(#${id}-clip)`}/>
      <line className="progress-track" x1="0" x2="1000" y1="49" y2="49"/>
      <line ref={line} className="progress-played" x1="0" x2="0" y1="49" y2="49"/>
      {marker !== null && <line className="progress-chorus" x1={marker * 1000} x2={marker * 1000} y1="25" y2="49"/>}
    </svg>
  </div>;
}
