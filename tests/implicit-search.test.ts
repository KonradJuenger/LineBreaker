import {expect,it} from 'vitest';
import {candidateGroup,geometryVariants,groupImplicitCandidates,IMPLICIT_HYPHEN_BUDGETS,implicitGroup,implicitSettings,selectImplicitCandidates,selectScenarioCandidates,showsHyphenBudget,uniqueGraphLayouts} from '../src/core/implicit-search';
import {DEFAULTS} from '../src/shared/options';
import type {Candidate,DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../src/shared/types';

it('samples intermediate and maximum depth changes and soft limits while bounding the measure',()=>{
  const snapshot={frame:{width:250},frames:[{width:125},{width:250}],paragraphs:[{begin:0,end:10,left:5,right:10,first:10}],
    selection:{begin:0,end:10}} as DocumentSnapshot;
  const variants=geometryVariants(snapshot,.15);
  expect([...new Set(variants.map(v=>v.zone))]).toEqual([.15,.125,.175,.1,.2]);
  expect([...new Set(variants.map(v=>v.measureInset))]).toEqual([0,2,4]);
  expect(variants).toHaveLength(21);
  for(const inset of [0,2,4]){
    expect(variants.filter(v=>v.measureInset===inset&&v.zoneSlack).map(v=>[v.zone,v.zoneSlack])).toEqual([[.15,.025],[.15,.05]]);
  }
  expect(geometryVariants({...snapshot,selection:{begin:1,end:10}},.15).every(v=>v.measureInset===0)).toBe(true);
});

it('reserves both Flatterzone levels in a budget-independent row before hyphenation',()=>{
  const plans=implicitSettings(DEFAULTS);
  const create=(id:string,level:1|2,visual:number,options=DEFAULTS)=>({
    id,zoneFreedom:level,referenceZone:.15,options:{...options,zone:level===1?.175:.2},
    score:visual,changes:0,status:'estimated',lines:[{begin:0,end:10,next:11,y:0,tracking:0,widthScale:1,hyphen:false}],
    comparison:{visual,reading:0,hyphens:0,tracking:0,scaling:0}
  } as Candidate);
  const hybrid=create('hyphenated',1,1);
  hybrid.lines[0].hyphen=true;
  hybrid.comparison={visual:1,reading:1,hyphens:1,tracking:0,scaling:0};
  const narrowed={...create('narrowed',2,1.5),measureInset:2};
  const duplicate=create('same-wrap-with-soft-limits',1,6);
  duplicate.options={...duplicate.options,zone:.15,zoneSlack:.025};
  const grouped=groupImplicitCandidates([create('intermediate',1,5),create('maximum',2,2),hybrid,narrowed,duplicate],{begin:0,end:11},plans,true);
  const row=grouped.filter(c=>c.freedomRow);
  expect(row.map(c=>[c.id,c.options.zone,c.zoneFreedom])).toEqual([['maximum',.2,2],['intermediate',.175,1]]);
  expect(row.every(c=>!c.options.hyphenate&&!c.options.tracking.enabled&&!c.options.widthScale.enabled)).toBe(true);
  expect(candidateGroup(row[0]).order).toBeGreaterThan(implicitGroup(plans[0]).order);
  expect(candidateGroup(row[0]).order).toBeLessThan(implicitGroup(plans[1]).order);
  expect(grouped.find(c=>c.id==='hyphenated'&&!c.graphOnly)).toMatchObject({zoneFreedom:1,options:{hyphenate:true,zone:.175}});
});

it('keeps intent fixed while exploring individual changes and combinations',()=>{
  const intent:OptimizerOptions={...DEFAULTS,rhythm:'custom',zone:.24,pattern:['short','medium','long'],
    language:'de',explicitBreaks:true,forbidden:['Beispiel'],tracking:{enabled:true,min:-20,max:20}};
  const plans=implicitSettings(intent);
  expect(plans.every(plan=>plan.rhythm===intent.rhythm&&plan.zone===intent.zone)).toBe(true);
  expect(plans.map(plan=>plan.pattern)).toEqual(plans.map(()=>intent.pattern));
  expect(plans[0]).toMatchObject({tracking:DEFAULTS.tracking,hyphenate:false,preserveLineCount:false});
  expect(plans.every(plan=>plan.language==='auto'&&!plan.explicitBreaks&&!plan.forbidden.length)).toBe(true);
  for(const key of ['tracking','widthScale'] as const)expect(plans.some(plan=>plan[key].enabled)).toBe(true);
  const policy=({hyphenate,tracking,widthScale,maxHyphensPerParagraph,...settings}:OptimizerOptions)=>settings;
  expect(plans.map(policy)).toEqual(plans.map(()=>policy(plans[0])));
  const groups=plans.map(implicitGroup).sort((a,b)=>a.order-b.order);
  expect(plans).toHaveLength(20);
  expect(new Set(groups.map(group=>group.key)).size).toBe(20);
  for(const budget of IMPLICIT_HYPHEN_BUDGETS)expect(plans.filter(plan=>showsHyphenBudget(plan,budget))).toHaveLength(8);
  expect(plans.every(plan=>!plan.widthScale.enabled||plan.tracking.enabled)).toBe(true);
  for(const plan of plans.filter(plan=>!plan.hyphenate)){
    const sameTypography=plans.filter(other=>other.hyphenate&&
      (['tracking','widthScale'] as const).every(axis=>JSON.stringify(other[axis])===JSON.stringify(plan[axis])));
    expect(sameTypography).toEqual(IMPLICIT_HYPHEN_BUDGETS.map(maxHyphensPerParagraph=>({...plan,hyphenate:true,maxHyphensPerParagraph})));
  }
  expect(groups[0].name).toBe('Line breaks only');
  expect(groups.at(-1)).toMatchObject({name:'Hyphenation + Tracking + Glyph width',wider:true});
});

it('shares pooled layouts only when every paragraph meets the destination budget',()=>{
  const source=(id:string,paragraphs:number[],score:number)=>({id,options:DEFAULTS,score,changes:2,
    lines:paragraphs.map((paragraph,i)=>({begin:i*10,end:i*10+score,tracking:0,widthScale:1,hyphen:true,paragraph}))} as Candidate);
  const bothInOne=source('one paragraph',[0,0],1),oneInEach=source('two paragraphs',[0,1],2);
  const plans=[1,2].map(maxHyphensPerParagraph=>({...DEFAULTS,maxHyphensPerParagraph}));
  const result=groupImplicitCandidates([bothInOne,oneInEach],{begin:0,end:100},plans);
  expect(result.filter(c=>c.options.maxHyphensPerParagraph===1).map(c=>c.id)).toEqual([oneInEach.id]);
  expect(result.filter(c=>c.options.maxHyphensPerParagraph===2).map(c=>c.id)).toEqual([bothInOne.id,oneInEach.id]);
});

it('shares feasible layouts between permission rows and excludes tracking when disabled',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const tracking={...options.tracking,enabled:true};
  const a={id:'break-only',options,score:1,changes:0,lines:[{begin:0,end:10,tracking:0,widthScale:1,hyphen:false}]} as Candidate;
  const tracked={...options,tracking};
  const b={...a,id:'tracking-used',options:tracked,score:.8,changes:1,lines:[{...a.lines[0],end:9,tracking:2.4}]};
  const result=groupImplicitCandidates([a,b],{begin:0,end:10},[options,tracked]);
  expect(result.filter(c=>!c.options.tracking.enabled).map(c=>c.id)).toEqual([a.id]);
  expect(result.filter(c=>c.options.tracking.enabled).map(c=>c.id)).toEqual([b.id,a.id]);
});

