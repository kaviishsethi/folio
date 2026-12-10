/** Downsample the last `days` of a basket curve to ~48 points, normalised to 1 at the window's start. */
export function sparkOf(series: { t: number; v: number }[], days: number): number[] {
  if (series.length < 2) return [];
  const end = series[series.length - 1].t;
  const slice = series.filter((p) => p.t >= end - days * 86_400_000);
  const src = slice.length >= 2 ? slice : series;
  const base = src[0].v || 1;
  const step = Math.max(1, Math.floor((src.length - 1) / 47));
  const out: number[] = [];
  for (let i = 0; i < src.length; i += step) out.push(Math.round((src[i].v / base) * 1000) / 1000);
  if ((src.length - 1) % step !== 0) out.push(Math.round((src[src.length - 1].v / base) * 1000) / 1000); // always end on today
  return out;
}
