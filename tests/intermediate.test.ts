import {expect,it} from 'vitest';
import {intermediatePublisher,previewLimiter} from '../src/core/intermediate';
import {DEFAULTS,validateOptions} from '../src/shared/options';
import type {Candidate} from '../src/shared/types';

it('caps preview messages at two per second and ignores worse or duplicate layouts',()=>{
  let time=0;const emitted:Candidate[]=[];
  const publish=intermediatePublisher(c=>emitted.push(c),()=>time);
  const candidate=(score:number,end:number)=>({score,lines:[{end,hyphen:false}]} as Candidate);
  publish(candidate(10,10));time=100;publish(candidate(8,20));time=499;publish(candidate(7,30));
  expect(emitted).toHaveLength(1);
  time=500;publish(candidate(6,40));time=1000;publish(candidate(7,50));publish(candidate(5,40));
  expect(emitted).toHaveLength(2);publish(candidate(4,60));expect(emitted).toHaveLength(3);
});
it('uses the selected update rate and supports final-results-only mode',()=>{
  let time=0;const emitted:Candidate[]=[];
  const publish=intermediatePublisher(c=>emitted.push(c),()=>time,10);
  const candidate=(score:number,end:number)=>({score,lines:[{end,hyphen:false}]} as Candidate);
  publish(candidate(10,10));time=99;publish(candidate(9,20));time=100;publish(candidate(8,30));
  expect(emitted).toHaveLength(2);
  const disabled=intermediatePublisher(c=>emitted.push(c),()=>time,0);
  disabled(candidate(1,40));time=100000;disabled(candidate(0,50));expect(emitted).toHaveLength(2);
  const allow=previewLimiter(1,()=>time);expect(allow()).toBe(true);time+=999;expect(allow()).toBe(false);time++;expect(allow()).toBe(true);
  expect(previewLimiter(0)()).toBe(false);
});
it('migrates older presets without changing their search settings and rejects invalid rates',()=>{
  const {previewUpdatesPerSecond,...old}=DEFAULTS;
  expect(validateOptions({...old,zone:.3})).toMatchObject({previewUpdatesPerSecond:2,zone:.3});
  for(const rate of [-1,31,NaN,1.5,null])expect(()=>validateOptions({...DEFAULTS,previewUpdatesPerSecond:rate})).toThrow('updates per second');
});
