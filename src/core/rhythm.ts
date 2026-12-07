import type {LineMeasurement,OptimizerOptions} from '../shared/types';
import {METRIC_PROFILE} from './metric-profile';

type Phase = 'short-long' | 'long-short';
export type RhythmReading = Phase | 'pattern' | 'even';
export type RhythmCosts = [number, number, number];
export const initialRhythmCosts:RhythmCosts = [0,0,0];

export function target(options:OptimizerOptions,index:number,width:number,phase:RhythmReading='pattern'){
  if(phase==='even')return width*(1-options.zone);
  if(options.rhythm==='natural')return width;
  const rhythm=phase==='pattern'?options.rhythm:phase;
  const length=rhythm==='short-long'?index%2===0?'short':'long':
    rhythm==='long-short'?index%2===0?'long':'short':options.pattern[index%options.pattern.length];
  return width*(length==='short'?1-options.zone:length==='medium'?1-options.zone/2:1);
}

/** Root-mean-square miss from the requested edges, in percent of line measure. */
export function patternError(lines:LineMeasurement[],options:OptimizerOptions,selection:{begin:number;end:number}){
  let total=0,count=0;
  for(let start=0;start<lines.length;){
    let end=start,first=0,second=0;
    while(end<lines.length&&lines[end].paragraph===lines[start].paragraph){
      const line=lines[end],index=end-start;
      end++;
      if(line.begin<selection.begin||line.begin>=selection.end||(!options.includeFinal&&line.final&&line.breakKind!=='forced'))continue;
      if(!(line.available>0))return Infinity;
      const fill=line.width/line.available;
      first+=(fill-target(options,index,1,options.rhythm==='alternating'?'short-long':'pattern'))**2;
      if(options.rhythm==='alternating')second+=(fill-target(options,index,1,'long-short'))**2;
      count++;
    }
    total+=options.rhythm==='alternating'?Math.min(first,second):first;
    start=end;
  }
  return count?100*Math.sqrt(total/count):0;
}

export function rhythmResidual(line:LineMeasurement,previous:LineMeasurement|undefined,index:number,options:OptimizerOptions,reading:RhythmReading){
  const wanted=options.rhythm==='natural'?1:target(options,index,1,reading);
  if(options.anchorRhythm){
    return {target:wanted*line.available,error:line.width-wanted*line.available,measure:line.available};
  }
  if(!previous||(!options.includeFinal&&previous.final))return;
  const measure=Math.max(line.available,previous.available);
  const step=reading==='even'?0:wanted-target(options,index-1,1,reading);
  const edge=(row:LineMeasurement)=>row.x+row.width;
  const delta=(edge(line)-edge(previous))/measure;
  // A relative step can shift left or right, but its depth still has a useful range.
  const magnitude=Math.sign(step)*delta;
  const allowed=Math.max(.65*Math.abs(step),Math.min(1.1*Math.abs(step),magnitude));
  const targetWidth=edge(previous)+Math.sign(step)*allowed*measure-line.x;
  return {target:targetWidth,error:line.width-targetWidth,measure};
}

export function rhythmLineCost(line:LineMeasurement,previous:LineMeasurement|undefined,index:number,options:OptimizerOptions,reading:RhythmReading,profile=METRIC_PROFILE){
  if(!(line.available>0)||line.final&&!options.includeFinal)return 0;
  const scale=Math.max(.06,options.zone);
  const weights=profile.weights;
  const loss=(error:number,tolerance:number,linear=.18)=>{
    const miss=Math.abs(error),normalized=miss/scale;
    return linear*normalized+.25*normalized**2+.75*(Math.max(0,miss-tolerance)/scale)**2;
  };
  const residual=rhythmResidual(line,previous,index,options,reading);
  const stepError=residual&&residual.measure>0?residual.error/residual.measure:0;
  const fill=line.width/line.available;
  if(reading==='even'){
    const projection=Math.max(0,(fill-1+options.zone)/scale-.30);
    return options.strength*(weights.evenFallback+weights.evenStep*loss(stepError,Math.min(options.tolerance,.005))+
      weights.evenProjection*projection**2);
  }
  const targetError=fill-target(options,index,1,reading);
  const absoluteWeight=weights.rhythmTarget+(options.anchorRhythm?weights.rhythmStep:0);
  const edgeCost=absoluteWeight*loss(targetError,options.tolerance,options.anchorRhythm ? .60 : .18);
  const stepCost=options.anchorRhythm?0:weights.rhythmStep*loss(stepError,options.tolerance);
  return options.strength*(edgeCost+stepCost);
}

export function advanceRhythm(costs:RhythmCosts,line:LineMeasurement,previous:LineMeasurement|undefined,index:number,options:OptimizerOptions,profile=METRIC_PROFILE):RhythmCosts{
  if((line.final&&!options.includeFinal)||options.strength===0||options.rhythm==='natural'&&!options.anchorRhythm)return costs;
  const cost=(reading:RhythmReading)=>rhythmLineCost(line,previous,index,options,reading,profile);
  const first=options.rhythm==='alternating'?'short-long':'pattern';
  return [costs[0]+cost(first),costs[1]+(options.rhythm==='alternating'?cost('long-short'):0),costs[2]+(!options.anchorRhythm?cost('even'):0)];
}

export function rhythmReading(costs:RhythmCosts,options:OptimizerOptions):RhythmReading{
  const patterned=options.rhythm==='alternating'&&costs[1]<costs[0]?'long-short':options.rhythm==='alternating'?'short-long':'pattern';
  if(!options.anchorRhythm&&costs[2]<costs[patterned==='long-short'?1:0])return 'even';
  return patterned;
}

export function bestRhythmCost(costs:RhythmCosts,options:OptimizerOptions):number{
  const reading=rhythmReading(costs,options);
  return costs[reading==='even'?2:reading==='long-short'?1:0];
}
