import { expect, it } from 'vitest';
import { visualizerWantsBeats, visualizerWantsStems, type BeatClockSettings } from '@/components/visualizer/beatClockTargets';
import { buildNebbiaLines } from '@/components/visualizer/nebbia/nebbiaChars';
import { measureGlyph, type Pt } from '@/components/visualizer/nebbia/nebbiaGlyphs';
import { buildNebbiaScene } from '@/components/visualizer/nebbia/nebbiaScene';
import { normalizeNebbiaTuning } from '@/components/visualizer/nebbia/tuning';

// 直接手写要在退场前写完，并停掉被隐藏的玻璃效果所用的分析。
const size = { W: 1280, H: 720, fontScale: 1 };
const tuning = normalizeNebbiaTuning({ directWrite: true, appear: ['write'], writeSpeed: 0.4 });
const glyph = measureGlyph(Array.from({ length: 20 }, (_, i): Pt[] => [[0.1 + i * 0.04, 0.1], [0.2 + i * 0.04, 0.9]]));
const cache = { get: () => glyph };

it('finishes dense direct handwriting before the lyric fades', () => {
    const lines = buildNebbiaLines([{ fullText: '雪夜街道', words: [], startTime: 1, endTime: 1.6 }], 'dense', 0, []);
    const [line] = buildNebbiaScene(lines, cache, tuning, size, 'dense');
    expect(line.chars).toHaveLength(4);
    for (const c of line.chars) {
        expect(c.wd).toBeGreaterThan(0);
        expect(c.wt + c.wd).toBeLessThan(1.6);
    }
});

it('shows punctuation before the song stops even with an exit tail', () => {
    const words = [{ text: '雪', startTime: 1.94, endTime: 2 }];
    const lines = buildNebbiaLines([{ fullText: '雪。', words, startTime: 1, endTime: 2 }], 'last', 0, []);
    const [last] = buildNebbiaScene(lines, cache, tuning, size, 'last');
    expect(last.chars[1].wt + last.chars[1].wd).toBeLessThan(2);
});

it('skips analysis for the hidden glass and aquarium on transparent pages', () => {
    const settings: BeatClockSettings = {
        visualizerMode: 'nebbia', visualizerBackgroundMode: 'common', smartBeat: { mode: 'cached', effects: {} },
        nebbiaTuning: { ...tuning, behind: 'aquarium' },
    };
    expect(visualizerWantsBeats(settings)).toBe(true);
    expect(visualizerWantsBeats({ ...settings, pageTransparent: true })).toBe(false);
    expect(visualizerWantsStems({ ...settings, nebbiaTuning: { ...tuning, behind: 'backdrop' } })).toBe(false);
});
