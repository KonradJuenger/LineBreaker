import type {OptimizerOptions} from '../shared/types';

export type RhythmReading = 'short-long' | 'long-short' | 'pattern';
// Cost and signed residual sum for both phases, followed by the number of scored lines.
export type RhythmCosts = [number, number, number, number, number];
export const initialRhythmCosts:RhythmCosts = [0,0,0,0,0];

export function target(options:OptimizerOptions,index:number,width:number,phase:RhythmReading='pattern'){
  if(options.rhythm==='natural')return width;
  const rhythm=phase==='pattern'?options.rhythm:phase;
  const length=rhythm==='short-long'?index%2===0?'short':'long':
    rhythm==='long-short'?index%2===0?'long':'short':options.pattern[index%options.pattern.length];
  return width*(length==='short'?1-options.zone:length==='medium'?1-options.zone/2:1);
}
