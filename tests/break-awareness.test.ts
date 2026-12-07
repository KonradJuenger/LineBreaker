import {describe,expect,it} from 'vitest';
import {breakHints,languageBreakCost,missedBreaks} from '../src/core/break-awareness';
import {DEFAULTS,validateOptions} from '../src/shared/options';
import type {LineMeasurement} from '../src/shared/types';

describe('local reading preferences',()=>{
  it('distinguishes abbreviations and units from clause and sentence endings',()=>{
    const text='Dr. Neumann wartet 14 Stunden. Als es regnet, geht sie.';
    const hints=breakHints({text},'de');
    expect(hints.get(3)?.keep).toBeGreaterThan(0);
    expect(hints.get(text.indexOf(' Stunden'))?.keep).toBeGreaterThan(0);
    expect(hints.get(text.indexOf(' Als'))?.prefer).toBe(.31);
    expect(hints.get(text.indexOf(' geht'))?.prefer).toBe(.26);
    const english='Dr. Martin waited until the storm passed. If it returns, call me.';
    const en=breakHints({text:english},'en-us');
    expect(en.get(3)?.prefer).toBe(0);
    expect(en.get(english.indexOf(' call'))?.prefer).toBe(.26);
  });

  it('marks a preferred break only when the replacement fits both lines',()=>{
    const text='When the rain eased, I crossed the quiet yard.';
    const split=text.indexOf(' crossed');
    const available=26;
    const line=(begin:number,end:number,y:number,final:boolean):LineMeasurement=>{
      return {begin,end,next:end+1,paragraph:0,y,final,text:text.slice(begin,end),width:end-begin,
        available,x:0,height:14,hyphen:false,tracking:0,widthScale:1};
    };
    const lines=[line(0,split,0,false),line(split+1,text.length,14,true)];
    expect(missedBreaks(lines,{text},DEFAULTS,(begin,end)=>begin===0?end:2*(end-begin)).size).toBe(0);
    const regular=[{...lines[0],available:30,width:21},{...lines[1],available:30}];
    const match=missedBreaks(regular,{text},DEFAULTS,(begin,end)=>end-begin);
    expect(match.get(0)?.hint.offset).toBe(text.indexOf(' I'));
    expect(missedBreaks([{...regular[0],breakKind:'forced'},regular[1]],{text},DEFAULTS,(begin,end)=>end-begin).size).toBe(0);
    const hint=match.get(0)!.hint;
    expect(languageBreakCost(regular[0],hint)).toBe(0);
    expect(languageBreakCost({...regular[0],width:29},hint)).toBeLessThan(0);
  });

  it('defaults older saved settings to off and validates the three levels',()=>{
    expect(validateOptions({...DEFAULTS,languageAwareness:undefined}).languageAwareness).toBe(0);
    expect(validateOptions({...DEFAULTS,languageAwareness:2}).languageAwareness).toBe(2);
    expect(()=>validateOptions({...DEFAULTS,languageAwareness:3})).toThrow('language awareness');
  });
});