it('allows depth changes and soft limits in typography rows at the captured measure',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const tracked={...options,tracking:{enabled:true,min:-6,max:6}};
  const hyphenated={...options,hyphenate:true,maxHyphensPerParagraph:1};
  const combined={...tracked,hyphenate:true,maxHyphensPerParagraph:1};
  const line={begin:0,end:10,paragraph:0,tracking:0,widthScale:1,hyphen:false} as LineMeasurement;
  const base={id:'base',options,referenceZone:options.zone,score:5,changes:0,lines:[line]} as Candidate;
  const depth:Candidate={...base,id:'depth',score:2,zoneFreedom:1,options:{...tracked,zone:.175},
    lines:[{...line,end:9,tracking:2}]};
  const soft:Candidate={...base,id:'soft',score:1,zoneFreedom:2,options:{...hyphenated,zoneSlack:.05},
    lines:[{...line,end:8,hyphen:true}]};
  const narrowed={...depth,id:'narrowed',score:0,measureInset:4};
  const result=groupImplicitCandidates([base,depth,soft,narrowed],{begin:0,end:10},[options,tracked,hyphenated,combined]);
  const row=(plan:OptimizerOptions)=>result.filter(entry=>candidateGroup(entry).key===implicitGroup(plan).key);
  expect(row(options)).toEqual([base]);
  expect(row(tracked).map(candidate=>candidate.id)).toEqual(['depth','base']);
  expect(row(hyphenated).map(candidate=>candidate.id)).toEqual(['soft','base']);
  expect(row(combined)).toMatchObject([
    {id:'soft',options:{zone:.15,zoneSlack:.05}},
    {id:'depth',options:{zone:.175},referenceZone:.15},
    {id:'base',options:{zone:.15}},
  ]);
});

