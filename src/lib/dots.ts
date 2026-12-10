// Dot art: 2px dots on a 4px grid, thresholded by a 4×4 Bayer matrix.
// Pure functions; DotCanvas paints them in ink. Decoration only, never data.

/** A field: how dark a grid cell is (0..1) at pixel (x, y), grid cell (i, j), on a w×h canvas. */
type Field = (x: number, y: number, i: number, j: number) => number;
export type FieldMaker = (w: number, h: number) => Field;

const CELL = 4;
const DOT = 2;

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const threshold = (i: number, j: number) => (BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16;

const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = (t: number) => t * t * (3 - 2 * t);
const valueNoise = (x: number, y: number) => {
  const a = Math.floor(x);
  const b = Math.floor(y);
  const U = smooth(x - a);
  const V = smooth(y - b);
  const p = hash(a, b);
  const q = hash(a + 1, b);
  const r = hash(a, b + 1);
  const o = hash(a + 1, b + 1);
  return p + (q - p) * U + (r - p) * V + (p - q - r + o) * U * V;
};
const noise = (x: number, y: number) => 0.6 * valueNoise(x, y) + 0.3 * valueNoise(x * 2.1 + 7, y * 2.1) + 0.1 * valueNoise(x * 4.3, y * 4.3 + 3);
/** True on a contour line of f, quantised into k levels. */
const contour = (f: (x: number, y: number) => number, x: number, y: number, k: number) => {
  const a = Math.floor(f(x, y) * k);
  return a !== Math.floor(f(x + CELL, y) * k) || a !== Math.floor(f(x, y + CELL) * k);
};

/** Paint a field onto a 2D context of css size w×h (already scaled for devicePixelRatio). */
export function paintDots(g: CanvasRenderingContext2D, w: number, h: number, make: FieldMaker) {
  const f = make(w, h);
  g.clearRect(0, 0, w, h);
  for (let j = 0; j * CELL < h; j++)
    for (let i = 0; i * CELL < w; i++) if (f(i * CELL + 1, j * CELL + 1, i, j) > threshold(i, j)) g.fillRect(i * CELL, j * CELL, DOT, DOT);
}

type SceneOptions = {
  sx: number; // sun centre, fraction of width
  sy: number; // sun centre, fraction of height
  r: number; // sun radius, fraction of the short side
  hy: number; // horizon, fraction of height
  mx: number; // ridge peak, fraction of width
  seed?: number;
  rays?: number;
  bands?: number;
};

/** A bare sun in a dense halo with rays, contour clouds, a ridge and horizon bands. */
const scene =
  (o: SceneOptions): FieldMaker =>
  (w, h) => {
    const cx = w * o.sx;
    const cy = h * o.sy;
    const r = Math.min(w, h) * o.r;
    const R = r * 3;
    const hy = h * o.hy;
    const s = o.seed ?? 0;
    const rays = o.rays ?? 20;
    const bands = o.bands ?? 10;
    const far = Math.max(w, h) * 0.8;
    const cloud = (X: number, Y: number) => noise(X / 150 + s, Y / 44);
    const rock = (X: number, Y: number) => noise(X / 55 + s, Y / 20);
    const ridge = (X: number) => hy - h * 0.16 * Math.pow(Math.max(0, 1 - Math.abs(X - w * o.mx) / (w * 0.3)), 1.6) * (1 + 0.3 * noise(X / 30 + s, 5));
    const band = (Y: number) => Math.floor(Math.sqrt(Math.max(0, (Y - hy) / (h - hy))) * bands);
    return (x, y, i, j) => {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d < r) return 0;
      const box = Math.max(Math.abs(dx) / (R * 1.25), Math.abs(dy) / (R * 0.9));
      const halo = Math.min(1, Math.max(0, 1 - box) * 2.2);
      const ray = d > R * 0.85 && Math.abs(Math.sin(Math.atan2(dy, dx) * rays)) > 0.985 && (i + j) % 2 === 0 && hash(i, j) > d / far;
      if (halo > 0.05 || ray) return Math.max(halo, ray ? 1 : 0);
      if (y < hy) return cloud(x, y) > 0.5 && contour(cloud, x, y, 6) && i % 2 === 0 ? 1 : 0;
      const ry = ridge(x);
      if (y >= ry && ry < hy - 2 && y < hy + h * 0.2) {
        if (y - ry < CELL) return 1;
        return contour(rock, x, y, 6) ? 1 : 0;
      }
      return band(y) !== band(y + CELL) && (i % 2 === 0 || y - hy < h * 0.08) ? 1 : 0;
    };
  };

/** The brand mark: a ring of dots, open in the middle. */
export const ring: FieldMaker = (w, h) => {
  const c = Math.min(w, h) / 2;
  const inner = c * (4.5 / 11);
  return (x, y) => {
    const d = Math.hypot(x - w / 2, y - h / 2); // x, y are dot centres
    return d >= inner && d <= c ? 1 : 0;
  };
};

/** Explore hero landscape and the "How it picks" illustration (stable references for DotCanvas). */
export const heroScene = scene({ sx: 0.55, sy: 0.46, r: 0.14, hy: 0.56, mx: 0.15, seed: 2, rays: 22 });
export const picksScene = scene({ sx: 0.3, sy: 0.6, r: 0.2, hy: 0.64, mx: 0.85, seed: 4, rays: 16 });
