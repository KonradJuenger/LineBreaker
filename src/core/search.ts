import type { Adjustment, BreakKind, Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions, ScoreBreakdown } from '../shared/types';
import { validateOptions } from '../shared/options';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from './intermediate';
import { hyphenationWords } from './language';
import {breakHints,languageBreakCost} from './break-awareness';
import {analyzeRivers, bulgeProjection, describeDivision, divisionCost, divisionEnding, edgeRelation, fragmentCost, inwardCut, isSingleWord, letters, nearbyHyphenCost, nearbyHyphenPenalty, paragraphCue, strandedAtStart, strandedAtEnd, wordGroupCost, type TypographyContext} from './typography';
import {METRIC_PROFILE, type MetricProfile} from './metric-profile';
import {initialRhythmCosts,type RhythmCosts} from './rhythm';
import {prepareRag} from './rag-fit';
import {adjustments,adjustmentChange,adjustmentCost,visibleCharacters,widthFitter} from './width-fit';
import {interventionBand} from './diversity';
export {target} from './rhythm';
export interface Measure {
  (begin:number,end:number,hyphen:boolean,adjustment:Adjustment):number;
  widths?(begin:number,end:number,hyphen:boolean,adjustments:Adjustment[]):number[];
}
export interface SearchProgress {line:number;visited:number;total:number;comparisons:number;layouts:number}
interface SearchObserver {
  beamWidth?: number;
  graph?: boolean;
  stratifyHyphens?: boolean;
  progress?: (progress: SearchProgress) => void;
  leaders?: (candidates: Candidate[]) => void;
  sample?: () => boolean;
}
const looseHyphenCount=4;
const hyphenClassCount=looseHyphenCount+1;
interface ScoringContext {
  previous?:LineMeasurement;beforePrevious?:LineMeasurement;thirdPrevious?:LineMeasurement;fourthPrevious?:LineMeasurement;previousCost?:LineCost;
  beforePreviousCost?:LineCost;
  count:number;rhythm:RhythmCosts;divisions:number;divisionRun:number;
}
const emptyContext:ScoringContext={count:0,rhythm:initialRhythmCosts,divisions:0,divisionRun:0};
function advanceScore(context:ScoringContext,line:LineMeasurement,rhythm:RhythmCosts,cost:LineCost):ScoringContext{
  return {
    previous:line,beforePrevious:context.previous,count:context.count+1,
    thirdPrevious:context.beforePrevious,fourthPrevious:context.thirdPrevious,
    rhythm,previousCost:cost,beforePreviousCost:context.previousCost,
    divisions:context.divisions+Number(line.hyphen),
    divisionRun:cost.ending===null?0:context.divisionRun+1,
  };
}
function prepareBreakCost(line:LineMeasurement,options:OptimizerOptions,profile:MetricProfile,context?:TypographyContext,nextText=''){
  const ending=divisionEnding(line);
  const text=line.text??'';
  let division=0,shortFragment=false,tinyWord=false;
  if(ending!==null){
    let breakKind=line.breakKind;
    if(line.hyphen&&context?.text!==undefined){
      const {kind,before,after}=describeDivision(line,context.text,options);
      breakKind=kind;
      const minimum=Math.min(before??Infinity,after??Infinity);
      shortFragment=minimum<profile.preferredFragment;
      if(shortFragment&&kind!=='approved')division+=fragmentCost(minimum,profile);
    }
    division+=divisionCost(breakKind,profile);
  }else if(!line.final){
    const length=letters(text.match(/\S+$/u)?.[0]??'');
    tinyWord=length>0&&length<=2;
  }
  let groupCost=0,strandedEnd=false,unpunctuated=false;
  let hint:Parameters<typeof languageBreakCost>[1];
  if(options.preferPunctuation&&!line.final){
    strandedEnd=strandedAtEnd.test(text);
    groupCost=wordGroupCost(line,context?.text?.slice(line.next,line.next+32)??nextText,profile);
    if(options.languageAwareness&&context?.text!==undefined)hint=breakHints(context,options.language).get(line.end);
    else unpunctuated=!/[,.;:!?–—][»”’'"\])]*$/u.test(text);
  }
  return {division,groupCost,hint,strandedEnd,unpunctuated,strandedStart:options.preferPunctuation&&strandedAtStart.test(text),
    ending,shortFragment,tinyWord,singleWordEnding:line.final&&isSingleWord(text)};
}
type BreakCost=ReturnType<typeof prepareBreakCost>;
type LineCost={contour:number;breaks:number;adjustments:number;strandedStart:boolean;ending:string|null;shortFragment:boolean;tinyWord:boolean;singleWordEnding:boolean};
function prepareLineCost(line:LineMeasurement,options:OptimizerOptions,profile:MetricProfile,context?:TypographyContext,nextText='',
  textCost=prepareBreakCost(line,options,profile,context,nextText)):LineCost{
  const weights=profile.weights;
  const ratio=line.width/line.available;
  const overflows=!(line.available>0)||(line.geometrySource!=='native PDF'&&ratio>1.0001);
  let contour=0;
  if(overflows)contour=Infinity;
  else if(options.rhythm==='natural'&&!options.anchorRhythm&&(!line.final||options.includeFinal)){
    const shortfall=Math.max(0,1-options.zone-(options.zoneSlack??0)-ratio);
    const beyondShoulder=Math.max(0,shortfall-Math.max(.025,options.tolerance));
    const setback=Math.max(0,.90-ratio);
    contour=weights.setback*setback**2+weights.zoneShortfall*shortfall**2+weights.deepShortfall*beyondShoulder**2;
  }
  const {division,groupCost,hint,strandedEnd,unpunctuated,strandedStart,ending,shortFragment,tinyWord,singleWordEnding}=textCost;
  let breaks=division;
  if(options.avoidShortEndings&&context)breaks+=paragraphCue(line,options,context,profile)?.cost??0;
  if(strandedEnd)breaks+=weights.punctuation;
  if(unpunctuated&&line.available>=180&&ratio>=.7)breaks+=weights.punctuationPreference;
  if(hint){
    const languageCost=languageBreakCost(line,hint)*(options.languageAwareness??0)/2;
    breaks+=languageCost<0&&groupCost===0?languageCost:Math.max(groupCost,languageCost);
  }else breaks+=groupCost;
  return {contour,breaks,adjustments:adjustmentCost(line,profile),strandedStart,ending,shortFragment,tinyWord,singleWordEnding};
}
export function scoreLine(line: LineMeasurement, previous: LineMeasurement[], o: OptimizerOptions,prepared?:ScoringContext,known?:LineCost,nextRhythm?:RhythmCosts,profile=METRIC_PROFILE,breakdown?:ScoreBreakdown): number {
  const cost=known??prepareLineCost(line,o,profile);
  const {strandedStart,ending}=cost;
  let {contour,breaks,adjustments}=cost;
  let rhythmCost=0;
  const weights=profile.weights;
  const length=line.final?0:weights.lineCount;
  const lastLine=prepared?prepared.previous:previous.at(-1);
  const followsLine=lastLine?.paragraph===line.paragraph;
  const lastCost=prepared?.previousCost??(followsLine?prepareLineCost(lastLine!,o,profile):undefined);
  if(ending!==null&&followsLine){
    let streak=prepared?.divisionRun??0;
    if(!prepared)for(let i=previous.length-1;i>=0&&previous[i].paragraph===line.paragraph&&divisionEnding(previous[i])!==null;i--)streak++;
    breaks+=weights.hyphenRun*streak**2;
    if(ending&&lastCost?.ending===ending)breaks+=weights.repeated;
    const first=prepared?prepared.beforePrevious:previous.at(-2);
    if(streak===0&&first){
      if(!prepared)breaks+=nearbyHyphenCost(first,lastLine!,line,profile);
      else if(prepared.beforePreviousCost?.ending!=null)breaks+=nearbyHyphenPenalty(first,lastLine!,line,profile);
    }
  }
  if(followsLine&&cost.singleWordEnding)return Infinity;
  if(followsLine&&strandedStart)breaks+=weights.punctuation;
  if(!line.final||o.includeFinal){
    const local=prepared?undefined:previous.filter(l=>l.paragraph===line.paragraph);
    const last=prepared?.previous??local?.at(-1);
    const penultimate=prepared?.beforePrevious??local?.at(-2);
    const relation=penultimate&&last&&(o.includeFinal||!penultimate.final&&!last.final)?edgeRelation(penultimate,last,line,profile):undefined;
    if(o.rhythm==='natural'&&!o.anchorRhythm&&penultimate&&last)contour+=weights.cut*inwardCut(penultimate,last,line,o)**2;
    if(relation&&relation.projection>=profile.exposedEdge){
      if(lastCost?.shortFragment)breaks+=weights.tip;
      if(lastCost?.tinyWord)breaks+=weights.tip*(1+relation.projection);
    }
    const advance=nextRhythm&&prepared?undefined:prepareRag(o);
    const before=prepared?.rhythm??local!.reduce((costs,row,i)=>advance!(costs,row,i,local![i-1],local![i-2]),initialRhythmCosts);
    const after=nextRhythm??advance!(before,line,prepared?.count??local!.length,last,penultimate);
    rhythmCost=o.strength*(Math.min(after[0],after[1])-Math.min(before[0],before[1]))/(o.anchorRhythm ? 0.1 : 40);
    if(o.rhythm==='natural'&&relation&&penultimate&&last){
      if(relation.step)contour+=weights.stair;
      if(relation.flat&&penultimate.width/penultimate.available>profile.flatFill&&last.width/last.available>profile.flatFill&&
        line.width/line.available>profile.flatFill)contour+=weights.flat;
      const variation=Math.max(Math.abs(relation.first),Math.abs(relation.second));
      if(relation.turn&&variation>=.01&&variation<Math.min(.06,o.zone*.4))contour+=weights.shallowTurn;
      const a=prepared?.fourthPrevious??local?.at(-4),b=prepared?.thirdPrevious??local?.at(-3);
      if(a&&b&&(o.includeFinal||!a.final&&!b.final)&&bulgeProjection(a,b,penultimate,last,line,profile))contour+=weights.bulge;
    }
    if(last)adjustments+=adjustmentChange(line,last,profile);
  }
  if(breakdown){
    breakdown.contour+=contour;
    breakdown.rhythm+=rhythmCost;
    breakdown.adjustments+=adjustments;
    breakdown.breaks+=breaks;
    breakdown.length+=length;
  }
  return contour+rhythmCost+adjustments+breaks+length;
}
export function scoreLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:DocumentSnapshot['selection'],source?:TypographyContext,profile=METRIC_PROFILE,breakdown?:ScoreBreakdown,riverCost?:number):number {
  let score=options.avoidRivers?(riverCost??analyzeRivers(lines,selection,undefined,profile,source?.frames).cost):0;
  if(breakdown)breakdown.spacing+=score;
  let context=emptyContext,paragraph=-1;
  const advance=prepareRag(options);
  for(const [index,line] of lines.entries()){
    if(line.paragraph!==paragraph){context=emptyContext;paragraph=line.paragraph;}
    const rhythm=advance(context.rhythm,line,context.count,context.previous,context.beforePrevious);
    const next=lines[index+1];
    const cost=prepareLineCost(line,options,profile,source,next?.paragraph===line.paragraph?next.text:undefined);
    if(line.begin>=selection.begin&&line.begin<selection.end)score+=scoreLine(line,emptyLines,options,context,cost,rhythm,profile,breakdown);
    context=advanceScore(context,line,rhythm,cost);
  }
  return score;
}
const emptyLines:LineMeasurement[]=[];
type Divisions=ReadonlyMap<number,boolean|'approved'|'pattern'>;
type GeometryMove={line:LineMeasurement;style:number;blankHeight:number;intervention:number;characters:number};
type GeometryMoves={moves:GeometryMove[];locked:boolean};
export type SearchGeometry=Map<string,GeometryMoves>;
type Wrap={completeKey?:string};
export function optimize(snapshot: DocumentSnapshot, options: OptimizerOptions, measure: Measure, divisions: Divisions = new Map(), avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver): Candidate[] {
  return prepareSearch(snapshot,options,measure,divisions)(avoidBreaks,onCandidate,observer);
}

