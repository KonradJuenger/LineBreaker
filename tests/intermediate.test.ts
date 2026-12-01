import {expect,it} from 'vitest';
import {previewLimiter} from '../src/core/intermediate';
import {DEFAULTS,validateOptions} from '../src/shared/options';
it('limits updates to the selected rate and can disable them',()=>{
  let time=0;
  const allow=previewLimiter(10,()=>time);
  expect(allow()).toBe(true);
  time=99;expect(allow()).toBe(false);
  time=100;expect(allow()).toBe(true);
  expect(previewLimiter(0)()).toBe(false);
});
it('migrates older presets without changing their search settings and rejects invalid rates',()=>{
  const {previewUpdatesPerSecond,...old}=DEFAULTS;
  expect(validateOptions({...old,zone:.3})).toMatchObject({previewUpdatesPerSecond:12,zone:.3});
  for(const rate of [-1,31,NaN,1.5,null])expect(()=>validateOptions({...DEFAULTS,previewUpdatesPerSecond:rate})).toThrow('updates per second');
});