it('applies the same selection rules to the fourth slot',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const candidates=Array.from({length:5},(_,i)=>({id:String(i),options:{...options,anchorRhythm:i===4},score:i,searchPass:i,
    changes:0,lines:[{begin:0,end:i+1,hyphen:false,tracking:0,widthScale:1}]} as Candidate));
  expect(groupImplicitCandidates(candidates,{begin:0,end:10},[options])).toEqual(candidates.slice(0,4));
});

it('retains four additional distinct wraps for Graph without changing the Grid slots',()=>{
  const options={...DEFAULTS,hyphenate:false};
  const candidates=Array.from({length:10},(_,i)=>({id:String(i),options,score:i,changes:0,
    lines:[{begin:0,end:i+1,hyphen:false,tracking:0,widthScale:1}]} as Candidate));
  const scope={begin:0,end:10};
  const graph=groupImplicitCandidates([...candidates,{...candidates[4],id:'duplicate'}],scope,[options],true);
  expect(graph.filter(candidate=>!candidate.graphOnly)).toEqual(groupImplicitCandidates(candidates,scope,[options]));
  expect(graph.filter(candidate=>candidate.graphOnly).map(candidate=>candidate.id)).toEqual(['4','5','6','7']);
});

it('plots one representative for equivalent results while retaining changes to typography and frame placement',()=>{
  const line={begin:0,end:10,next:11,y:0,hyphen:false,tracking:0,widthScale:1} as LineMeasurement;
  const strict:Candidate={id:'strict',options:{...DEFAULTS,hyphenate:false},score:5,changes:0,status:'estimated',
    lines:[line],comparison:{reading:0,visual:5,hyphens:0,tracking:0,scaling:0}};
  const wide={...strict,id:'wide',score:4,options:{...DEFAULTS,tracking:{enabled:true,min:-10,max:10}}};
  const refined={...strict,id:'strict+',score:3,refinement:{originalId:'strict',stage:1,discounts:['line count']}} as Candidate;
  const verified={...wide,id:'verified',status:'verified',lines:[{...line,y:.2,width:95}]} as Candidate;
  const tracked={...wide,id:'tracked',lines:[{...line,tracking:2}]};
  const moved={...strict,id:'moved',lines:[{...line,y:120}]};
  const rejected={...strict,id:'rejected',status:'rejected'} as Candidate;
  const frames=[0,120].map(top=>({nodeId:String(top),top,begin:0,width:100,height:100}));
  const unique=(candidates:Candidate[])=>[...uniqueGraphLayouts(candidates.map(candidate=>({candidate})),frames).values()].map(entry=>entry.candidate.id);
  expect(unique([wide,refined,tracked,moved,verified,strict,rejected])).toEqual(['strict','tracked','moved']);
  expect(unique([wide,{...strict,comparison:{...strict.comparison!,reading:1}}])).toEqual(['wide']);
});

