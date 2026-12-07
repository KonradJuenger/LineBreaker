import {DEFAULTS} from '../shared/options';
import type {Candidate, DocumentSnapshot, OptimizerOptions} from '../shared/types';
import {compositionKey,layoutKey} from './diversity';
import {paragraphHyphenCounts} from './typography';
import {scalingAllowed} from './width-fit';

type Intent=Pick<OptimizerOptions,'rhythm'|'zone'|'pattern'|'allowFrameReflow'|'languageAwareness'>;
type Scope=DocumentSnapshot['selection'];
const typographyAxes=['tracking','widthScale'] as const;
export const IMPLICIT_VARIANTS_PER_GROUP=4;
export const IMPLICIT_GRAPH_EXTRAS_PER_GROUP=4;
export const IMPLICIT_HYPHEN_BUDGETS=[1,2,3,undefined] as const;
export type ImplicitHyphenBudget=typeof IMPLICIT_HYPHEN_BUDGETS[number];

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

export function uniqueGraphLayouts<T extends {candidate:Candidate}>(entries:T[],frames?:DocumentSnapshot['frames']){
  const layouts=new Map<string,T>();
  function compare(a:Candidate,b:Candidate){
    const reading=a.comparison!.reading-b.comparison!.reading;
    if(Math.abs(reading)>1e-6)return reading;
    return implicitGroup(a.options).order-implicitGroup(b.options).order||
      (a.options.maxHyphensPerParagraph??Infinity)-(b.options.maxHyphensPerParagraph??Infinity)||
      (a.refinement?.stage??0)-(b.refinement?.stage??0)||
      Number(b.status==='verified')-Number(a.status==='verified')||Number(!!a.graphOnly)-Number(!!b.graphOnly);
  }
  for(const entry of entries){
    const {candidate}=entry;
    if(candidate.status==='rejected'||!candidate.comparison||
      !Number.isFinite(candidate.comparison.visual)||!Number.isFinite(candidate.comparison.reading))continue;
    const key=compositionKey(candidate,frames),prior=layouts.get(key);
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

export function groupImplicitCandidates(candidates:Candidate[],scope:Scope,plans:OptimizerOptions[],graph=false){
  const usage=candidates.map(candidate=>{
    const active=candidate.lines.filter(line=>line.begin>=scope.begin&&line.begin<scope.end);
    const mostHyphens=Math.max(0,...paragraphHyphenCounts(active).values());
    return {candidate,active,mostHyphens};
  });
  return plans.flatMap(options=>{
    const {enabled,min,max}=options.tracking;
    const cap=options.hyphenate?options.maxHyphensPerParagraph??Infinity:0;
    const eligible=usage.filter(({mostHyphens,active})=>mostHyphens<=cap&&active.every(line=>
      (enabled?line.tracking>=min-1e-8&&line.tracking<=max+1e-8:Math.abs(line.tracking)<1e-8)&&scalingAllowed(line,options)));
    // Sampled searches can miss a good layout. Every row may use the layouts its permissions admit.
    const pool=eligible.map(({candidate})=>candidate);
    const grid=selectImplicitCandidates(pool,IMPLICIT_VARIANTS_PER_GROUP,scope);
    if(!graph)return grid.map(candidate=>({...candidate,options}));
    const keys=new Set(grid.map(candidate=>layoutKey(candidate,scope)));
    const extras=[...pool].sort((a,b)=>(a.comparison?.reading??Infinity)-(b.comparison?.reading??Infinity)||
      (a.comparison?.visual??a.score)-(b.comparison?.visual??b.score)||a.score-b.score).filter(candidate=>{
      const key=layoutKey(candidate,scope);
      if(keys.has(key))return false;
      keys.add(key);return true;
    }).slice(0,IMPLICIT_GRAPH_EXTRAS_PER_GROUP);
    return [...grid.map(candidate=>({...candidate,options})),...extras.map(candidate=>({...candidate,options,graphOnly:true}))];
  })
    .sort((a,b)=>a.score-b.score||a.changes-b.changes);
}
