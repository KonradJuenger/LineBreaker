import type {DocumentSnapshot,LineMeasurement,OptimizerOptions,WordGap} from '../shared/types';
import {METRIC_PROFILE,type MetricProfile} from './metric-profile';
import type {Measure} from './search';

export const shortEndingRatio = .35;
export const strandedAtStart = /^[,.;:!?%)\]»”’]/u;
export const strandedAtEnd = /[([{«„“‘]$/u;
export const isSingleWord = (text:string) => text.match(/[\p{L}\p{N}]\S*/gu)?.length===1;
export const letters=(text:string)=>text.normalize('NFC').match(/\p{L}/gu)?.length??0;
export const edge=(line:LineMeasurement)=>line.x+line.width;
export const lineFrame=(line:LineMeasurement,frames?:DocumentSnapshot['frames'])=>
  frames?.reduce((owner,frame,index)=>line.y>=frame.top-.01?index:owner,-1)??-1;
export type TypographyContext = Partial<Pick<DocumentSnapshot,'text'|'paragraphs'|'glyphs'|'frame'|'frames'|'selection'|'languageHints'>>;
export interface RiverPoint extends WordGap { line: number }

export function edgeRelation(previous:LineMeasurement,middle:LineMeasurement,next:LineMeasurement,profile:MetricProfile){
  const measure=Math.max(previous.available,middle.available,next.available,1);
  const first=(edge(middle)-edge(previous))/measure, second=(edge(next)-edge(middle))/measure;
  return {measure,first,second,cut:Math.max(0,Math.min(-first,second)),projection:Math.max(0,Math.min(first,-second)),
    flat:Math.max(Math.abs(first),Math.abs(second),Math.abs(first+second))<profile.nearEdge,
    step:Math.abs(first)>=profile.nearEdge&&Math.abs(second)>=profile.nearEdge&&first*second>0,
    turn:first*second<0};
}

export function describeDivision(line:LineMeasurement,text:string|undefined,options:OptimizerOptions){
  const kind=line.breakKind??(line.hyphen?'native division':line.final?'paragraph':/[-‐‑]$/u.test(line.text)?'literal hyphen':'space');
  const fragment=/[\p{L}\p{M}\u00ad]/u;
  let start=line.end,end=line.next;
  if(line.hyphen&&text){
    while(start>0&&fragment.test(text[start-1]))start--;
    while(end<text.length&&fragment.test(text[end]))end++;
  }
  const beforePart=text?.slice(start,line.end).replaceAll('\u00ad','');
  const afterPart=text?.slice(line.next,end).replaceAll('\u00ad','');
  const word=beforePart&&afterPart?beforePart+afterPart:null;
  const before=beforePart&&word?letters(beforePart):null;
  const after=afterPart&&word?letters(afterPart):null;
  const approved=word&&options.exceptions[word]?.split('|').slice(0,-1).some((_,i,arr)=>letters(arr.slice(0,i+1).join(''))===before);
  return {kind:approved?'approved' as const:kind,word,offset:before,before,after};
}

export function divisionEnding(line:LineMeasurement){
  const literal=line.breakKind==='literal hyphen'||(line.breakKind===undefined&&!line.final&&/[-‐‑]$/u.test(line.text));
  if(!line.hyphen&&!literal)return null;
  const fragment=(line.text?.match(/[\p{L}\p{M}]+(?=[-‐‑]?$)/u)?.[0]??'').normalize('NFC').toLowerCase();
  return [...fragment].slice(-3).join('');
}

export function paragraphHyphenCounts(lines:LineMeasurement[]){
  const counts=new Map<number,number>();
  for(const line of lines)counts.set(line.paragraph,(counts.get(line.paragraph)??0)+Number(line.hyphen));
  return counts;
}

export function nearbyHyphenCost(first:LineMeasurement,middle:LineMeasurement,last:LineMeasurement,profile:MetricProfile){
  if(first.paragraph!==last.paragraph||middle.paragraph!==last.paragraph||divisionEnding(first)===null||
    divisionEnding(middle)!==null||divisionEnding(last)===null)return 0;
  return nearbyHyphenPenalty(first,middle,last,profile);
}

export function nearbyHyphenPenalty(first:LineMeasurement,middle:LineMeasurement,last:LineMeasurement,profile:MetricProfile){
  const {cut}=edgeRelation(first,middle,last,profile);
  return profile.weights.nearbyHyphen+Math.min(profile.weights.hyphenSetback,3*cut);
}

export function fragmentCost(minimum:number,profile:MetricProfile){
  return minimum===1?profile.weights.singleLetter:profile.weights.shortFragment*(profile.preferredFragment-minimum)**2;
}

export function divisionCost(kind:LineMeasurement['breakKind'],profile:MetricProfile){
  return kind==='approved'?profile.weights.approvedHyphen:kind==='literal hyphen'?profile.weights.literalHyphen:profile.weights.hyphen;
}

const month=/^(?:Januar(?:y)?|Februar(?:y)?|März|March|April|Mai|May|Juni|June|Juli|July|August|September|Oktober|October|November|Dezember|December)(?=\s|$|[,.;])/iu;
const unit=/^(?:[µμm]?g|kg|mm|cm|km|m|ml|l|ms|s|min|h|Hz|kHz|MHz|°[CF]|Uhr)(?=$|\s|[,.;:!?%)»”])/u;
const abbreviation=/^(?:d\. h\.|z\. B\.|u\. a\.|u\. U\.|z\. T\.|s\. o\.|e\. g\.|i\. e\.|M\. A\.)(?=$|\s|[,;:!?])/u;

export function wordGroupCost(line:LineMeasurement,nextText:string,profile:MetricProfile){
  if(line.final||line.breakKind==='forced'||line.hyphen)return 0;
  const ending=line.text??'';
  const trailingInitial=ending.match(/(?:^|\s)(\p{L}\.)$/u)?.[1];
  if(trailingInitial&&abbreviation.test(trailingInitial+' '+nextText))return profile.weights.wordGroup;
  const startsWithName=/^\p{Lu}/u.test(nextText);
  if(startsWithName&&/(?:^|\s)(?:Dr|Prof|Mr|Mrs|Ms|St)\.$/u.test(ending))return profile.weights.title;
  if(startsWithName&&/(?:^|\s)(?:\p{Lu}\.|von|van|de)$/u.test(ending))return profile.weights.name;
  if(/^(?:Ph\.D\.|M\.\s*A\.)(?=$|\s|[,.;])/u.test(nextText))return profile.weights.wordGroup;
  if(/(?:^|\s)[A-Z]{1,4}[-‐]$/u.test(ending)&&/^\d/u.test(nextText))return profile.weights.wordGroup;
  if(/(?:^|\s)\d{1,2}\.$/u.test(ending)){
    if(/^(?:0?[1-9]|1[0-2])\./u.test(nextText)||month.test(nextText))return profile.weights.wordGroup;
    if(/(?:^|\s)\d{1,2}\.\s+\d{1,2}\.$/u.test(ending)&&/^\d{4}(?=$|\s|[.,;:)])/u.test(nextText))return profile.weights.wordGroup;
  }
  if(!/\d$/u.test(ending))return 0;
  if(unit.test(nextText))return profile.weights.wordGroup;
  if(/(?:^|\s)\d{1,3}$/u.test(ending)&&/^\d{3}(?=$|\s|[.,;:!?)])/u.test(nextText))return profile.weights.wordGroup;
  return 0;
}

