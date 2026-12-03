import type {CSSProperties} from 'react';
import type {DocumentSnapshot, GlyphStyle, LineMeasurement} from '../shared/types';

export const previewScale=1.25;
export const wordBlockHeightEm=.8;

export function needsDarkPaper(snapshot:DocumentSnapshot){
  let visible=0,light=0;
  for(const {begin,end,color} of snapshot.glyphs){
    if(color?.alpha===0)continue;
    const count=snapshot.text.slice(begin,end).replace(/[\s\u00ad]/gu,'').length;
    visible+=count;
    if(color&&299*color.r+587*color.g+114*color.b>245_000)light+=count;
  }
  return light>visible/2;
}

const weights:[RegExp,number][]=[
  [/extrablack|ultrablack/,950], [/black|heavy/,900], [/extrabold|ultrabold/,800],
  [/semibold|demibold|demi/,600], [/bold/,700], [/medium/,500],
  [/extralight|ultralight/,200], [/light/,300], [/thin|hairline/,100],
];

function typography(glyph:GlyphStyle|undefined,line?:LineMeasurement):CSSProperties{
  const traits=((glyph?.style??'')+' '+(glyph?.postscript.split('-').slice(1).join('-')??'')).toLowerCase().replace(/[\s_-]+/g,'');
  const size=(glyph?.size??12)*previewScale;
  const color=glyph?.color;
  return {
    '--glyph-color':color&&`rgb(${color.r} ${color.g} ${color.b} / ${color.alpha/255})`,
    fontFamily:glyph?.family,
    fontWeight:weights.find(([pattern])=>pattern.test(traits))?.[1]??400,
    fontStyle:traits.includes('oblique')?'oblique':traits.includes('italic')?'italic':'normal',
    fontSize:size,
    letterSpacing:((glyph?.tracking??0)+(line?.tracking??0))/1000+'em',
  } as CSSProperties;
}

/** Slice the source before removing discretionaries so glyph ranges stay aligned. */
export function specimenTokens(snapshot:DocumentSnapshot,line?:LineMeasurement){
  const begin=line?.begin??0,end=line?.end??snapshot.text.length;
  const glyphs=snapshot.glyphs.filter(glyph=>glyph.begin<end&&glyph.end>begin);
  const tokens=[...snapshot.text.slice(begin,end).matchAll(/\s+|\S+/gu)];
  let styleIndex=0;
  const glyphAt=(offset:number)=>{
    while(styleIndex<glyphs.length&&glyphs[styleIndex].end<=offset)styleIndex++;
    const glyph=glyphs[styleIndex];
    return glyph&&glyph.begin<=offset?glyph:undefined;
  };
  return tokens.flatMap(({0:token,index},i)=>{
    const start=begin+index,stop=start+token.length;
    const parts=[];
    for(let offset=start;offset<stop;){
      const glyph=glyphAt(offset);
      const next=Math.min(stop,glyph?.end??glyphs[styleIndex]?.begin??stop);
      const text=snapshot.text.slice(offset,next).replaceAll('\u00ad','');
      if(text)parts.push({text,style:typography(glyph,line)});
      offset=next;
    }
    if(line?.hyphen&&i===tokens.length-1){
      const last=parts.at(-1);
      if(last)last.text+='-';
      else parts.push({text:'-',style:typography(glyphAt(stop-1),line)});
    }
    return parts.length?[{start,parts,word:!/\s/u.test(token)}]:[];
  });
}
