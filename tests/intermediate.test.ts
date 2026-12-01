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
it('migrates older presets to the new paragraph rule defaults and drops their preview rate',()=>{
  const {avoidRivers,avoidShortEndings,preferPunctuation,...old}=DEFAULTS;
  const migrated=validateOptions({...old,zone:.3,previewUpdatesPerSecond:0});
  expect(migrated).toMatchObject({avoidRivers,avoidShortEndings,preferPunctuation,zone:.3});
  expect(migrated).not.toHaveProperty('previewUpdatesPerSecond');
  expect(validateOptions({...migrated,avoidRivers:false}).avoidRivers).toBe(false);
  expect(()=>validateOptions({...migrated,avoidRivers:null})).toThrow('Invalid avoidRivers');
});