export function bulgeProjection(a:LineMeasurement,b:LineMeasurement,peak:LineMeasurement,d:LineMeasurement,e:LineMeasurement,profile:MetricProfile){
  const middle=edge(peak);
  if(!(edge(a)<edge(b)&&edge(b)<middle&&middle>edge(d)&&edge(d)>edge(e)))return 0;
  const projection=middle-Math.max(edge(a),edge(e));
  return projection>=Math.max(a.available,b.available,peak.available,d.available,e.available,1)*profile.exposedEdge?projection:0;
}

export function paragraphCue(line:LineMeasurement,options:OptimizerOptions,context:TypographyContext,profile:MetricProfile){
  if(!line.final||line.breakKind==='forced')return;
  const style=context.paragraphs?.[line.paragraph],next=context.paragraphs?.[line.paragraph+1];
  if(!next||(style?.after??0)+next.before>=.1||context.text!==undefined&&!context.text.slice(next.begin,next.end).trim())return;
  if(next.first<-.1)return;
  const indent=next.first>.1;
  const limit=indent?next.left+next.first:line.x+line.available*(1-options.zone);
  const clearance=indent?edge(line)-limit:limit-edge(line);
  const em=context.glyphs?.find(g=>g.begin<line.end&&g.end>=line.end)?.size??0;
  const target=Math.max(line.available*profile.paragraphCue,em);
  if(clearance>=target)return;
  const cost=options.avoidShortEndings?profile.weights.paragraph*Math.min(2,(target-clearance)/target):0;
  return {clearance,target,limit,indent,cost};
}

