import {DEFAULTS} from '../shared/options';
import type {Candidate, DocumentSnapshot, OptimizerOptions} from '../shared/types';
import {layoutKey} from './diversity';

type Intent=Pick<OptimizerOptions,'rhythm'|'zone'|'pattern'|'allowFrameReflow'>;
type Scope=DocumentSnapshot['selection'];
const typographyAxes=['tracking','widthScale'] as const;
export const IMPLICIT_VARIANTS_PER_GROUP=4;

export function implicitGroup(options:OptimizerOptions){
  const permissions=[options.hyphenate,...typographyAxes.map(axis=>options[axis].enabled)];
  const names=['Hyphenation','Tracking','Glyph width'].filter((_,index)=>permissions[index]);
  const wider=(options.tracking.enabled&&(options.tracking.min< -6||options.tracking.max>6))
    ||(options.widthScale.enabled&&(options.widthScale.min<.99||options.widthScale.max>1.01));
  const key=permissions.map(allowed=>allowed?'1':'0').join('')+(wider?'-wide':'');
  return {
    key,
    name:names.length?names.join(' + '):'Line breaks only',
    order:Number(wider)*100+names.length*10+permissions.reduce((sum,allowed,index)=>sum+(allowed?1<<index:0),0),
    wider,
  };
}

/** Automatic searches share the reader's intent and a common ranking target. */
export function implicitReferenceOptions(intent:Intent):OptimizerOptions{
  return {...structuredClone(DEFAULTS),rhythm:intent.rhythm,zone:intent.zone,pattern:[...intent.pattern],allowFrameReflow:intent.allowFrameReflow??false};
}

export function implicitSettings(intent:Intent,hasOriginal:boolean):OptimizerOptions[]{
  const base=implicitReferenceOptions(intent);
  const guards:Partial<OptimizerOptions>[]=[
    {avoidRivers:false}, {avoidShortEndings:false}, {preferPunctuation:false},
    {includeFinal:true}, ...(hasOriginal?[{preserveLineCount:true}]:[]),
  ];
  const noHyphenation={hyphenate:false};
  const limitedHyphenation={minPrefix:4,minSuffix:4,maxHyphens:1,maxHyphensPerParagraph:2};
  const hyphenationPasses=[noHyphenation,limitedHyphenation,{}];
  const tracking={enabled:true,min:-6,max:6};
  const typography={tracking,widthScale:{enabled:true,min:.99,max:1.01}};
  const permissionSets=Array.from({length:4},(_,mask)=>{
    const allowed={...base};
    typographyAxes.forEach((axis,index)=>{if(mask&(1<<index))allowed[axis]=typography[axis];});
    return allowed;
  });
  const permissions=permissionSets.flatMap(settings=>hyphenationPasses.map(pass=>({...settings,...pass})));
  const refinements=permissionSets.flatMap((settings,index)=>[
    {...settings,...(index%2===0?{minPrefix:5,minSuffix:5}:limitedHyphenation)},
    {...settings,...noHyphenation},
  ]).map((settings,index)=>{
    const guard=guards[index%guards.length];
    return {...settings,...guard,
      anchorRhythm:index%2===1,includeFinal:index===3||Boolean(guard.includeFinal),
      tolerance:index%2===0 ? .035 : .012,strength:index%4===0 ? .72 : 1,
      perLine:index!==2&&index!==4,fitTypography:index!==6};
  });
  const edgeFits=permissionSets.slice(1).map(settings=>({...settings,anchorRhythm:true}));
  const wide={...permissionSets[3],tracking:{enabled:true,min:-10,max:10},widthScale:{enabled:true,min:.98,max:1.02}};
  return [...permissions,...refinements,...edgeFits,...hyphenationPasses.map(pass=>({...wide,...pass})),
    {...wide,...noHyphenation,anchorRhythm:true},{...wide,anchorRhythm:true}];
}

function composition(candidate:Candidate,scope:Scope){
  return candidate.lines.filter(line=>line.begin>=scope.begin&&line.begin<scope.end)
    .map(line=>[line.end,line.hyphen,line.tracking,line.widthScale].join(':')).join(',');
}

export function selectImplicitCandidates(candidates:Candidate[],limit:number,scope:Scope):Candidate[]{
  const sorted=[...candidates].sort((a,b)=>a.score-b.score||a.changes-b.changes);
  const layouts=new Set<string>(),selected:Candidate[]=[];
  const collect=(entries:Candidate[],newPassOnly:boolean)=>{
    for(const entry of entries){
      if(selected.length>=limit)break;
      const key=layoutKey(entry,scope);
      if(layouts.has(key)||newPassOnly&&selected.some(other=>other.searchPass===entry.searchPass))continue;
      layouts.add(key);selected.push(entry);
    }
  };
  collect(sorted,true);
  collect(sorted,false);
  if(selected.length<limit){
    const seen=new Set(selected.map(candidate=>composition(candidate,scope)));
    for(const entry of sorted){
      if(selected.length>=limit)break;
      const key=composition(entry,scope);
      if(seen.has(key))continue;
      seen.add(key);selected.push(entry);
    }
  }
  return selected;
}

export function groupImplicitCandidates(candidates:Candidate[],scope:Scope){
  const groups=new Map<string,Candidate[]>();
  for(const candidate of candidates){
    const {key}=implicitGroup(candidate.options);
    const group=groups.get(key);
    if(group)group.push(candidate);
    else groups.set(key,[candidate]);
  }
  return [...groups.values()].flatMap(group=>selectImplicitCandidates(group,IMPLICIT_VARIANTS_PER_GROUP,scope))
    .sort((a,b)=>a.score-b.score||a.changes-b.changes);
}
