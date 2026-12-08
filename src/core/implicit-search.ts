import {DEFAULTS} from '../shared/options';
import type {Candidate, DocumentSnapshot, OptimizerOptions} from '../shared/types';
import {graphKey,graphFrontier,interventionBand,layoutKey,scenarioKey} from './diversity';
import {paragraphHyphenCounts} from './typography';
import {scalingAllowed} from './width-fit';

type Intent=Pick<OptimizerOptions,'rhythm'|'zone'|'pattern'|'allowFrameReflow'|'languageAwareness'>;
type Scope=DocumentSnapshot['selection'];
const typographyAxes=['tracking','widthScale'] as const;
export const IMPLICIT_VARIANTS_PER_GROUP=4;
export const IMPLICIT_GRAPH_EXTRAS_PER_GROUP=4;
export const IMPLICIT_HYPHEN_BUDGETS=[1,2,3,undefined] as const;
export type ImplicitHyphenBudget=typeof IMPLICIT_HYPHEN_BUDGETS[number];
export const ZONE_FREEDOM={1:.025,2:.05} as const;

export function usesFlatterzoneFreedom(candidate:Pick<Candidate,'options'|'referenceZone'|'zoneFreedom'>,
  referenceZone=candidate.referenceZone??candidate.options.zone){
  return Boolean(candidate.zoneFreedom||candidate.options.zoneSlack||candidate.options.zone!==referenceZone);
}

export function showsHyphenBudget(options:OptimizerOptions,budget:ImplicitHyphenBudget){
  return !options.hyphenate||options.maxHyphensPerParagraph===budget;
}

export function implicitGroup(options:OptimizerOptions){
  const permissions=[options.hyphenate,...typographyAxes.map(axis=>options[axis].enabled)];
  const names=['Hyphenation','Tracking','Glyph width'].filter((_,index)=>permissions[index]);
  const wider=(options.tracking.enabled&&(options.tracking.min< -6||options.tracking.max>6))
    ||(options.widthScale.enabled&&(options.widthScale.min<.99||options.widthScale.max>1.01));
  const permissionKey=permissions.map(allowed=>allowed?'1':'0').join('')+(wider?'-wide':'');
  const key=options.hyphenate?`${permissionKey}/${options.maxHyphensPerParagraph??'unlimited'}`:permissionKey;
  return {
    key,
    permissionKey,
    hyphenate:options.hyphenate,
    hyphenBudget:options.maxHyphensPerParagraph,
    name:names.length?names.join(' + '):'Line breaks only',
    order:Number(wider)*100+names.length*10+permissions.reduce((sum,allowed,index)=>sum+(allowed?1<<index:0),0),
    wider,
  };
}

export function candidateGroup(candidate:Pick<Candidate,'options'|'freedomRow'>){
  const group=implicitGroup(candidate.options);
  if(!candidate.freedomRow)return group;
  return {...group,key:'flatterzone',permissionKey:'flatterzone',hyphenate:false,hyphenBudget:undefined,
    name:'Flatterzone freedom',order:5,wider:false};
}

export function uniqueGraphLayouts<T extends {candidate:Candidate}>(entries:T[],frames?:DocumentSnapshot['frames'],keyOf=graphKey){
  const layouts=new Map<string,T>();
  function compare(a:Candidate,b:Candidate){
    const reading=a.comparison!.reading-b.comparison!.reading;
    if(Math.abs(reading)>1e-6)return reading;
    return (a.zoneFreedom??0)-(b.zoneFreedom??0)||Number(!a.freedomRow)-Number(!b.freedomRow)||
      implicitGroup(a.options).order-implicitGroup(b.options).order||
      (a.options.maxHyphensPerParagraph??Infinity)-(b.options.maxHyphensPerParagraph??Infinity)||
      (a.refinement?.stage??0)-(b.refinement?.stage??0)||
      Number(b.status==='verified')-Number(a.status==='verified')||Number(!!a.graphOnly)-Number(!!b.graphOnly);
  }
  for(const entry of entries){
    const {candidate}=entry;
    if(candidate.status==='rejected'||!candidate.comparison||
      !Number.isFinite(candidate.comparison.visual)||!Number.isFinite(candidate.comparison.reading))continue;
    const key=keyOf(candidate,frames),prior=layouts.get(key);
    if(!prior||compare(candidate,prior.candidate)<0)layouts.set(key,entry);
  }
  return layouts;
}