/** Reuse measured line options when a later pass favors different break positions. */
export function prepareSearch(snapshot:DocumentSnapshot,options:OptimizerOptions,measure:Measure,divisions:Divisions=new Map(),
  profile=METRIC_PROFILE,geometry:SearchGeometry=new Map(),measureInset=0) {
  const o = validateOptions(options);
  const advance=prepareRag(o);
  const typography = adjustments(o);
  const fit=o.fitTypography&&o.perLine&&typography.length>1?widthFitter(o,typography,profile):undefined;
  type Move = GeometryMove & {cost:LineCost};
  type MoveSet = {moves:Move[];byStyle:Move[][];paragraph:number;locked:boolean};
  type State = {parent?:State; count:number; lineY:number; score:number; intervention:number; characters:number; y:number;
    style:number; wrap?:Wrap; context:ScoringContext; hyphenCount:number; hyphenPeak:number; group?:string|number; band?:number};
  // Empty paragraphs occupy vertical space but have no visible PDF line.
  const blanks=new Map<number,{next:number;height:number}>();
  for(let i=snapshot.paragraphs.length-1;i>=0;i--){
    const paragraph=snapshot.paragraphs[i];
    const text=snapshot.text.slice(paragraph.begin,paragraph.end);
    if(text.trim())continue;
    const suffix=blanks.get(paragraph.end);
    const height=paragraph.before+paragraph.leading*text.split('\u2028').length+paragraph.after;
    blanks.set(paragraph.begin,{next:suffix?.next??paragraph.end,height:height+(suffix?.height??0)});
  }
  const initialBlank=blanks.get(0);
  const start=initialBlank?.next??0;
  const styleSlots=typography.length+6;
  function makeMove(line:LineMeasurement,style:number,characters=visibleCharacters(snapshot.text.slice(line.begin,line.end))):GeometryMove{
    const blank=blanks.get(line.next);
    return {line:blank?{...line,next:blank.next}:line,style,blankHeight:blank?.height??0,characters,
      intervention:Number(line.hyphen)+characters*adjustmentCost(line,METRIC_PROFILE)/20};
  }
  const expectedLines=o.preserveLineCount?snapshot.originalLines?.length:undefined;
  const active=(line:LineMeasurement)=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end;
  const original=new Map(snapshot.originalLines?.map(line=>[line.begin,line]));
  const measureCache=new Map<string,MoveSet>();
  const divisionsByEnd=new Map<number,boolean|'approved'|'pattern'|'discretionary'>(divisions);
  const breaks=new Set<number>([snapshot.text.length]);
  // Keep native wraps inside compounds without inserting a second hyphen.
  for(const line of original.values()){
    if(line.breakKind==='literal hyphen'&&line.end===line.next&&/[-\u2010]/u.test(snapshot.text[line.end-1])){
      breaks.add(line.end);
      divisionsByEnd.delete(line.end);
    }
  }
  // Native/PDF ranges end at the last visible character. `next` consumes spaces and breaks.
  const blockedHyphens=new Set<number>();
  if(o.hyphenate&&snapshot.text.includes('\u00ad')&&(o.forbidden.length||Object.keys(o.exceptions).length)){
    for(const {word,boundaries} of hyphenationWords(snapshot.text)){
      const forbid=o.forbidden.includes(word);
      const exception=Object.hasOwn(o.exceptions,word);
      if(forbid||exception)for(const position of boundaries){
        if(forbid||(snapshot.text[position]==='\u00ad'&&!divisionsByEnd.has(position)))blockedHyphens.add(position);
      }
    }
  }
  for(const position of blockedHyphens)divisionsByEnd.delete(position);
  for(const match of snapshot.text.matchAll(/[ \n\u2028\u00ad]/g)){
    if(match[0]==='\u00ad'){
      if(!o.hyphenate||blockedHyphens.has(match.index))continue;
      if(!divisionsByEnd.has(match.index))divisionsByEnd.set(match.index,'discretionary');
    }
    breaks.add(match.index);
  }
  if(o.hyphenate)for(const end of divisionsByEnd.keys())breaks.add(end);
  const ends=[...new Set([...breaks].map(end=>{
    while(end>0&&snapshot.text[end-1]===' ')end--;
    return end;
  }))].sort((a,b)=>a-b);
  const boundaries=ends.map(end=>{
    const division=divisionsByEnd.get(end);
    const hyphen=o.hyphenate&&Boolean(division);
    let next=end;
    if(hyphen){if(snapshot.text[next]==='\u00ad')next++;}
    else{
      while(snapshot.text[next]===' ')next++;
      if(/[\n\u2028]/.test(snapshot.text[next]??''))next++;
    }
    const breakKind:BreakKind=hyphen?(typeof division==='string'?division:'pattern'):
      snapshot.text.slice(end,next).includes('\u2028')?'forced':'space';
    return {end,next,hyphen,breakKind};
  });
  const positions=[...new Set([start,...boundaries.map(b=>b.next),...[...original.values()].map(l=>l.next),...[...blanks.values()].map(blank=>blank.next)])].sort((a,b)=>a-b);
  const paragraphs=new Map<number,number>();
  let paragraphIndex=0;
  for(const begin of positions){
    while(paragraphIndex<snapshot.paragraphs.length&&snapshot.paragraphs[paragraphIndex].end<=begin)paragraphIndex++;
    const paragraph=snapshot.paragraphs[paragraphIndex];
    if(paragraph&&begin>=paragraph.begin)paragraphs.set(begin,paragraphIndex);
  }
  const linked=snapshot.frames;
  // Affinity can advance a paragraph even when our leading estimate leaves
  // room for one more line. Preserve observed transitions in fixed-frame mode.
  const nativeBottoms=new Map<number,number>();
  const nativeStarts=new Map<number,number>();
  if(linked&&!o.allowFrameReflow){
    snapshot.originalLines?.forEach((line,index)=>{
      if(line.frameIndex!==undefined&&line.frameIndex>=0)nativeBottoms.set(line.frameIndex,index+1);
      if(line.frameIndex!==undefined&&line.frameIndex>0&&linked[line.frameIndex]?.begin===line.begin)
        nativeStarts.set(line.begin,index);
    });
  }
  const containers=linked??[{top:0,height:snapshot.frame.height,width:snapshot.frame.width,begin:0,nodeId:''}];
  const allFrames=containers.map((_,index)=>index);
  function getMoves(begin:number,onMeasure:()=>void,frameWidth=snapshot.frame.width):MoveSet{
    const cacheKey=begin+'/'+frameWidth+'/'+measureInset;
    const cached=measureCache.get(cacheKey);
    if(cached)return cached;
    const paragraph=paragraphs.get(begin)!;
    const raw=geometry.get(cacheKey)??buildGeometry(begin,onMeasure,frameWidth);
    geometry.set(cacheKey,raw);
    const group:MoveSet={moves:[],byStyle:[],paragraph,locked:raw.locked};
    let previousEnd=-1,textCost:BreakCost|undefined;
    for(const entry of raw.moves){
      const {line}=entry;
      // Geometry emits every style of a break together. They share its text costs.
      if(line.end!==previousEnd){previousEnd=line.end;textCost=prepareBreakCost(line,o,profile,snapshot);}
      const move={...entry,cost:prepareLineCost(line,o,profile,snapshot,'',textCost)};
      group.moves.push(move);
      if(!o.perLine)(group.byStyle[move.style]??=[]).push(move);
    }
    measureCache.set(cacheKey,group);
    return group;
  }
  function buildGeometry(begin:number,onMeasure:()=>void,frameWidth:number):GeometryMoves{
    const paragraph=paragraphs.get(begin)!;
    const p=snapshot.paragraphs[paragraph];
    const locked=begin<snapshot.selection.begin||begin>=snapshot.selection.end;
    const group:GeometryMoves={moves:[],locked};
    if(!p)return group;
    if(locked){
      const line=original.get(begin);
      if(line)group.moves.push(makeMove(line,-1));
      if(snapshot.originalLines)return group;
    }
    const first=begin===p.begin;
    const x=p.left+(first?p.first:0);
    const inset=locked?0:measureInset;
    const available=frameWidth-x-p.right-inset;
    if(available<=0)return group;
    const forced=snapshot.text.slice(begin,p.end).search(/[\n\u2028]/);
    const boundary=forced<0?p.end:begin+forced;
    for(let i=lowerBoundary(begin);i<boundaries.length;i++){
      const {end,next,hyphen,breakKind}=boundaries[i];
      if(end<=begin)continue;
      if(end>boundary)break;
      const final=!hyphen&&next>=boundary;
      if(locked&&hyphen)continue;
      if(!locked&&!first&&final&&breakKind!=='forced'&&isSingleWord(snapshot.text.slice(begin,end)))continue;
      let styles=locked?[{tracking:0,widthScale:1}]:typography;
      let widths=measure.widths?.(begin,end,hyphen,styles);
      // The production shaper has positive Latin advances. Leave room for
      // kerning and a removed discretionary mark before stopping this span.
      if(widths?.every(width=>width>available+24))break;
      if(fit&&!locked&&(!final||breakKind==='forced'||o.includeFinal)){
        widths??=styles.map(adjustment=>measure(begin,end,hyphen,adjustment));
        const extra=fit(widths,available);
        if(extra.length){
          styles=[...styles,...extra];
          widths.push(...(measure.widths?.(begin,end,hyphen,extra)??extra.map(adjustment=>measure(begin,end,hyphen,adjustment))));
        }
      }
      let size:number|undefined,text:string|undefined,characters=0;
      for(const [style,adjustment] of styles.entries()){
        onMeasure();
        const width=widths?.[style]??measure(begin,end,hyphen,adjustment);
        if(width>available+0.001||width<0||!Number.isFinite(width))continue;
        size??=Math.max(10,...snapshot.glyphs.filter(g=>g.begin<end&&g.end>begin).map(g=>g.size));
        if(text===undefined){
          const source=snapshot.text.slice(begin,end);
          characters=visibleCharacters(source);
          text=source.replaceAll('\u00ad','')+(hyphen?'-':'');
        }
        const height=Math.max(p.leading,size*1.2);
        const line:LineMeasurement={...adjustment,begin,end,next,text,width,available,x,y:0,height,
          measureInset:inset||undefined,
          final:final&&breakKind!=='forced',hyphen,paragraph,
          breakKind:breakKind==='forced'?breakKind:final?'paragraph':!hyphen&&/[-‐‑]$/u.test(text)?'literal hyphen':breakKind,
          geometrySource:'shaped estimate'};
        group.moves.push(makeMove(line,style,characters));
      }
    }
    return group;
  }

  // Preserve the best-scoring paths and the shortest-height path for each constrained group.
  function groupOf(path:State,stratifyHyphens:boolean){
    const last=path.context.previous;
    const staysInParagraph=last&&last.next<snapshot.paragraphs[last.paragraph].end;
    const style=!o.perLine&&staysInParagraph?path.style+1:0;
    const divisions=staysInParagraph&&o.maxHyphensPerParagraph!==undefined?path.context.divisions:0;
    // Keep room for the stricter paragraph budgets while also retaining layouts with more than three divisions.
    const hyphenClass=stratifyHyphens?
      path.hyphenPeak*hyphenClassCount+(staysInParagraph?path.hyphenCount:0):0;
    if(!linked&&expectedLines===undefined&&o.maxHyphens===null)return (divisions*hyphenClassCount**2+hyphenClass)*styleSlots+style;
    const frame=linked?.findIndex(f=>path.y<f.top+f.height)??0;
    const run=staysInParagraph&&o.maxHyphens!==null?path.context.divisionRun:0;
    return `${frame}/${expectedLines===undefined?0:path.count}/${style}/${run}/${divisions}/${hyphenClass}`;
  }
  const bandOf=(path:State)=>path.band??=interventionBand(path.intervention);
  const byPathScore=(a:State,b:State)=>a.score-b.score;
  function prune(paths:State[],limit:number,graph=false,stratifyHyphens=false):State[]{
    if(paths.length<=1)return paths;
    if(limit===1){
      const groups=new Map<string|number,{best:State;lowest:State}>();
      for(const path of paths){
        const key=path.group??=groupOf(path,stratifyHyphens);
        const group=groups.get(key);
        if(!group){groups.set(key,{best:path,lowest:path});continue;}
        if(path.score<group.best.score)group.best=path;
        if(path.y<group.lowest.y||path.y===group.lowest.y&&path.score<group.lowest.score)group.lowest=path;
      }
      return [...groups.values()].sort((a,b)=>a.best.score-b.best.score)
        .flatMap(({best,lowest})=>best===lowest?[best]:[best,lowest]);
    }
    const groups=new Map<string|number,{best:State[];lowest:State;bestIndex:number;bands?:Map<number,State>}>();
    for(let index=0;index<paths.length;index++){
      const path=paths[index];
      const key=path.group??=groupOf(path,stratifyHyphens);
      let group=groups.get(key);
      if(!group){groups.set(key,group={best:[],lowest:path,bestIndex:index,bands:graph?new Map():undefined});}
      if(path.y<group.lowest.y||path.y===group.lowest.y&&path.score<group.lowest.score)group.lowest=path;
      if(group.bands){
        const band=bandOf(path),prior=group.bands.get(band);
        if(!prior||path.score<prior.score)group.bands.set(band,path);
      }
      // Keep just the distinct paths that can fill the score slots.
      const best=group.best;
      if(best.length===limit&&path.score>=best[limit-1].score)continue;
      const duplicate=best.findIndex(other=>other.wrap===path.wrap&&(!o.perLine||other.style===path.style));
      if(duplicate>=0){
        if(path.score>=best[duplicate].score)continue;
        best.splice(duplicate,1);
      }
      let insert=best.length;
      while(insert>0&&path.score<best[insert-1].score)insert--;
      if(insert===0)group.bestIndex=index;
      best.splice(insert,0,path);
      if(best.length>limit)best.pop();
    }
    return [...groups.values()].sort((a,b)=>byPathScore(a.best[0],b.best[0])||a.bestIndex-b.bestIndex).flatMap(({best,lowest,bands})=>{
      if(bands&&best.length>1&&bands.size>1){
        const spread=[...bands.values()].sort((a,b)=>a.intervention-b.intervention);
        const retained=best.slice(0,Math.ceil(limit/2));
        for(const path of [...spread,...best]){
          if(retained.length===limit)break;
          if(!retained.includes(path))retained.push(path);
        }
        best=retained;
      }
      return best.includes(lowest)?best:[...best,lowest];
    });
  }
  function lowerBoundary(begin:number){
    let low=0,high=boundaries.length;
    while(low<high){const mid=(low+high)>>>1;if(boundaries[mid].end<=begin)low=mid+1;else high=mid;}
    return low;
  }
  return function search(avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver,window?:{baseline:LineMeasurement[];first:number;last:number}):Candidate[]{
    if(o.preserveLineCount&&expectedLines===undefined)return [];
    const stratifyHyphens=Boolean(observer?.stratifyHyphens);
    const complete=new Map<string,State>();
    const initial:State={count:0,lineY:0,score:0,intervention:0,characters:0,y:initialBlank?.height??0,style:-1,wrap:{},
      context:emptyContext,hyphenCount:0,hyphenPeak:0};
    let comparisons=0,visited=0,depth=0,layouts=0;
    let previewScore=Infinity;
    const maySample=observer?.sample??previewLimiter(LIVE_UPDATES_PER_SECOND);
    let leadersChanged=false;
    let publishedLeaders:State[]=[];
    function progress(force=false){
      if(!observer||(!force&&!maySample()))return;
      if(observer.leaders&&leadersChanged){
        leadersChanged=false;
        const leaders=bestPaths(5);
        if(leaders.length!==publishedLeaders.length||leaders.some((state,index)=>state!==publishedLeaders[index])){
          publishedLeaders=leaders;
          observer.leaders(leaders.map((state,index)=>toCandidate(state,`intermediate-${index}`)));
        }
      }
      observer.progress?.({line:depth,visited,total:snapshot.text.length,comparisons,layouts});
    }
    function toCandidate(state:State,id:string):Candidate{
      const lines=new Array<LineMeasurement>(state.count);
      for(let node=state;node.parent;node=node.parent)lines[node.count-1]={...node.context.previous!,y:node.lineY};
      // The accumulated score excludes rivers until active lines receive measured gaps.
      const score=avoidBreaks?scoreLayout(lines,o,snapshot.selection,snapshot,profile):state.score;
      return {id,lines,score,changes:lines.filter(line=>active(line)&&(line.tracking!==0||line.widthScale!==1||line.hyphen)).length,
        status:'estimated',options:o,measureInset:measureInset||undefined};
    }
    const bestPaths=(limit:number)=>{
      const sorted=[...complete.values()].sort((a,b)=>a.score-b.score);
      const hyphenLeaders=new Map<number,State>();
      if(stratifyHyphens)for(const path of sorted){
        const peak=path.hyphenPeak;
        if(!hyphenLeaders.has(peak))hyphenLeaders.set(peak,path);
      }
      const leaders=[...hyphenLeaders.values()];
      if(!observer?.graph||limit<6)return [...new Set([...leaders,...sorted])].slice(0,limit);
      const bands=new Map<number,State[]>();
      for(const path of sorted){
        const band=bandOf(path)*hyphenClassCount+path.hyphenPeak,entries=bands.get(band)??[];
        if(entries.length<(stratifyHyphens?2:4)){entries.push(path);bands.set(band,entries);}
      }
      return [...new Set([...leaders,...sorted.slice(0,Math.ceil(limit/2)),...[...bands.values()].flat(),...sorted])].slice(0,limit);
    };
    function completeKey(state:State){
      let key=state.wrap?.completeKey;
      if(key===undefined){
        const ends=[];
        for(let node=state;node.parent;node=node.parent){
          const line=node.context.previous!;
          ends.push(line.end*2+Number(line.hyphen));
        }
        key=ends.join(',');
        if(state.wrap)state.wrap.completeKey=key;
      }
      return observer?.graph?key+'/'+bandOf(state):key;
    }
    function record(state:State){
      layouts++;
      const key=completeKey(state);
      const prior=complete.get(key);
      if(!prior||state.score<prior.score){complete.set(key,state);leadersChanged=true;}
      if(complete.size>200){
        const keep=bestPaths(100);
        complete.clear();
        for(const path of keep)complete.set(completeKey(path),path);
      }
    }

    const fixed=window?new Map(window.baseline.filter((_,i)=>i<window.first||i>window.last).map(line=>[line.begin,line])):undefined;
    const reflowStart=window?.baseline[window.first].begin,reflowEnd=window?.baseline[window.last].next;
    const comparisonBudget=window?150_000:3_000_000;
    const onMeasure=()=>{if((++comparisons&127)===0)progress();};
    function pass(limit:number){
      const pending:Array<State[]|undefined>=[];
      pending[start]=[initial];
      for(const begin of positions){
        if(complete.size&&comparisons>=comparisonBudget)return;
        const paths=pending[begin];
        if(!paths)continue;
        pending[begin]=undefined;
        const pinned=fixed?.get(begin);
        const paragraph=paragraphs.get(begin)!;
        const p=snapshot.paragraphs[paragraph];
        if(!p)continue;
        const survivors=prune(paths,limit,observer?.graph,stratifyHyphens);
        const availableFrames=linked?.length&&!o.allowFrameReflow?[containers.reduce((owner,f,i)=>f.begin<=begin?i:owner,0)]:allFrames;
        const measured=new Map<number,MoveSet>();
        const extensions=new Map<Wrap,Map<number,Wrap>>();
        if(window&&!pinned&&(begin<reflowStart!||begin>=reflowEnd!))continue;
        const pruneThreshold=stratifyHyphens?limit*100:limit*12;
        const pruneInterval=stratifyHyphens?128:Math.max(32,limit*4);
        for(const state of survivors){
          // Typography variants with the same wraps share a prefix for beam deduplication.
          let children=limit>1?extensions.get(state.wrap!):undefined;
          if(limit>1&&!children){children=new Map();extensions.set(state.wrap!,children);}
          const scoring=state.context.previous?.paragraph===paragraph?state.context:emptyContext;
          const sameParagraph=scoring.count>0;
          const count=state.count+1;
          const frameY=state.y+(begin===p.begin?p.before:0);
          for(const frameIndex of availableFrames){
            const container=containers[frameIndex];
            if(container.top+container.height<state.y-.001)continue;
            let group=measured.get(frameIndex);
            if(!group){group=getMoves(begin,onMeasure,container.width);measured.set(frameIndex,group);}
            const {moves,locked,byStyle}=group;
            const eligible=!locked&&!o.perLine&&sameParagraph?(byStyle[state.style]??[]):moves;
            for(const {line,style,cost:lineCost,blankHeight,intervention,characters} of eligible){
              if(complete.size&&comparisons>=comparisonBudget)return;
              comparisons++;
              if((comparisons&127)===0)progress();
              if(pinned&&(line.next!==pinned.next||line.end!==pinned.end||line.hyphen!==pinned.hyphen||line.tracking!==pinned.tracking||line.widthScale!==pinned.widthScale))continue;
              if(window&&!pinned&&line.next>reflowEnd!)continue;
              if(!locked&&((lineCost.ending!==null&&o.maxHyphens!==null&&scoring.divisionRun>=o.maxHyphens)||
                (line.hyphen&&o.maxHyphensPerParagraph!==undefined&&scoring.divisions>=o.maxHyphensPerParagraph)))continue;
              if(expectedLines!==undefined&&(count>expectedLines||count===expectedLines&&line.next<snapshot.text.length))continue;
              let y=frameY;
              let fitHeight=line.height;
              if(linked){
                if(!o.allowFrameReflow&&line.next>(containers[frameIndex+1]?.begin??snapshot.text.length))continue;
                const observedTransition=nativeStarts.get(begin)===state.count;
                if(!observedTransition&&containers.slice(0,frameIndex).some(f=>Math.max(y,f.top)+line.height<=f.top+f.height+.001))continue;
                y=Math.max(y,container.top);
                // Leading is baseline spacing. The last line only needs room for its type.
                if(nativeBottoms.get(frameIndex)===count&&line.next===(containers[frameIndex+1]?.begin??snapshot.text.length))
                  fitHeight=Math.min(line.height,snapshot.originalLines![count-1].height);
                if(y+fitHeight>container.top+container.height+.001)continue;
              }
              if(y+fitHeight>snapshot.frame.height+0.001)continue;
              const nextY=y+line.height+(line.next>=p.end?p.after:0)+blankHeight;
              if(blankHeight&&nextY>snapshot.frame.height+0.001)continue;
              const priorInFrame=!linked||state.lineY>=container.top-.001;
              const rhythm=advance(scoring.rhythm,line,scoring.count,priorInFrame?scoring.previous:undefined,
                priorInFrame&&state.parent&&(!linked||state.parent.lineY>=container.top-.001)?scoring.beforePrevious:undefined);
              const cost=locked?0:scoreLine(line,emptyLines,o,scoring,lineCost,rhythm,profile)+(avoidBreaks?.has(line.end)&&!line.final ? .8 : 0);
              const variation=!locked&&observer?.graph&&priorInFrame&&scoring.previous&&state.characters&&
                (line.tracking!==scoring.previous.tracking||line.widthScale!==scoring.previous.widthScale)?
                Math.min(state.characters,characters)*adjustmentChange(line,scoring.previous,METRIC_PROFILE)/20:0;
              let wrap:Wrap|undefined;
              if(children){
                const end=line.end*2+Number(line.hyphen);
                wrap=children.get(end);
                if(!wrap){wrap={};children.set(end,wrap);}
              }
              const hyphenCount=stratifyHyphens?
                Math.min(looseHyphenCount,(sameParagraph?state.hyphenCount:0)+Number(!locked&&line.hyphen)):0;
              const next:State={parent:state,count,lineY:y,score:state.score+cost,
                intervention:state.intervention+(locked?0:intervention)+variation,characters:locked?0:characters,y:nextY,style,
                wrap,context:advanceScore(scoring,line,rhythm,lineCost),hyphenCount,
                hyphenPeak:Math.max(state.hyphenPeak,hyphenCount),group:undefined,band:undefined};
              visited=Math.max(visited,line.next);depth=Math.max(depth,count);
              if(line.next>=snapshot.text.length){
                if(expectedLines===undefined||count===expectedLines)record(next);
              }else{
                const bucket=pending[line.next]??=[];
                bucket.push(next);
                if(bucket.length>=pruneThreshold&&bucket.length%pruneInterval===0)
                  pending[line.next]=prune(bucket,limit,observer?.graph,stratifyHyphens);
              }
            }
          }
        }
      }
    }
    function publish(){
      if(!onCandidate||!complete.size)return;
      const best=[...complete.values()].reduce((a,b)=>a.score<=b.score?a:b);
      const candidate=toCandidate(best,'intermediate');
      if(candidate.score<previewScore){previewScore=candidate.score;onCandidate(candidate);}
    }
    progress(true);
    pass(window?4:observer?.beamWidth??2);
    publish();
    // Implicit searches use narrow beams for speed. If a narrow pass cannot
    // complete even one layout, widen it before concluding the constraints
    // are infeasible; long linked stories with widow checks can prune every
    // path that would have completed.
    if(!window&&(observer?.beamWidth===undefined||!complete.size)){progress(true);pass(32);}
    publish();
    progress(true);
    return bestPaths(observer?.graph?48:100)
      .map((state,index)=>toCandidate(state,`candidate-${index}`));
  };
}
