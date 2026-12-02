import type {DocumentSnapshot, FontBinding} from '../shared/types';
import {measureWordGaps} from '../core/typography';
import {makeMeasure} from './shaping';

export async function fitCapturedGaps(snapshot:DocumentSnapshot,bindings:FontBinding[]){
  if(!snapshot.originalLines||snapshot.glyphs.some(glyph=>!bindings.some(binding=>binding.postscript===glyph.postscript)))return;
  const engine=await makeMeasure(snapshot,bindings);
  try{
    snapshot.originalLines=snapshot.originalLines.map(line=>{
      const estimate=engine.measure(line.begin,line.end,line.hyphen,line);
      if(!(estimate>0))return line;
      const factor=line.width/estimate;
      const wordGaps=measureWordGaps({...line,width:estimate},snapshot.text,engine.measure)
        .map(gap=>({left:gap.left*factor,right:gap.right*factor}));
      return {...line,wordGaps,gapSource:'fitted estimate'};
    });
  }finally{engine.dispose();}
}
