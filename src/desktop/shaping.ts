import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { DocumentSnapshot, FontBinding } from '../shared/types';
import type { Measure } from '../core/search';
const require = createRequire(__filename);
export async function makeMeasure(snapshot: DocumentSnapshot, bindings: FontBinding[]): Promise<{ measure: Measure; dispose(): void }> {
  const hb = await require('harfbuzzjs');
  const fonts = new Map<string, { font: any; face: any; blob: any }>();
  for (const style of snapshot.glyphs) {
    if (fonts.has(style.postscript)) continue;
    const binding = bindings.find(b => b.postscript === style.postscript);
    if (!binding) throw new Error(`Font file required: ${style.postscript}. Use Add font to select the exact font.`);
    const bytes = readFileSync(binding.path);
    const blob = hb.createBlob(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const face = hb.createFace(blob, binding.index); const font = hb.createFont(face);
    fonts.set(style.postscript, { blob, face, font });
  }
  // Shaping is independent of the tracking/size/width adjustments below.
  // Keep the intrinsic width and tracking contribution, rather than shaping
  // the same fragment again for every combination of search settings.
  const cache = new Map<string, {width:number;tracking:number}>();
  return { measure(begin, end, hyphen, adjustment) {
    const key = `${begin}:${end}:${hyphen?1:0}`;
    const cached=cache.get(key);
    if(cached)return (cached.width+adjustment.tracking*cached.tracking)*adjustment.fontScale*adjustment.widthScale;
    let width = 0,tracking=0;
    for (const style of snapshot.glyphs.filter(g => g.begin < end && g.end > begin)) {
      const text = snapshot.text.slice(Math.max(begin, style.begin), Math.min(end, style.end)).replaceAll('\u00ad', '') + (hyphen && style.end >= end ? '-' : '');
      // An applied discretionary hyphen can occupy its own attribute run.
      // HarfBuzz serializes an empty buffer as an empty string, not JSON.
      if (!text.length) continue;
      const { font, face } = fonts.get(style.postscript)!;
      const buffer = hb.createBuffer();
      try {
        buffer.addText(text); buffer.guessSegmentProperties(); hb.shape(font, buffer);
        const glyphs = buffer.json();
        if (glyphs.some((g: any) => g.g === 0)) throw new Error(`Missing glyph in ${style.postscript}; font fallback is not supported.`);
        const spaces=Math.max(0,[...text].length-1);
        width += (glyphs.reduce((sum: number, g: any) => sum + g.ax, 0) / face.upem * style.size + spaces*style.tracking/1000*style.size)*style.scaleX;
        tracking+=spaces/1000*style.size*style.scaleX;
      } finally { buffer.destroy(); }
    }
    cache.set(key,{width,tracking});return (width+adjustment.tracking*tracking)*adjustment.fontScale*adjustment.widthScale;
  }, dispose() { for (const f of fonts.values()) { f.font.destroy(); f.face.destroy(); f.blob.destroy(); } } };
}
