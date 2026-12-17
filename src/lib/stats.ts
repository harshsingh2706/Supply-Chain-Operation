export const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

export const mean = (xs: number[]): number => (xs.length ? sum(xs) / xs.length : 0);

/** Sample variance (n-1). */
export function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1);
}

export const stdDev = (xs: number[]): number => Math.sqrt(variance(xs));

/** Linear-interpolated quantile, q in [0,1]. */
export function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export const median = (xs: number[]): number => quantile(xs, 0.5);

/** Tukey upper fence: Q3 + k·IQR. */
export function upperFence(xs: number[], k = 1.5): number {
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  return q3 + k * (q3 - q1);
}

/** Welch z-statistic for the difference of two sample means (group a minus group b). */
export function welchZ(a: number[], b: number[]): number {
  if (a.length < 2 || b.length < 2) return 0;
  const se = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  if (se === 0) return 0;
  return (mean(a) - mean(b)) / se;
}

/** Two-proportion pooled z-statistic (a minus b). */
export function twoProportionZ(xa: number, na: number, xb: number, nb: number): number {
  if (na === 0 || nb === 0) return 0;
  const pa = xa / na;
  const pb = xb / nb;
  const pooled = (xa + xb) / (na + nb);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / na + 1 / nb));
  if (se === 0) return 0;
  return (pa - pb) / se;
}

export const pct = (num: number, den: number): number => (den === 0 ? 0 : (num / den) * 100);

export function groupBy<T, K extends string | number>(items: T[], key: (t: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

export const round = (n: number, digits = 0): number => {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
};
