import { expect,it } from 'vitest';
import { layoutKey,selectDiverseCandidates } from '../src/core/diversity';
import type { Candidate,LineMeasurement } from '../src/shared/types';
const candidate=(id:string,ends:number[],score:number,tracking=0)=>({id,score,lines:ends.map((end,i)=>({begin:i?ends[i-1]:0,end,hyphen:false,final:i===ends.length-1,tracking} as LineMeasurement))} as Candidate);
it('does not present tracking-only copies as separate variants',()=>{
  const input=[candidate('best',[20,40,60,80,100],1),candidate('copy',[20,40,60,80,100],2,10)];expect(selectDiverseCandidates(input)).toHaveLength(1);
});
it('selects genuinely different breaks ahead of near-identical alternatives',()=>{
  const input=[candidate('best',[20,40,60,80,100],1),candidate('near',[20,40,60,81,100],1.1),candidate('different',[25,45,65,85,100],2),candidate('third',[30,60,90,100],3)];
  const selected=selectDiverseCandidates(input);expect(selected.map(c=>c.id)).toEqual(expect.arrayContaining(['best','different','third']));expect(new Set(selected.map(c=>layoutKey(c))).size).toBe(3);
});
