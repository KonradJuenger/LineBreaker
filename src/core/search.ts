import type { Adjustment, BreakKind, Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions, ScoreBreakdown } from '../shared/types';
import { validateOptions } from '../shared/options';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from './intermediate';
import { hyphenationWords } from './language';
import {breakHints,languageBreakCost} from './break-awareness';
import {analyzeRivers, bulgeProjection, describeDivision, divisionCost, divisionEnding, edgeRelation, fragmentCost, inwardCut, isSingleWord, letters, nearbyHyphenCost, paragraphCue, strandedAtStart, strandedAtEnd, wordGroupCost, type TypographyContext} from './typography';
import {METRIC_PROFILE, type MetricProfile} from './metric-profile';
import {advanceRhythm,bestRhythmCost,initialRhythmCosts,type RhythmCosts} from './rhythm';
import {adjustments,adjustmentCost,widthFitter} from './width-fit';
export {target} from './rhythm';
export interface Measure {
  (begin:number,end:number,hyphen:boolean,adjustment:Adjustment):number;
  widths?(begin:number,end:number,hyphen:boolean,adjustments:Adjustment[]):number[];
}
export interface SearchProgress {line:number;visited:number;total:number;comparisons:number;layouts:number}
interface SearchObserver {
  beamWidth?: number;
  progress?: (progress: SearchProgress) => void;
  leaders?: (candidates: Candidate[]) => void;
  sample?: () => boolean;
}
interface ScoringContext {
  previous?:LineMeasurement;beforePrevious?:LineMeasurement;thirdPrevious?:LineMeasurement;fourthPrevious?:LineMeasurement;previousCost?:LineCost;
  count:number;rhythm:RhythmCosts;divisions:number;divisionRun:number;
}
const emptyContext:ScoringContext={count:0,rhythm:initialRhythmCosts,divisions:0,divisionRun:0};
function advanceScore(context:ScoringContext,line:LineMeasurement,rhythm:RhythmCosts,cost:LineCost):ScoringContext{
  return {
    previous:line,beforePrevious:context.previous,count:context.count+1,
    thirdPrevious:context.beforePrevious,fourthPrevious:context.thirdPrevious,
    rhythm,previousCost:cost,
    divisions:context.divisions+Number(line.hyphen),
    divisionRun:cost.ending===null?0:context.divisionRun+1,
  };
}
type LineCost={contour:number;breaks:number;adjustments:number;strandedStart:boolean;ending:string|null;shortFragment:boolean;tinyWord:boolean};
function prepareLineCost(line:LineMeasurement,options:OptimizerOptions,profile:MetricProfile,context?:TypographyContext,nextText=''):LineCost{
  const ending=divisionEnding(line);
  const text=line.text??'';
  const weights=profile.weights;
  const ratio=line.width/line.available;
  const overflows=!(line.available>0)||(line.geometrySource!=='native PDF'&&ratio>1.0001);
  let contour=0,breaks=0,shortFragment=false,tinyWord=false;
  if(overflows)contour=Infinity;
  else if(!line.final||options.includeFinal){
    const shortfall=Math.max(0,1-options.zone-ratio);
    const beyondShoulder=Math.max(0,shortfall-Math.max(.025,options.tolerance));
    const setback=Math.max(0,.90-ratio);
    contour=weights.setback*setback**2+weights.zoneShortfall*shortfall**2+weights.deepShortfall*beyondShoulder**2;
  }
  if(ending!==null){
    let breakKind=line.breakKind;
    if(line.hyphen&&context?.text!==undefined){
      const {kind,before,after}=describeDivision(line,context.text,options);
      breakKind=kind;
      const minimum=Math.min(before??Infinity,after??Infinity);
      shortFragment=minimum<profile.preferredFragment;
      if(shortFragment&&kind!=='approved')breaks+=fragmentCost(minimum,profile);
    }
    breaks+=divisionCost(breakKind,profile);
  }else if(!line.final){
    const length=letters(text.match(/\S+$/u)?.[0]??'');
    tinyWord=length>0&&length<=2;
  }
  if(options.avoidShortEndings&&context)breaks+=paragraphCue(line,options,context,profile)?.cost??0;
  if(options.preferPunctuation&&!line.final){
    if(strandedAtEnd.test(text))breaks+=weights.punctuation;
    const group=wordGroupCost(line,context?.text?.slice(line.next,line.next+32)??nextText,profile);
    if(options.languageAwareness&&context?.text!==undefined){
      const hint=languageBreakCost(line,breakHints(context,options.language).get(line.end))*options.languageAwareness/2;
      breaks+=hint<0&&group===0?hint:Math.max(group,hint);
    }else{
      if(line.available>=180&&ratio>=.7&&!/[,.;:!?–—][»”’'"\])]*$/u.test(text))breaks+=weights.punctuationPreference;
      breaks+=group;
    }
  }
  return {contour,breaks,adjustments:adjustmentCost(line,profile),strandedStart:options.preferPunctuation&&strandedAtStart.test(text),ending,shortFragment,tinyWord};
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
    if(streak===0&&first)breaks+=nearbyHyphenCost(first,lastLine!,line,profile);
  }
  const text=line.text??'';
  if(line.final&&followsLine&&isSingleWord(text))return Infinity;
  if(followsLine&&strandedStart)breaks+=weights.punctuation;
  if(!line.final||o.includeFinal){
    const local=prepared?undefined:previous.filter(l=>l.paragraph===line.paragraph);
    const last=prepared?.previous??local?.at(-1);
    const penultimate=prepared?.beforePrevious??local?.at(-2);
    const relation=penultimate&&last&&(o.includeFinal||!penultimate.final&&!last.final)?edgeRelation(penultimate,last,line,profile):undefined;
    if(penultimate&&last)contour+=weights.cut*inwardCut(penultimate,last,line,o)**2;
    if(relation&&relation.projection>=profile.exposedEdge){
      if(lastCost?.shortFragment)breaks+=weights.tip;
      if(lastCost?.tinyWord)breaks+=weights.tip*(1+relation.projection);
    }
    if(o.rhythm!=='natural'||o.anchorRhythm){
      const before=prepared?.rhythm??local!.reduce((costs,row,i)=>advanceRhythm(costs,row,local![i-1],i,o,profile),initialRhythmCosts);
      const after=nextRhythm??advanceRhythm(before,line,last,prepared?.count??local!.length,o,profile);
      rhythmCost=bestRhythmCost(after,o)-bestRhythmCost(before,o);
    }else if(relation&&penultimate&&last){
      if(relation.step)contour+=weights.stair;
      if(relation.flat&&[penultimate,last,line].every(row=>row.width/row.available>profile.flatFill))contour+=weights.flat;
      const variation=Math.max(Math.abs(relation.first),Math.abs(relation.second));
      if(relation.turn&&variation>=.01&&variation<Math.min(.06,o.zone*.4))contour+=weights.shallowTurn;
      const a=prepared?.fourthPrevious??local?.at(-4),b=prepared?.thirdPrevious??local?.at(-3);
      if(a&&b&&(o.includeFinal||!a.final&&!b.final)&&bulgeProjection(a,b,penultimate,last,line,profile))contour+=weights.bulge;
    }
    if(last)adjustments+=weights.trackingChange*((line.tracking-last.tracking)/6)**2+
      weights.glyphWidthChange*((line.widthScale-last.widthScale)*100)**2;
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
export function scoreLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:DocumentSnapshot['selection'],source?:TypographyContext,profile=METRIC_PROFILE,breakdown?:ScoreBreakdown):number {
  let score=options.avoidRivers?analyzeRivers(lines,selection,undefined,profile).cost:0;
  if(breakdown)breakdown.spacing+=score;
  let context=emptyContext,paragraph=-1;
  for(const [index,line] of lines.entries()){
    if(line.paragraph!==paragraph){context=emptyContext;paragraph=line.paragraph;}
    const rhythm=advanceRhythm(context.rhythm,line,context.previous,context.count,options,profile);
    const next=lines[index+1];
    const cost=prepareLineCost(line,options,profile,source,next?.paragraph===line.paragraph?next.text:undefined);
    if(line.begin>=selection.begin&&line.begin<selection.end)score+=scoreLine(line,emptyLines,options,context,cost,rhythm,profile,breakdown);
    context=advanceScore(context,line,rhythm,cost);
  }
  return score;
}
const emptyLines:LineMeasurement[]=[];
type Divisions=ReadonlyMap<number,boolean|'approved'|'pattern'>;
export function optimize(snapshot: DocumentSnapshot, options: OptimizerOptions, measure: Measure, divisions: Divisions = new Map(), avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver): Candidate[] {
  return prepareSearch(snapshot,options,measure,divisions)(avoidBreaks,onCandidate,observer);
}

/** Reuse measured line options when a later pass favors different break positions. */
export function prepareSearch(snapshot:DocumentSnapshot,options:OptimizerOptions,measure:Measure,divisions:Divisions=new Map(),profile=METRIC_PROFILE) {
  const o = validateOptions(options);
  const typography = adjustments(o);
  const fit=o.fitTypography&&o.perLine&&typography.length>1?widthFitter(o,typography,profile):undefined;
  type Move = {line:LineMeasurement; style:number; cost:LineCost; blankHeight:number};
  type MoveSet = {moves:Move[];byStyle:Move[][];paragraph:number;locked:boolean};
  type State = {parent?:State; count:number; lineY:number; score:number; y:number; style:number; key:string; context:ScoringContext};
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
  const initial:State={count:0,lineY:0,score:0,y:initialBlank?.height??0,style:-1,key:'',context:emptyContext};
  function makeMove(line:LineMeasurement,style:number):Move{
    const blank=blanks.get(line.next);
    return {line:blank?{...line,next:blank.next}:line,style,cost:prepareLineCost(line,o,profile,snapshot),blankHeight:blank?.height??0};
  }
  const expectedLines=o.preserveLineCount?snapshot.originalLines?.length:undefined;
  const active=(line:LineMeasurement)=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end;
  const original=new Map(snapshot.originalLines?.map(line=>[line.begin,line]));
  const measureCache=new Map<string,MoveSet>();
  const divisionsByEnd=new Map<number,boolean|'approved'|'pattern'|'discretionary'>(divisions);
  const breaks=new Set<number>([snapshot.text.length]);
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
  const containers=linked??[{top:0,height:snapshot.frame.height,width:snapshot.frame.width,begin:0,nodeId:''}];
  const allFrames=containers.map((_,index)=>index);
  function getMoves(begin:number,onMeasure:()=>void,frameWidth=snapshot.frame.width):MoveSet{
    const cacheKey=begin+'/'+frameWidth;
    const cached=measureCache.get(cacheKey);
    if(cached)return cached;
    const paragraph=paragraphs.get(begin)!;
    const p=snapshot.paragraphs[paragraph];
    const locked=begin<snapshot.selection.begin||begin>=snapshot.selection.end;
    const group:MoveSet={moves:[],byStyle:[],paragraph,locked};
    measureCache.set(cacheKey,group);
    if(!p)return group;
    if(locked){
      const line=original.get(begin);
      if(line)group.moves.push(makeMove(line,-1));
      if(snapshot.originalLines)return group;
    }
    const first=begin===p.begin;
    const x=p.left+(first?p.first:0);
    const available=frameWidth-x-p.right;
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
      let size:number|undefined,text:string|undefined;
      for(const [style,adjustment] of styles.entries()){
        onMeasure();
        const width=widths?.[style]??measure(begin,end,hyphen,adjustment);
        if(width>available+0.001||width<0||!Number.isFinite(width))continue;
        size??=Math.max(10,...snapshot.glyphs.filter(g=>g.begin<end&&g.end>begin).map(g=>g.size));
        text??=snapshot.text.slice(begin,end).replaceAll('\u00ad','')+(hyphen?'-':'');
        const height=Math.max(p.leading,size*1.2);
        const line:LineMeasurement={...adjustment,begin,end,next,text,width,available,x,y:0,height,
          final:final&&breakKind!=='forced',hyphen,paragraph,
          breakKind:breakKind==='forced'?breakKind:final?'paragraph':!hyphen&&/[-‐‑]$/u.test(text)?'literal hyphen':breakKind,
          geometrySource:'shaped estimate'};
        const move=makeMove(line,style);
        group.moves.push(move);
        if(!o.perLine)(group.byStyle[style]??=[]).push(move);
      }
    }
    return group;
  }

  // Preserve the best-scoring paths and the shortest-height path for each constrained group.
  function prune(paths:State[],limit:number):State[]{
    const groups=new Map<string,{best:State[];lowest:State;seen:Set<string>}>();
    paths.sort((a,b)=>a.score-b.score);
    for(const path of paths){
      const last=path.context.previous;
      const staysInParagraph=last&&last.next<snapshot.paragraphs[last.paragraph].end;
      const frameGroup=snapshot.frames?.findIndex(f=>path.y<f.top+f.height)??0;
      const styleGroup=!o.perLine&&staysInParagraph?path.style:'';
      const hyphenGroup=staysInParagraph&&o.maxHyphens!==null?path.context.divisionRun:'';
      const budgetGroup=staysInParagraph&&o.maxHyphensPerParagraph!==undefined?path.context.divisions:'';
      const groupKey=`${frameGroup}/${expectedLines===undefined?'':path.count}/${styleGroup}/${hyphenGroup}/${budgetGroup}`;
      const identity=o.perLine&&last?path.key+'/'+path.style:path.key;
      let group=groups.get(groupKey);
      if(!group){group={best:[],lowest:path,seen:new Set()};groups.set(groupKey,group);}
      if(path.y<group.lowest.y)group.lowest=path;
      if(group.best.length>=limit||group.seen.has(identity))continue;
      group.seen.add(identity);group.best.push(path);
    }
    return [...groups.values()].flatMap(({best,lowest})=>best.includes(lowest)?best:[...best,lowest]);
  }
  function lowerBoundary(begin:number){
    let low=0,high=boundaries.length;
    while(low<high){const mid=(low+high)>>>1;if(boundaries[mid].end<=begin)low=mid+1;else high=mid;}
    return low;
  }
  return function search(avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver,window?:{baseline:LineMeasurement[];first:number;last:number}):Candidate[]{
    if(o.preserveLineCount&&expectedLines===undefined)return [];
    const complete=new Map<string,State>();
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
      return {id,lines,score,changes:lines.filter(line=>active(line)&&(line.tracking!==0||line.widthScale!==1||line.hyphen)).length,status:'estimated',options:o};
    }
    const bestPaths=(limit:number)=>[...complete.values()].sort((a,b)=>a.score-b.score).slice(0,limit);
    function record(state:State){
      layouts++;
      const prior=complete.get(state.key);
      if(!prior||state.score<prior.score){complete.set(state.key,state);leadersChanged=true;}
      if(complete.size>200){
        const keep=bestPaths(100);
        complete.clear();
        for(const path of keep)complete.set(path.key,path);
      }
    }

    const fixed=window?new Map(window.baseline.filter((_,i)=>i<window.first||i>window.last).map(line=>[line.begin,line])):undefined;
    const reflowStart=window?.baseline[window.first].begin,reflowEnd=window?.baseline[window.last].next;
    const comparisonBudget=window?150_000:3_000_000;
    const onMeasure=()=>{if((++comparisons&127)===0)progress();};
    function pass(limit:number){
      const pending=new Map<number,State[]>([[start,[initial]]]);
      for(const begin of positions){
        if(complete.size&&comparisons>=comparisonBudget)return;
        const paths=pending.get(begin);
        if(!paths)continue;
        pending.delete(begin);
        const pinned=fixed?.get(begin);
        const paragraph=paragraphs.get(begin)!;
        const p=snapshot.paragraphs[paragraph];
        if(!p)continue;
        const survivors=prune(paths,limit);
        const availableFrames=linked?.length&&!o.allowFrameReflow?[containers.reduce((owner,f,i)=>f.begin<=begin?i:owner,0)]:allFrames;
        const measured=new Map<number,MoveSet>();
        if(window&&!pinned&&(begin<reflowStart!||begin>=reflowEnd!))continue;
        for(const state of survivors){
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
            for(const {line,style,cost:lineCost,blankHeight} of eligible){
              if(complete.size&&comparisons>=comparisonBudget)return;
              comparisons++;
              if((comparisons&127)===0)progress();
              if(pinned&&(line.next!==pinned.next||line.end!==pinned.end||line.hyphen!==pinned.hyphen||line.tracking!==pinned.tracking||line.widthScale!==pinned.widthScale))continue;
              if(window&&!pinned&&line.next>reflowEnd!)continue;
              if(!locked&&((lineCost.ending!==null&&o.maxHyphens!==null&&scoring.divisionRun>=o.maxHyphens)||
                (line.hyphen&&o.maxHyphensPerParagraph!==undefined&&scoring.divisions>=o.maxHyphensPerParagraph)))continue;
              if(expectedLines!==undefined&&(count>expectedLines||count===expectedLines&&line.next<snapshot.text.length))continue;
              let y=frameY;
              if(linked){
                if(!o.allowFrameReflow&&line.next>(containers[frameIndex+1]?.begin??snapshot.text.length))continue;
                // Native flow advances only when the next line no longer fits.
                if(containers.slice(0,frameIndex).some(f=>Math.max(y,f.top)+line.height<=f.top+f.height+.001))continue;
                y=Math.max(y,container.top);
                if(y+line.height>container.top+container.height+.001)continue;
              }
              if(y+line.height>snapshot.frame.height+0.001)continue;
              const nextY=y+line.height+(line.next>=p.end?p.after:0)+blankHeight;
              if(blankHeight&&nextY>snapshot.frame.height+0.001)continue;
              const rhythm=advanceRhythm(scoring.rhythm,line,scoring.previous,scoring.count,o,profile);
              const cost=locked?0:scoreLine(line,emptyLines,o,scoring,lineCost,rhythm,profile)+(avoidBreaks?.has(line.end)&&!line.final ? .8 : 0);
              const next={parent:state,count,lineY:y,score:state.score+cost,y:nextY,style,key:`${state.key},${line.end}:${line.hyphen?1:0}`,context:advanceScore(scoring,line,rhythm,lineCost)};
              visited=Math.max(visited,line.next);depth=Math.max(depth,count);
              if(line.next>=snapshot.text.length){
                if(expectedLines===undefined||count===expectedLines)record(next);
              }else{
                const bucket=pending.get(line.next)??[];
                bucket.push(next);
                pending.set(line.next,bucket.length>=limit*12&&bucket.length%Math.max(32,limit*4)===0?prune(bucket,limit):bucket);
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
    if(!window&&observer?.beamWidth===undefined){progress(true);pass(32);}
    publish();
    progress(true);
    return bestPaths(100)
      .map((state,index)=>toCandidate(state,`candidate-${index}`)).sort((a,b)=>a.score-b.score);
  };
}
