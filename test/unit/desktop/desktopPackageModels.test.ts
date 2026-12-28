import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DESKTOP_MODEL_FILES, desktopModelForRequest, verifyDesktopPackagedModels } from '../../../tools/desktopAnalysisModels.mjs';

// The desktop release ships only the two reviewed audio models, even after rebuilding over older local assets.
const bytes = Uint8Array.of(10, 20, 30);
const models = [{ file: 'audio.bin', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }];
const files = { 'analysis-models/audio.bin': bytes, 'nebbia-strokes.json': Uint8Array.of(123, 125) };

describe('desktop model packaging', () => {
    it('limits the manifest and development server to the reviewed audio models', () => {
        expect(DESKTOP_MODEL_FILES.map(({ name, file, license }) => [name, file, license])).toEqual([
            ['beat_this', 'beat_this-wgsl.bin', 'MIT'],
            ['htdemucs', 'htdemucs-wgsl.bin', 'MIT'],
        ]);
        for (const model of DESKTOP_MODEL_FILES) {
            expect(desktopModelForRequest(`/analysis-models/${model.file}`)).toBe(model);
        }
        expect(desktopModelForRequest('/analysis-models/obsolete.bin')).toBeNull();
    });

    it('accepts the declared weights alongside independent glyph data', () => {
        expect(() => verifyDesktopPackagedModels(files, models)).not.toThrow();
    });

    it.each(['analysis-models/old.bin', 'Analysis-Models/old.txt', 'assets/surplus.BIN'])('rejects %s before zipping', name => {
        expect(() => verifyDesktopPackagedModels({ ...files, [name]: bytes }, models)).toThrow('Unexpected model asset');
    });

    it('rejects missing, truncated and modified weights in the final package inputs', () => {
        expect(() => verifyDesktopPackagedModels({}, models)).toThrow('Missing');
        expect(() => verifyDesktopPackagedModels({ 'analysis-models/audio.bin': bytes.subarray(1) }, models)).toThrow('incomplete');
        expect(() => verifyDesktopPackagedModels({ 'analysis-models/audio.bin': Uint8Array.of(10, 20, 31) }, models)).toThrow('SHA-256');
    });
});