/** Automatic searches share the reader's intent and a common ranking target. */
export function implicitReferenceOptions(intent:Intent):OptimizerOptions{
  return {...structuredClone(DEFAULTS),rhythm:intent.rhythm,zone:intent.zone,pattern:[...intent.pattern],allowFrameReflow:intent.allowFrameReflow??false,languageAwareness:intent.languageAwareness??0};
}

export function implicitSettings(intent:Intent):OptimizerOptions[]{
  const base=implicitReferenceOptions(intent);
  const tracking={enabled:true,min:-6,max:6};
  const typography={tracking,widthScale:{enabled:true,min:.99,max:1.01}};
  const permissionSets=[base,{...base,tracking},{...base,...typography}];
  const wide={...base,tracking:{...DEFAULTS.tracking,enabled:true},widthScale:{...DEFAULTS.widthScale,enabled:true}};
  return [...permissionSets,wide].flatMap(settings=>[
    {...settings,hyphenate:false},
    ...IMPLICIT_HYPHEN_BUDGETS.map(maxHyphensPerParagraph=>({...settings,maxHyphensPerParagraph})),
  ]);
}

export function geometryVariants(snapshot:DocumentSnapshot,zone:number){
  const choices:{zone:number;zoneFreedom?:1|2;zoneSlack?:number}[]=[{zone}];
  const seen=new Set([zone]);
  for(const zoneFreedom of [1,2] as const){
    for(const direction of [-1,1]){
      const depth=Math.max(.01,Math.min(.5,Math.round((zone+direction*ZONE_FREEDOM[zoneFreedom])*1000)/1000));
      if(seen.has(depth))continue;
      seen.add(depth);
      choices.push({zone:depth,zoneFreedom});
    }
  }
  const paragraphs=snapshot.paragraphs.filter(p=>p.begin<snapshot.selection.end&&p.end>snapshot.selection.begin);
  const whole=paragraphs.length>0&&paragraphs.every(p=>p.begin>=snapshot.selection.begin&&p.end<=snapshot.selection.end);
  const narrowest=Math.min(snapshot.frame.width,...(snapshot.frames??[]).map(frame=>frame.width));
  const available=Math.min(...paragraphs.map(p=>narrowest-p.left-p.right-Math.max(0,p.first)));
  const insets=whole&&available>0?[...new Set([0,...[.02,.04].map(factor=>Math.floor(available*factor*1000)/1000)])]:[0];
  return insets.flatMap((measureInset,measureIndex)=>{
    const variants=choices.map(choice=>({...choice,measureInset,measureIndex}));
    for(const zoneFreedom of [1,2] as const){
      variants.push({zone,zoneFreedom,zoneSlack:ZONE_FREEDOM[zoneFreedom],measureInset,measureIndex});
    }
    return variants;
  });
}

export function selectImplicitCandidates(candidates:Candidate[],limit:number,scope:Scope):Candidate[]{
  const sorted=[...candidates].sort((a,b)=>a.score-b.score||a.changes-b.changes);
  const layouts=new Set<string>(),selected:Candidate[]=[];
  for(const entry of sorted){
    if(selected.length>=limit)break;
    const key=layoutKey(entry,scope);
    if(layouts.has(key))continue;
    layouts.add(key);
    selected.push(entry);
  }
  return selected;
}

function comparisonCorners(pool:Candidate[]){
  const corners=new Map<string,Candidate>();
  for(const entry of graphFrontier(pool,c=>c.comparison!.reading,c=>c.comparison!.visual)){
    const key=`${entry.comparison!.reading}/${entry.comparison!.visual}`;
    if(!corners.has(key))corners.set(key,entry);
  }
  return [...corners.values()];
}

