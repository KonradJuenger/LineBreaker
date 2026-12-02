import {expect,it} from 'vitest';
import {groupImplicitCandidates,implicitGroup,implicitSettings,selectImplicitCandidates} from '../src/core/implicit-search';
import {DEFAULTS} from '../src/shared/options';
import type {Candidate,LineMeasurement,OptimizerOptions} from '../src/shared/types';

it('keeps intent fixed while exploring individual changes and combinations',()=>{
  const intent:OptimizerOptions={...DEFAULTS,rhythm:'custom',zone:.24,pattern:['short','medium','long'],
    language:'de',explicitBreaks:true,forbidden:['Beispiel'],tracking:{enabled:true,min:-20,max:20}};
  const plans=implicitSettings(intent,true);
  expect(plans.every(plan=>plan.rhythm===intent.rhythm&&plan.zone===intent.zone)).toBe(true);
  expect(plans.map(plan=>plan.pattern)).toEqual(plans.map(()=>intent.pattern));
  expect(plans[0]).toMatchObject({tracking:DEFAULTS.tracking,hyphenate:false,preserveLineCount:false});
  expect(plans.every(plan=>plan.language==='auto'&&!plan.explicitBreaks&&!plan.forbidden.length)).toBe(true);
  for(const key of ['tracking','widthScale'] as const)expect(plans.some(plan=>plan[key].enabled)).toBe(true);
  expect(plans).toContainEqual(expect.objectContaining({includeFinal:true,hyphenate:false,tracking:expect.objectContaining({enabled:true})}));
  expect(plans.some(plan=>plan.preserveLineCount)).toBe(true);
  expect(implicitSettings(intent,false).every(plan=>!plan.preserveLineCount)).toBe(true);
  const groups=plans.map(implicitGroup).sort((a,b)=>a.order-b.order);
  expect(new Set(groups.map(group=>group.key)).size).toBe(10);
  for(const plan of plans.filter(plan=>!plan.hyphenate)){
    const sameTypography=plans.filter(other=>other.hyphenate&&
      (['tracking','widthScale'] as const).every(axis=>JSON.stringify(other[axis])===JSON.stringify(plan[axis])));
    expect(sameTypography).toContainEqual(expect.objectContaining({maxHyphensPerParagraph:2,maxHyphens:1,minPrefix:4,minSuffix:4}));
    expect(sameTypography.some(other=>other.maxHyphensPerParagraph===undefined&&other.maxHyphens===null)).toBe(true);
  }
  expect(groups[0].name).toBe('Line breaks only');
  expect(groups.at(-1)).toMatchObject({name:'Hyphenation + Tracking + Glyph width',wider:true});
});

it('preserves comparable results for each allowed rule set',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const tracking={...options.tracking,enabled:true};
  const a={id:'break-only',options,score:1,changes:0,lines:[{begin:0,end:10,tracking:0,widthScale:1,hyphen:false}]} as Candidate;
  const b={...a,id:'tracking-allowed',options:{...options,tracking}};
  const c={...b,id:'tracking-used',options:{...b.options,anchorRhythm:true},score:2,changes:1,lines:[{...a.lines[0],tracking:2.4}]};
  expect(groupImplicitCandidates([a,b,c],{begin:0,end:10}).map(candidate=>candidate.id)).toEqual([a.id,b.id,c.id]);
});

it('applies the same selection rules to the fourth slot',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const candidates=Array.from({length:5},(_,i)=>({id:String(i),options:{...options,anchorRhythm:i===4},score:i,searchPass:i,
    changes:0,lines:[{begin:0,end:i+1,hyphen:false}]} as Candidate));
  expect(groupImplicitCandidates(candidates,{begin:0,end:10})).toEqual(candidates.slice(0,4));
});

it('offers distinct layouts from different passes before filling remaining slots',()=>{
  const create=(id:string,ends:number[],score:number,searchPass:number)=>({
    id,score,searchPass,changes:0,lines:ends.map((end,i)=>({begin:i?ends[i-1]:0,end,hyphen:false} as LineMeasurement)),
  } as Candidate);
  const best=create('best',[40,100],1,0);
  const duplicate=create('duplicate',[40,100],1.2,1);
  const samePass=create('same-pass',[45,100],1.1,0);
  const anotherPass=create('another-pass',[55,100],2,2);
  expect(selectImplicitCandidates([samePass,anotherPass,duplicate,best],3,{begin:0,end:100}).map(c=>c.id))
    .toEqual(['best','another-pass','same-pass']);
});