it('keeps an archived live frontier point at completion without promoting it into the Grid',()=>{
  const options={...DEFAULTS,hyphenate:false,tracking:{enabled:true,min:-6,max:6}};
  const original={id:'original',options,score:1,changes:0,status:'estimated',
    lines:[{begin:0,end:10,next:11,y:0,hyphen:false,tracking:0,widthScale:1}],
    comparison:{visual:5,reading:0,hyphens:0,tracking:0,scaling:0}} as Candidate;
  const live={...original,id:'live',score:2,changes:1,lines:[{...original.lines[0],tracking:3}],
    comparison:{...original.comparison!,visual:2,reading:.5,tracking:3}};
  const final=groupImplicitCandidates([original],{begin:0,end:10},[options],true,[live]);
  expect(final.map(candidate=>[candidate.id,Boolean(candidate.graphOnly)])).toEqual([['original',false],['live',true]]);
});

it('keeps low and intermediate intervention choices from a geometry dominated by the global frontier',()=>{
  const point=(id:string,zone:number,reading:number,visual:number,end:number)=>({
    id,score:visual,options:{...DEFAULTS,zone},status:'estimated',
    lines:[{begin:0,end,next:end+1,tracking:0,widthScale:1,hyphen:false,y:0}],
    comparison:{visual,reading,hyphens:0,tracking:0,scaling:0},
  } as Candidate);
  const requested=Array.from({length:12},(_,i)=>point(`requested-${i}`,.15,i,20-i,i+5));
  const alternate=[point('zero',.175,0,45,5),point('intermediate',.175,5,39,6),point('maximum',.175,10,35,7)];
  const selected=selectScenarioCandidates([...requested,...alternate],12,{begin:0,end:30});
  expect(selected.filter(candidate=>candidate.options.zone===.175).map(candidate=>candidate.id)).toEqual(['zero','intermediate']);
});

it('keeps scaling at the tracking limit even when sharing layouts between rows',()=>{
  const narrow={...DEFAULTS,tracking:{enabled:true,min:-6,max:6},widthScale:{enabled:true,min:.99,max:1.01}};
  const wide={...narrow,tracking:{enabled:true,min:-10,max:10}};
  const candidate={id:'narrow',options:narrow,score:1,changes:1,
    lines:[{begin:0,end:10,tracking:6,widthScale:1.005,hyphen:false}]} as Candidate;
  expect(groupImplicitCandidates([candidate],{begin:0,end:10},[narrow,wide])).toEqual([candidate]);
});

it('fills slots by cost and keeps one version of each break sequence',()=>{
  const create=(id:string,ends:number[],score:number,searchPass:number)=>({
    id,score,searchPass,changes:0,lines:ends.map((end,i)=>({begin:i?ends[i-1]:0,end,hyphen:false} as LineMeasurement)),
  } as Candidate);
  const best=create('best',[40,100],1,0);
  const duplicate=create('duplicate',[40,100],1.2,1);
  const samePass=create('same-pass',[45,100],1.1,0);
  const anotherPass=create('another-pass',[55,100],2,2);
  expect(selectImplicitCandidates([samePass,anotherPass,duplicate,best],3,{begin:0,end:100}).map(c=>c.id))
    .toEqual(['best','same-pass','another-pass']);
});