export function selectGraphCandidates(candidates:Candidate[],limit:number,scope:Scope,frames?:DocumentSnapshot['frames']):Candidate[]{
  if(limit<=0)return [];
  const candidatesByShape=uniqueGraphLayouts(candidates.map(candidate=>({candidate})),frames);
  const pool=[...candidatesByShape.values()].map(({candidate})=>candidate);
  const frontier=comparisonCorners(pool);
  const chosen=new Set<Candidate>();
  const wraps=new Set<string>();
  const bands=new Map<number,number>();
  // Sample an unusually dense frontier across its full range, including both endpoints.
  const front=frontier.length<=limit?frontier:Array.from({length:limit},(_,i)=>
    frontier[Math.round(i*(frontier.length-1)/Math.max(1,limit-1))]);
  function add(candidate:Candidate){
    if(chosen.size>=limit)return;
    chosen.add(candidate);
    wraps.add(layoutKey(candidate,scope));
    const band=interventionBand(candidate.comparison!.reading);
    bands.set(band,(bands.get(band)??0)+1);
  }
  front.forEach(add);
  pool.sort((a,b)=>a.comparison!.visual-b.comparison!.visual||a.comparison!.reading-b.comparison!.reading);
  for(const candidate of pool){
    if(!wraps.has(layoutKey(candidate,scope))&&(bands.get(interventionBand(candidate.comparison!.reading))??0)<2)add(candidate);
  }
  pool.forEach(add);
  // Candidates without comparison data can still fill Grid/Graph slots in intermediate callers.
  return [...chosen,...selectImplicitCandidates(candidates.filter(candidate=>!candidate.comparison),limit-chosen.size,scope)];
}

export function selectScenarioCandidates(candidates:Candidate[],limit:number,scope:Scope,frames?:DocumentSnapshot['frames']){
  const scenarios=new Map<string,Candidate[]>();
  const distinct=[...uniqueGraphLayouts(candidates.map(candidate=>({candidate})),frames).values()].map(entry=>entry.candidate);
  const keys=new Map<Candidate,string>();
  const keyOf=(candidate:Candidate)=>{
    let key=keys.get(candidate);
    if(key===undefined){key=graphKey(candidate,frames);keys.set(candidate,key);}
    return key;
  };
  for(const candidate of distinct){
    const key=scenarioKey(candidate);
    const group=scenarios.get(key)??[];
    group.push(candidate);scenarios.set(key,group);
  }
  const selected=new Map<string,Candidate>();
  const reserve=Math.max(1,Math.min(3,Math.floor((limit-8)/Math.max(1,scenarios.size))));
  const frontier=comparisonCorners(distinct);
  const slots=Math.max(0,limit-reserve*scenarios.size);
  const corners=frontier.length<=slots?frontier:Array.from({length:slots},(_,i)=>
    frontier[Math.round(i*(frontier.length-1)/Math.max(1,slots-1))]);
  for(const candidate of corners)selected.set(keyOf(candidate),candidate);
  for(const group of scenarios.values()){
    if(reserve<=2){
      // The global frontier retains the strongest trade-offs. Use these slots to show the cost of a small move.
      const local=comparisonCorners(group);
      if(reserve===2)selected.set(keyOf(local[0]),local[0]);
      const middle=local[Math.floor(local.length/2)];
      selected.set(keyOf(middle),middle);
    }else{
      for(const entry of selectGraphCandidates(group,reserve,scope,frames))selected.set(keyOf(entry),entry);
    }
  }
  const remaining=selectGraphCandidates(distinct.filter(candidate=>!selected.has(keyOf(candidate))),limit-selected.size,scope,frames);
  return [...selected.values(),...remaining].slice(0,limit);
}