export function riverStepCost(depth:number,profile:MetricProfile){
  return depth<3?0:Math.min(3,profile.weights.river+(depth-3)*profile.weights.riverContinuation);
}

export function inwardCut(before:LineMeasurement,middle:LineMeasurement,after:LineMeasurement,options:OptimizerOptions){
  if(middle.paragraph!==before.paragraph||middle.paragraph!==after.paragraph||middle.final||(after.final&&!options.includeFinal))return 0;
  const allowance=options.rhythm==='natural'?Math.min(options.zone,.12):options.zone;
  const normalize=Math.max(before.available,middle.available,after.available,1);
  const neighbors=Math.min(before.x+before.width,after.x+after.width);
  return Math.max(0,(neighbors-middle.x-middle.width)/normalize-allowance-options.tolerance);
}

/** Use shaped advances to locate interior gaps. Never treat the rag as a gap. */
export function measureWordGaps(line:LineMeasurement,text:string,measure:Measure):WordGap[]{
  const fragment=text.slice(line.begin,line.end);
  const gaps:WordGap[]=[];
  for(const match of fragment.matchAll(/[ \u00a0\u202f]+/g)){
    const start=match.index,end=start+match[0].length;
    if(start===0||end===fragment.length)continue;
    const left=measure(line.begin,line.begin+start,false,line);
    const right=measure(line.begin,line.begin+end,false,line);
    if(left>=0&&right>left&&right<line.width)gaps.push({left,right});
  }
  return gaps;
}

/** Count a river when a chain of interior spaces reaches three consecutive lines. */
export function analyzeRivers(lines:LineMeasurement[],selection:{begin:number;end:number},rivers?:RiverPoint[][],profile=METRIC_PROFILE,
  frames?:DocumentSnapshot['frames']){
  type Track=WordGap & {center:number;depth:number;path?:RiverPoint[]};
  let previous:Track[]=[];
  let paragraph=-1,frame=-1,count=0,cost=0;
  for(const [index,line] of lines.entries()){
    if(line.begin<selection.begin||line.begin>=selection.end){previous=[];continue;}
    const owner=lineFrame(line,frames);
    if(line.paragraph!==paragraph||owner!==frame){previous=[];paragraph=line.paragraph;frame=owner;}
    const used=new Set<Track>();
    const tracks:Track[]=[];
    for(const gap of line.wordGaps??[]){
      const left=line.x+gap.left,right=line.x+gap.right,center=(left+right)/2;
      const drift=Math.min(2,Math.max(.4,(right-left)*.45));
      let closest:Track|undefined,distance=Infinity;
      for(const track of previous){
        const offset=Math.abs(center-track.center);
        if(used.has(track)||offset>drift||left>track.right||right<track.left||offset>=distance)continue;
        closest=track;distance=offset;
      }
      const depth=(closest?.depth??0)+1;
      if(closest)used.add(closest);
      if(depth===3)count++;
      cost+=riverStepCost(depth,profile);
      const path=rivers?(closest?.path??[]):undefined;
      if(path){
        path.push({line:index,left,right});
        if(depth===3)rivers!.push(path);
      }
      tracks.push({left,right,center,depth,path});
    }
    previous=tracks;
  }
  return {count,cost};
}
