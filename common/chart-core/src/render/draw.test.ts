// Purpose: Tests for physical-pixel candlestick layout metrics and crisp canvas rendering
// Module:  @openchart/chart-core / render

import { describe, expect, it } from "vitest";
import type { Render } from "./items";
import { Draw } from "./draw";

type RectCall = {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string;
};

function createRecordingContext(ratio: number) {
  const rects: RectCall[] = [];
  let fillStyle = "#000000";

  const ctx = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    getTransform: () => ({ a: ratio, b: 0, c: 0, d: ratio, e: 0, f: 0 }),
    fillRect: (x: number, y: number, w: number, h: number) => {
      rects.push({ x, y, w, h, fillStyle });
    },
    strokeRect: () => {
      throw new Error("Expected crisp fillRect borders instead of strokeRect");
    },
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    rect: () => {},
    stroke: () => {},
  } as unknown as CanvasRenderingContext2D;

  return { ctx, rects };
}

describe("Draw.candlestickMetrics", () => {
  const spacings = [0.5, 1, 1.5, 2, 2.5, 3, 4, 6, 12, 50];
  const ratios = [1, 2];

  it.each(
    spacings.flatMap((barSpacing) =>
      ratios.map((hRatio) => ({ barSpacing, hRatio })),
    ),
  )(
    "keeps body-wick parity even and preserves gap for barSpacing=$barSpacing ratio=$hRatio",
    ({ barSpacing, hRatio }) => {
      const metrics = Draw.candlestickMetrics(barSpacing, hRatio);
      expect(metrics.bodyWidthPx).toBeGreaterThanOrEqual(metrics.wickWidthPx);
      expect((metrics.bodyWidthPx - metrics.wickWidthPx) % 2).toBe(0);

      const spacingPx = barSpacing * hRatio;
      if (spacingPx >= metrics.wickWidthPx + 1) {
        expect(metrics.bodyWidthPx).toBeLessThanOrEqual(
          Math.floor(spacingPx) - 1,
        );
      }
    },
  );

  it("hides borders when zoomed out small and enables them at normal zoom", () => {
    expect(Draw.candlestickMetrics(1, 1).showBorder).toBe(false);
    expect(Draw.candlestickMetrics(2, 2).showBorder).toBe(false);
    expect(Draw.candlestickMetrics(2.5, 1).showBorder).toBe(false);
    expect(Draw.candlestickMetrics(6, 1).showBorder).toBe(true);
    expect(Draw.candlestickMetrics(6, 2).showBorder).toBe(true);
  });
});

