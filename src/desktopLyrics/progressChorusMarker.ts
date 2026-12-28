import type { LyricData } from '../types';

// The media clock is unshifted. Only source-provided choruses belong on its progress bar.
export function findSourceChorusStart(lyrics: LyricData): number | null {
    const line = lyrics.lines.find(candidate => candidate.isChorus && candidate.chorusOrigin === 'source');
    if (!line || !Number.isFinite(line.startTime)) return null;
    const range = lyrics.sourceChorusRanges?.find(candidate =>
        line.startTime < candidate.endTime && line.endTime > candidate.startTime);
    return range && Number.isFinite(range.startTime) ? Math.max(line.startTime, range.startTime) : line.startTime;
}

/** Desktop reads lyric time as media seconds plus the per-song offset, including manual playback. */
export function chorusMarkerFraction(start: number | null, offset: number, duration: number): number | null {
    if (start === null || !(duration > 0)) return null;
    const fraction = (start - offset) / duration;
    return Number.isFinite(fraction) && fraction > 0.01 && fraction < 0.99 ? fraction : null;
}
