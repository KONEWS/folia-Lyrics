import { NebbiaGlyphCache, pointAt, type Glyph } from '../nebbia/nebbiaGlyphs';
import { loadNebbiaStrokes } from '../nebbia/nebbiaStrokes';

// 桌面版沿用雾笺的本地笔顺和字体骨架，用中线逐笔揭开当前字体的字形。
export type MiroWriting = { glyph: Glyph; x: number; y: number; sx: number; sy: number; brush: number };

/** 把笔画范围对齐到实测墨迹，拉丁字母、标点的宽高和全角字不同。 */
export function fitMiroWriting(glyph: Glyph, metrics: TextMetrics, size: number): MiroWriting | null {
    const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
        actualBoundingBoxAscent: top, actualBoundingBoxDescent: bottom } = metrics;
    const width = left + right, height = top + bottom;
    if (!(width > 0 && height > 0)) return null;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const stroke of glyph.strokes) for (const [x, y] of stroke.pts) {
        x0 = Math.min(x, x0);
        x1 = Math.max(x, x1);
        y0 = Math.min(y, y0);
        y1 = Math.max(y, y1);
    }
    const brush = size * Math.max(0.12, Math.min(0.23, 0.55 / Math.sqrt(glyph.strokes.length)));
    const sx = Math.min(size * 1.6, width / (x1 - x0 || 1));
    const sy = Math.min(size * 1.6, height / (y1 - y0 || 1));
    return { glyph, sx, sy, brush, x: (right - left - (x1 + x0) * sx) / 2, y: (bottom - top - (y1 + y0) * sy) / 2 };
}

/** 沿笔顺走过指定比例的总弧长，当前笔停在插值后的笔尖位置。 */
function trace(ctx: CanvasRenderingContext2D, { glyph, x, y, sx, sy, brush }: MiroWriting, progress: number) {
    let remaining = progress * glyph.total;
    ctx.beginPath();
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = brush;
    for (const st of glyph.strokes) {
        if (remaining <= 0) break;
        ctx.moveTo(x + st.pts[0][0] * sx, y + st.pts[0][1] * sy);
        for (let i = 1; i < st.pts.length && st.cum[i] <= remaining; i++) {
            ctx.lineTo(x + st.pts[i][0] * sx, y + st.pts[i][1] * sy);
        }
        if (remaining < st.len) {
            const [px, py] = pointAt(st, remaining);
            ctx.lineTo(x + px * sx, y + py * sy);
        }
        remaining -= st.len;
    }
    ctx.stroke();
}

/** 一张遮罩画布供整页并写的字复用。笔顺数据晚到时，已经落笔的字保持原先的路线。 */
export function createMiroWriter(family: string, weight: number) {
    const glyphs = new NebbiaGlyphCache(family, weight);
    void loadNebbiaStrokes().then(data => { if (data) glyphs.clear(); });
    const mask = document.createElement('canvas');
    const ctx = mask.getContext('2d');
    return {
        clear: () => glyphs.clear(),
        prepare(target: CanvasRenderingContext2D, char: string, size: number) {
            const glyph = glyphs.get(char);
            return glyph && fitMiroWriting(glyph, target.measureText(char), size);
        },
        draw(target: CanvasRenderingContext2D, writing: MiroWriting, char: string, size: number, x: number, progress: number) {
            if (!ctx) return false;
            const ratio = target.getTransform().a;
            const side = Math.ceil(size * 2 * ratio);
            if (!(side > 0 && side <= 4096)) return false;
            if (mask.width < side || mask.height < side) {
                mask.width = mask.height = Math.ceil(side / 128) * 128;
            }
            ctx.clearRect(0, 0, side, side);
            ctx.save();
            ctx.scale(ratio, ratio);
            ctx.translate(size * 0.5, size);
            trace(ctx, writing, progress);
            // 中线和字体的细节不总是吻合，收笔时补全遗漏的墨迹。
            if (progress > 0.8) {
                ctx.globalAlpha = (progress - 0.8) * 5;
                ctx.fillRect(-size * 0.5, -size, 2 * size, 2 * size);
                ctx.globalAlpha = 1;
            }
            ctx.globalCompositeOperation = 'source-in';
            ctx.font = target.font;
            ctx.textBaseline = 'middle';
            ctx.fillStyle = target.fillStyle;
            ctx.fillText(char, 0, 0);
            ctx.restore();
            target.drawImage(mask, 0, 0, side, side, x - size * 0.5, -size, side / ratio, side / ratio);
            return true;
        },
    };
}
