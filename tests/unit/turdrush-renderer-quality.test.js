// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { TurdRushRenderer } from '../../play/games/turdrush-renderer.js';

function rendererAt({ scale = 0.85, warmup = 0, adaptiveFlat = true } = {}) {
    const renderer = Object.assign(Object.create(TurdRushRenderer.prototype), {
        pixelRatio: scale,
        minimumPixelRatio: 0.85,
        qualityWarmup: warmup,
        adaptiveFlat,
        canvas: { getBoundingClientRect: () => ({ width: 320, height: 270 }) },
        renderer: { setPixelRatio() {}, setSize() {} },
        camera: { updateProjectionMatrix() {} },
        sparks: [],
        sparkMesh: { count: 0 }
    });
    renderer.resetQualitySamples();
    return renderer;
}

function frames(count, ...intervals) {
    return Array.from({ length: count }, (_, index) => intervals[index % intervals.length]);
}

function sample(renderer, intervals) {
    return intervals.map(interval => renderer.updateQuality(interval, true));
}

describe('Turd Rush adaptive rendering', () => {
    it('switches to flat after sustained alternating slow frames at minimum resolution', () => {
        const renderer = rendererAt();
        expect(sample(renderer, frames(46, 0.0334, 0.0501))).not.toContain(false);

        // Two more callbacks reach two seconds of visible play.
        expect(sample(renderer, [0.0334, 0.0501])).toEqual([true, false]);
    });

    it('keeps 3D at a steady 30 fps and through an isolated stall', () => {
        expect(sample(rendererAt(), frames(135, 0.0334))).not.toContain(false);
        const renderer = rendererAt();
        expect(sample(renderer, [...frames(30, 0.0334), 0.45, ...frames(105, 0.0334)]))
            .not.toContain(false);
    });

    it('drops the previous sample on a pause, first reopened frame, or restarted run', () => {
        for (const reset of [
            renderer => renderer.updateQuality(0.05, false),
            renderer => renderer.updateQuality(0, true),
            renderer => renderer.resetRun(),
        ]) {
            const renderer = rendererAt();
            expect(sample(renderer, frames(35, 0.05))).not.toContain(false);
            reset(renderer);
            expect(sample(renderer, frames(35, 0.05))).not.toContain(false);
            expect(sample(renderer, frames(6, 0.05))).toContain(false);
        }
    });

    it('tries the smaller 3D buffer and its resize grace before measuring for fallback', () => {
        const renderer = rendererAt({ scale: 0.95 });
        expect(sample(renderer, frames(23, 0.05))).not.toContain(false);
        expect(renderer.pixelRatio).toBe(renderer.minimumPixelRatio);
        expect(renderer.qualityWarmup).toBeGreaterThan(0);
        expect(sample(renderer, frames(35, 0.05))).not.toContain(false);
        expect(sample(renderer, frames(15, 0.05))).toContain(false);
    });

    it('preserves startup warmup and the option to keep 3D when 2D is unavailable', () => {
        const renderer = rendererAt({ warmup: 1 });
        expect(sample(renderer, frames(50, 0.05))).not.toContain(false);
        expect(sample(renderer, frames(12, 0.05))).toContain(false);
        expect(sample(rendererAt({ adaptiveFlat: false }), frames(120, 0.05))).not.toContain(false);
    });
});
