// Basket covers: greyscale metaphor photos where only the torn collage strips
// become black dot-halftone bands. Reads public/covers/<id>.jpg (never modified)
// and writes public/covers/dots/<id>.jpg for every basket in data/baskets.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp, { type Sharp } from "sharp";
import type { BasketsFile } from "../src/data/schema.ts";

const ROOT = new URL("../", import.meta.url).pathname;
const W = 960;
const H = 540;
const PITCH = 11; // dot cell at 960 wide
const QUALITY = 88;

const raw = (img: Sharp) => img.raw().toBuffer({ resolveWithObject: true });

async function cover(src: string): Promise<Buffer> {
  const rgb = sharp(src).removeAlpha().toColourspace("srgb").resize(W, H, { fit: "cover", kernel: "lanczos3" });
  const { data: px } = await raw(rgb.clone());
  const n = W * H;

  // Collage strips are saturated; the photo is grey or sepia. HSV as PIL computes it (0..255).
  const lum = new Uint8Array(n);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 3];
    const g = px[i * 3 + 1];
    const b = px[i * 3 + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : ((max - min) * 255) / max;
    mask[i] = sat > 110 && max > 50 ? 255 : 0;
    lum[i] = Math.round((r * 299 + g * 587 + b * 114) / 1000); // ITU-R 601 luma, like PIL "L"
  }
  const single = { raw: { width: W, height: H, channels: 1 as const } };
  const { data: soft, info: mi } = await raw(sharp(mask, single).median(5).blur(0.6).toColourspace("b-w"));
  if (mi.channels !== 1) throw new Error(`unexpected mask raster ${mi.channels} channels`);
  for (let i = 0; i < n; i++) mask[i] = soft[i] > 128 ? 255 : 0;

  // Photo: greyscale with contrast 1.15 around the mean (PIL ImageEnhance.Contrast).
  let sum = 0;
  for (let i = 0; i < n; i++) sum += lum[i];
  const mean = Math.round(sum / n);
  const photo = new Uint8Array(n);
  for (let i = 0; i < n; i++) photo[i] = Math.max(0, Math.min(255, Math.round(mean + 1.15 * (lum[i] - mean))));

  // Strips: white paper with near-black dots sized by the photo underneath (box-averaged per cell).
  const cols = Math.floor(W / PITCH) + 1;
  const rows = Math.floor(H / PITCH) + 1;
  const sx = W / cols;
  const sy = H / rows;
  const dots: string[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let acc = 0;
      let cnt = 0;
      for (let y = Math.floor(j * sy); y < Math.min(H, Math.ceil((j + 1) * sy)); y++)
        for (let x = Math.floor(i * sx); x < Math.min(W, Math.ceil((i + 1) * sx)); x++) {
          acc += lum[y * W + x];
          cnt++;
        }
      const dark = 1 - acc / cnt / 255;
      const r = PITCH * (0.16 + 0.3 * dark ** 0.7);
      dots.push(`<circle cx="${((i + 0.5) * PITCH).toFixed(2)}" cy="${((j + 0.5) * PITCH).toFixed(2)}" r="${r.toFixed(3)}"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/><g fill="rgb(10,10,10)">${dots.join("")}</g></svg>`;
  const { data: band, info } = await raw(sharp(Buffer.from(svg)).flatten({ background: "#fff" }).greyscale().toColourspace("b-w"));
  if (info.channels !== 1 || info.width !== W) throw new Error(`unexpected halftone raster ${info.width}x${info.height}x${info.channels}`);

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = mask[i] ? band[i] : photo[i];
  return sharp(out, single).toColourspace("b-w").jpeg({ quality: QUALITY }).toBuffer();
}

const bf: BasketsFile = JSON.parse(readFileSync(join(ROOT, "data/baskets.json"), "utf8"));
const outDir = join(ROOT, "public/covers/dots");
mkdirSync(outDir, { recursive: true });
let made = 0;
for (const { id } of bf.baskets) {
  const src = join(ROOT, "public/covers", `${id}.jpg`);
  if (!existsSync(src)) {
    console.warn(`skip ${id}: no public/covers/${id}.jpg`);
    continue;
  }
  writeFileSync(join(outDir, `${id}.jpg`), await cover(src));
  made++;
  console.log(`covers/dots/${id}.jpg`);
}
console.log(`${made} of ${bf.baskets.length} covers written`);
