import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { Adjustment, DocumentSnapshot, FontBinding } from '../shared/types';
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
  type Metrics={width:number;tracking:number};
  const cache = new Map<string, Metrics>();
  const buffer=hb.createBuffer();
  function shape(begin:number,end:number,hyphen:boolean):Metrics{
    const key = `${begin}:${end}:${hyphen?1:0}`;
    const cached=cache.get(key);
    if(cached)return cached;
    let width = 0,tracking=0;
    for (const style of snapshot.glyphs.filter(g => g.begin < end && g.end > begin)) {
      const text = snapshot.text.slice(Math.max(begin, style.begin), Math.min(end, style.end)).replaceAll('\u00ad', '') + (hyphen && style.end >= end ? '-' : '');
      // An applied discretionary hyphen can occupy its own attribute run.
      if (!text.length) continue;
      const { font, face } = fonts.get(style.postscript)!;
      buffer.reset();
      buffer.addText(text); buffer.guessSegmentProperties(); hb.shape(font, buffer);
      const glyphs = buffer.getGlyphInfos() as {codepoint:number}[];
      if (glyphs.some(glyph=>glyph.codepoint===0)) throw new Error(`Missing glyph in ${style.postscript}; font fallback is not supported.`);
      const positions=buffer.getGlyphPositions() as {x_advance:number}[];
      const advance=positions.reduce((sum,glyph)=>sum+glyph.x_advance,0);
      const spaces=Math.max(0,[...text].length-1);
      width += (advance / face.upem * style.size + spaces*style.tracking/1000*style.size)*style.scaleX;
      tracking+=spaces/1000*style.size*style.scaleX;
    }
    const metrics={width,tracking};
    cache.set(key,metrics);
    return metrics;
  }
  function adjustedWidth(metrics:Metrics,adjustment:Adjustment){
    return (metrics.width+adjustment.tracking*metrics.tracking)*adjustment.fontScale*adjustment.widthScale;
  }
  const measure:Measure=(begin,end,hyphen,adjustment)=>adjustedWidth(shape(begin,end,hyphen),adjustment);
  measure.widths=(begin,end,hyphen,adjustments)=>{
    const metrics=shape(begin,end,hyphen);
    return adjustments.map(adjustment=>adjustedWidth(metrics,adjustment));
  };
  return {measure,dispose(){
    buffer.destroy();
    for(const f of fonts.values()){f.font.destroy();f.face.destroy();f.blob.destroy();}
  }};
}
