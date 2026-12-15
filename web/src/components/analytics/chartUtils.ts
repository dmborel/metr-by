export interface SvgPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Monotone cubic Hermite spline (Fritsch-Carlson) so curves look smooth
 * without overshooting local extrema.
 */
export function buildMonotonePath(points: readonly SvgPoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)}`;
  }
  if (points.length === 2) {
    return `M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)} L${points[1]!.x.toFixed(1)},${points[1]!.y.toFixed(1)}`;
  }

  const n = points.length;
  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const slopes: number[] = new Array(n - 1);

  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1]!.x - points[i]!.x;
    dy[i] = points[i + 1]!.y - points[i]!.y;
    slopes[i] = dx[i] === 0 ? 0 : dy[i]! / dx[i]!;
  }

  const tangents: number[] = new Array(n);
  tangents[0] = slopes[0]!;
  tangents[n - 1] = slopes[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    const s0 = slopes[i - 1]!;
    const s1 = slopes[i]!;
    tangents[i] = s0 * s1 <= 0 ? 0 : (s0 + s1) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    const s = slopes[i]!;
    if (s === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i]! / s;
      const b = tangents[i + 1]! / s;
      const h = Math.hypot(a, b);
      if (h > 3) {
        const t = 3 / h;
        tangents[i] = t * a * s;
        tangents[i + 1] = t * b * s;
      }
    }
  }

  const parts = [`M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)}`];
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const step = (p1.x - p0.x) / 3;
    const c1x = p0.x + step;
    const c1y = p0.y + tangents[i]! * step;
    const c2x = p1.x - step;
    const c2y = p1.y - tangents[i + 1]! * step;
    parts.push(
      `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`,
    );
  }
  return parts.join(" ");
}

export function pickAxisIndices(length: number, maxTicks = 5): Set<number> {
  const out = new Set<number>();
  if (length <= 0) return out;
  if (length <= maxTicks) {
    for (let i = 0; i < length; i++) out.add(i);
    return out;
  }
  out.add(0);
  out.add(length - 1);
  const innerCount = maxTicks - 2;
  for (let k = 1; k <= innerCount; k++) {
    out.add(Math.round((k * (length - 1)) / (innerCount + 1)));
  }
  return out;
}

export function computeYDomain(
  minVal: number,
  maxVal: number,
  clampZero = false,
): { readonly yMin: number; readonly yMax: number; readonly ticks: readonly number[] } {
  const rawSpan = maxVal - minVal;
  const pad = rawSpan === 0 ? Math.max(1, Math.abs(maxVal) * 0.1) : rawSpan * 0.14;
  const yMin = clampZero ? Math.max(0, minVal - pad) : minVal - pad;
  const yMax = maxVal + pad;
  const mid = (yMin + yMax) / 2;
  return { yMin, yMax, ticks: [yMin, mid, yMax] };
}

export function fmtCompactTick(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (abs >= 1_000) return Math.round(n).toLocaleString("ru-RU");
  return String(Math.round(n));
}