export function groupImplicitCandidates(candidates:Candidate[],scope:Scope,plans:OptimizerOptions[],graph=false,
  archived:Candidate[]=[],frames?:DocumentSnapshot['frames']){
  const usage=[...candidates,...archived].map(candidate=>{
    const active=candidate.lines.filter(line=>line.begin>=scope.begin&&line.begin<scope.end);
    const mostHyphens=Math.max(0,...paragraphHyphenCounts(active).values());
    return {candidate,active,mostHyphens};
  });
  function eligible(options:OptimizerOptions,{mostHyphens,active}:typeof usage[number]){
    const {enabled,min,max}=options.tracking;
    const cap=options.hyphenate?options.maxHyphensPerParagraph??Infinity:0;
    return mostHyphens<=cap&&active.every(line=>
      (enabled?line.tracking>=min-1e-8&&line.tracking<=max+1e-8:Math.abs(line.tracking)<1e-8)&&scalingAllowed(line,options));
  }
  const referenceZone=plans[0]?.zone;
  const capturedUsage=usage.slice(0,candidates.length).filter(({candidate})=>!candidate.measureInset);
  const baseUsage=capturedUsage.filter(({candidate})=>!usesFlatterzoneFreedom(candidate,referenceZone));
  const geometryOptions=(candidate:Candidate,options:OptimizerOptions)=>({...options,zone:candidate.options.zone,zoneSlack:candidate.options.zoneSlack});
  const grouped=plans.flatMap(options=>{
    // Sampled searches can miss a good layout. Every row may use the layouts its permissions admit.
    const allowsFreedom=options.hyphenate||options.tracking.enabled||options.widthScale.enabled;
    const pool=(allowsFreedom?capturedUsage:baseUsage).filter(entry=>eligible(options,entry)).map(({candidate})=>candidate);
    const grid=selectImplicitCandidates(pool,IMPLICIT_VARIANTS_PER_GROUP,scope);
    const variants=grid.map(candidate=>({...candidate,options:geometryOptions(candidate,options)}));
    if(!graph)return variants;
    const keys=new Set(grid.map(candidate=>graphKey(candidate,frames)));
    const extraPool=pool.filter(candidate=>!usesFlatterzoneFreedom(candidate,referenceZone)&&!keys.has(graphKey(candidate,frames)));
    const extras=selectGraphCandidates(extraPool,IMPLICIT_GRAPH_EXTRAS_PER_GROUP,scope,frames);
    return [...variants,...extras.map(candidate=>({...candidate,options,graphOnly:true}))];
  });
  if(graph&&usage.some(({candidate})=>candidate.comparison)){
    const strictest=[...plans].sort((a,b)=>implicitGroup(a).order-implicitGroup(b).order);
    const unchanged=plans.find(options=>!options.hyphenate&&!options.tracking.enabled&&!options.widthScale.enabled);
    if(unchanged){
      const freedom=usage.filter(entry=>entry.candidate.zoneFreedom&&!entry.candidate.measureInset&&eligible(unchanged,entry))
        .map(({candidate})=>candidate)
        .sort((a,b)=>a.score-b.score||a.changes-b.changes);
      const slots:Candidate[]=[];
      // Both allowances remain visible even when the lowest costs all come from one.
      for(const level of [1,2]){
        const best=freedom.find(candidate=>candidate.zoneFreedom===level);
        if(best)slots.push(best);
      }
      const wraps=new Set(slots.map(candidate=>layoutKey(candidate,scope)));
      for(const candidate of freedom){
        if(slots.length>=IMPLICIT_VARIANTS_PER_GROUP)break;
        const key=layoutKey(candidate,scope);
        if(!wraps.has(key)){wraps.add(key);slots.push(candidate);}
      }
      for(const candidate of slots)grouped.push({...candidate,freedomRow:true,graphOnly:false,
        options:geometryOptions(candidate,unchanged)});
    }
    for(const budget of IMPLICIT_HYPHEN_BUDGETS){
      const visible=strictest.filter(options=>showsHyphenBudget(options,budget));
      const presets=uniqueGraphLayouts(usage.flatMap(entry=>{
        if(!entry.candidate.comparison)return [];
        const options=visible.find(plan=>eligible(plan,entry));
        return options?[{candidate:{...entry.candidate,options:geometryOptions(entry.candidate,options)}}]:[];
      }),frames);
      const existing=new Set(grouped.filter(candidate=>showsHyphenBudget(candidate.options,budget)).map(candidate=>graphKey(candidate,frames)));
      const pool=[...presets.values()].map(({candidate})=>candidate);
      const alternatives=pool.filter(candidate=>candidate.measureInset||usesFlatterzoneFreedom(candidate,referenceZone));
      const reference=pool.filter(candidate=>!candidate.measureInset&&!usesFlatterzoneFreedom(candidate,referenceZone));
      const winners=[...selectScenarioCandidates(alternatives,48,scope,frames),
        ...selectGraphCandidates(reference,32,scope,frames)];
      for(const candidate of winners){
        if(!existing.has(graphKey(candidate,frames)))grouped.push({...candidate,graphOnly:true});
      }
    }
  }
  return grouped.sort((a,b)=>a.score-b.score||a.changes-b.changes);
}
