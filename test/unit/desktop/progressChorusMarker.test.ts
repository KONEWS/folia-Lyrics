import { describe, expect, it } from 'vitest';
import { chorusMarkerFraction, findSourceChorusStart } from '@/desktopLyrics/progressChorusMarker';
import type { Line } from '@/types';

// A source annotation belongs on the unshifted desktop media clock.
const line: Line = { startTime: 10, endTime: 13, fullText: 'a', words: [], isChorus: true };

describe('desktop chorus marker', () => {
    it('skips unmarked and estimated choruses, using the first annotated range within a line', () => {
        const unknown: Line[] = [line, { ...line, chorusOrigin: 'text' }];
        expect(findSourceChorusStart({ lines: unknown })).toBeNull();
        const lines: Line[] = [...unknown, { ...line, chorusOrigin: 'source' }, { ...line, startTime: 14, endTime: 15, chorusOrigin: 'source' }];
        expect(findSourceChorusStart({ lines })).toBe(10);
        expect(findSourceChorusStart({ lines, sourceChorusRanges: [{ startTime: 11.25, endTime: 15 }] })).toBe(11.25);
    });

    it('subtracts the desktop offset in seconds without shifting the duration', () => {
        expect(chorusMarkerFraction(10, 1.5, 100)).toBe(0.085);
        expect(chorusMarkerFraction(10, -0.5, 100)).toBe(0.105);
    });

    it('omits missing, invalid and edge positions', () => {
        for (const start of [null, NaN, Infinity, -1, 0, 1, 99, 110]) expect(chorusMarkerFraction(start, 0, 100)).toBeNull();
        for (const duration of [0, NaN, Infinity, -10]) expect(chorusMarkerFraction(10, 0, duration)).toBeNull();
        expect(chorusMarkerFraction(10, NaN, 100)).toBeNull();
    });
});
