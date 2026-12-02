import type {LineMeasurement,OptimizerOptions} from '../shared/types';

type Phase = 'short-long' | 'long-short';
export type RhythmReading = Phase | 'pattern' | 'even';
export type RhythmCosts = [number, number, number];
export const initialRhythmCosts:RhythmCosts = [0,0,0];

export function target(options:OptimizerOptions,index:number,width:number,phase:RhythmReading='pattern'){
  if(phase==='even')return width*(1-options.zone);
  const rhythm=phase==='pattern'?options.rhythm:phase;
  const length=rhythm==='short-long'?index%2===0?'short':'long':
    rhythm==='long-short'?index%2===0?'long':'short':options.pattern[index%options.pattern.length];
  return width*(length==='short'?1-options.zone:length==='medium'?1-options.zone/2:1);
}

export function rhythmResidual(line:LineMeasurement,previous:LineMeasurement|undefined,index:number,options:OptimizerOptions,reading:RhythmReading){
  const wanted=options.rhythm==='natural'?1:target(options,index,1,reading);
  if(options.anchorRhythm){
    return {target:wanted*line.available,error:line.width-wanted*line.available,measure:line.available};
  }
  if(!previous||(!options.includeFinal&&previous.final))return;
  const measure=Math.max(line.available,previous.available);
  const step=reading==='even'?0:(wanted-target(options,index-1,1,reading))*.65;
  const edge=(row:LineMeasurement)=>row.x+row.width;
  const delta=(edge(line)-edge(previous))/measure;
  if(step!==0&&Math.sign(delta)===Math.sign(step)&&Math.abs(delta)>=Math.abs(step)){
    return {target:line.width,error:0,measure};
  }
  const targetWidth=edge(previous)+step*measure-line.x;
  return {target:targetWidth,error:line.width-targetWidth,measure};
}

export function advanceRhythm(costs:RhythmCosts,line:LineMeasurement,previous:LineMeasurement|undefined,index:number,options:OptimizerOptions):RhythmCosts{
  if((line.final&&!options.includeFinal)||options.strength===0||options.rhythm==='natural'&&!options.anchorRhythm)return costs;
  const cost=(reading:RhythmReading)=>{
    const residual=rhythmResidual(line,previous,index,options,reading);
    if(!residual)return 0;
    const error=Math.abs(residual.error)/residual.measure;
    if(options.anchorRhythm){
      return options.strength*(90*error+500*Math.max(0,error-options.tolerance)**2);
    }
    const tolerance=reading==='even'?Math.min(options.tolerance,.005):options.tolerance;
    return options.strength*(500*Math.max(0,error-tolerance)**2+(reading==='even'?.12:0));
  };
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