describe("Draw.candlesticks", () => {
  const sampleCandles: Render.Candlestick[] = [
    {
      x: 100.3,
      index: 0,
      width: 1,
      color: "#26a69a",
      borderColor: "#1b5e20",
      wickColor: "#80cbc4",
      openY: 120.2,
      highY: 100.4,
      lowY: 140.6,
      closeY: 110.1,
    },
    {
      x: 101.7,
      index: 1,
      width: 1,
      color: "#ef5350",
      borderColor: "#b71c1c",
      wickColor: "#ef9a9a",
      openY: 110.3,
      highY: 102.2,
      lowY: 138.8,
      closeY: 125.7,
    },
  ];

  it("aligns wick and body onto the exact same 1-physical-pixel column when zoomed out at 2x DPR", () => {
    const { ctx, rects } = createRecordingContext(2);
    Draw.candlesticks(ctx, sampleCandles, { from: 0, to: 2 }, undefined, {
      barSpacing: 1,
    });

    const wicks = rects.filter(
      (r) => r.fillStyle === "#80cbc4" || r.fillStyle === "#ef9a9a",
    );
    const bodies = rects.filter(
      (r) => r.fillStyle === "#26a69a" || r.fillStyle === "#ef5350",
    );
    const borders = rects.filter(
      (r) => r.fillStyle === "#1b5e20" || r.fillStyle === "#b71c1c",
    );

    expect(bodies).toHaveLength(2);
    expect(wicks).toHaveLength(4);
    expect(borders).toHaveLength(0);

    // At 2x DPR and barSpacing=1, each wick/body is 1 physical pixel (0.5 CSS px) and centered identically
    expect(bodies[0]!.w).toBe(0.5);
    expect(wicks[0]!.x).toBe(bodies[0]!.x);
    expect(wicks[0]!.w).toBe(bodies[0]!.w);
    expect(bodies[1]!.w).toBe(0.5);
    expect(wicks[2]!.x).toBe(bodies[1]!.x);
    expect(wicks[2]!.w).toBe(bodies[1]!.w);
  });

  it("draws both wicks when a negative baseline reverses the projected extrema", () => {
    const { ctx, rects } = createRecordingContext(2);
    const candle = {
      ...sampleCandles[0]!,
      highY: 140,
      lowY: 100,
      openY: 120,
      closeY: 110,
    };
    Draw.candlesticks(ctx, [candle], { from: 0, to: 1 });
    expect(
      rects
        .filter((r) => r.fillStyle === candle.wickColor)
        .map((r) => [r.y, r.h]),
    ).toEqual([
      [100, 10],
      [120, 20],
    ]);
  });

  it("clips overlapping wick and body edges, including borders, to the remaining columns", () => {
    const { ctx, rects } = createRecordingContext(2);
    const candles = sampleCandles.map((c, i) => ({ ...c, x: 100 + i * 0.5 }));
    Draw.candlesticks(ctx, candles, { from: 0, to: 2 }, undefined, {
      barSpacing: 8,
    });
    for (const field of ["wickColor", "color", "borderColor"] as const) {
      const left = rects.filter((r) => r.fillStyle === candles[0]![field]);
      const right = rects.filter((r) => r.fillStyle === candles[1]![field]);
      // A clipped body narrower than two border strips cannot carry a border.
      if (field === "borderColor") {
        expect(right).toHaveLength(0);
        continue;
      }
      expect(right.length).toBeGreaterThan(0);
      expect(right[0]!.x).toBeGreaterThanOrEqual(left[0]!.x + left[0]!.w);
      expect(right[0]!.w).toBe(0.5);
    }
  });

  it("keeps a pixel when consecutive centers land on the same bitmap column", () => {
    const { ctx, rects } = createRecordingContext(2);
    const candles = sampleCandles.map((c) => ({ ...c, x: 100 }));
    Draw.candlesticks(ctx, candles, { from: 0, to: 2 }, undefined, {
      barSpacing: 0.5,
    });
    expect(
      rects
        .filter((r) => candles.some((c) => c.color === r.fillStyle))
        .map((r) => [r.x, r.w]),
    ).toEqual([
      [100, 0.5],
      [100, 0.5],
    ]);
  });

  it("respects wickVisible and borderVisible options at normal zoom", () => {
    const withAll = createRecordingContext(1);
    Draw.candlesticks(
      withAll.ctx,
      [sampleCandles[0]!],
      { from: 0, to: 1 },
      undefined,
      { barSpacing: 8, wickVisible: true, borderVisible: true },
    );
    expect(withAll.rects.filter((r) => r.fillStyle === "#80cbc4").length).toBe(
      2,
    );
    expect(withAll.rects.filter((r) => r.fillStyle === "#1b5e20").length).toBe(
      4,
    );

    const withoutExtras = createRecordingContext(1);
    Draw.candlesticks(
      withoutExtras.ctx,
      [sampleCandles[0]!],
      { from: 0, to: 1 },
      undefined,
      { barSpacing: 8, wickVisible: false, borderVisible: false },
    );
    expect(
      withoutExtras.rects.filter((r) => r.fillStyle === "#80cbc4"),
    ).toHaveLength(0);
    expect(
      withoutExtras.rects.filter((r) => r.fillStyle === "#1b5e20"),
    ).toHaveLength(0);
    expect(
      withoutExtras.rects.filter((r) => r.fillStyle === "#26a69a"),
    ).toHaveLength(1);
  });
});
