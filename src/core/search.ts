import type { Adjustment, BreakKind, Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions } from '../shared/types';
import { validateOptions } from '../shared/options';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from './intermediate';
import { hyphenationWords } from './language';
import { analyzeRivers, inwardCut, strandedAtStart, strandedAtEnd } from './typography';
import {edgeRelation} from './layout-analysis';
import {METRIC_PROFILE} from './metric-profile';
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
  explore?: (candidate: Candidate) => void;
  sample?: () => boolean;
}
interface ScoringContext {local:LineMeasurement[];count:number;rhythm:RhythmCosts;hyphens:number}
const emptyContext:ScoringContext={local:[],count:0,rhythm:initialRhythmCosts,hyphens:0};
function advanceScore(context:ScoringContext,line:LineMeasurement,rhythm:RhythmCosts):ScoringContext{
  return {
    local:[...context.local.slice(-1),line],count:context.count+1,
    rhythm,
    hyphens:line.hyphen?context.hyphens+1:0,
  };
}
function baseLineCost(line:LineMeasurement,o:OptimizerOptions,includeHyphenCost=true):number {
  const ratio = line.width / line.available;
  if (ratio > 1.0001) return Infinity;
  const divided=line.hyphen||line.breakKind==='literal hyphen';
  let cost = (includeHyphenCost&&divided ? METRIC_PROFILE.weights.hyphen : 0) + (line.final ? 0 : 1.2);
  cost += adjustmentCost(line)*(o.fitTypography ? .65 : 1);
  if(line.final&&!o.includeFinal)return cost;
  // Let a word fall slightly outside the zone without paying the same rate
  // as a line that ends far inside the column.
  const shortfall=Math.max(0,1-o.zone-ratio);
  const beyondShoulder=Math.max(0,shortfall-Math.max(.025,o.tolerance));
  return cost+75*shortfall**2+440*beyondShoulder**2;
}
export function scoreLine(line: LineMeasurement, previous: LineMeasurement[], o: OptimizerOptions,prepared?:ScoringContext,base?:number,nextRhythm?:RhythmCosts): number {
  let cost=base??baseLineCost(line,o);
  if(line.hyphen){let streak=prepared?.hyphens??0;if(!prepared)for(let i=previous.length-1;i>=0&&previous[i].paragraph===line.paragraph&&previous[i].hyphen;i--)streak++;cost+=3*streak*streak;}
  const ratio=line.width/line.available;
  const followsLine=previous.at(-1)?.paragraph===line.paragraph;
  const text=line.text??'';
  if(o.preferPunctuation){
    if(followsLine&&strandedAtStart.test(text))cost+=3;
    if(!line.final&&strandedAtEnd.test(text))cost+=3;
    if(!line.final&&!line.hyphen&&line.available>=180&&ratio>=.7&&!/[,.;:!?–—][»”’'"\])]*$/u.test(text))cost+=.18;
  }
  if(line.final&&!o.includeFinal)return cost;
  const local = prepared?.local??previous.filter(l => l.paragraph === line.paragraph);
  const count=prepared?.count??local.length;
  if(local.length>=2)cost+=600*inwardCut(local[local.length-2],local[local.length-1],line,o)**2;
  if(o.rhythm!=='natural'||o.anchorRhythm){
    const before=prepared?.rhythm??local.reduce((costs,row,i)=>advanceRhythm(costs,row,local[i-1],i,o),initialRhythmCosts);
    const after=nextRhythm??advanceRhythm(before,line,local.at(-1),count,o);
    cost+=bestRhythmCost(after,o)-bestRhythmCost(before,o);
  }else if (local.length >= 2) {
    const a=local.at(-2)!,b=local.at(-1)!;
    if((o.includeFinal||!a.final&&!b.final)){
      const relation=edgeRelation(a,b,line,Math.max(a.available,b.available,line.available,1));
      if(relation.step)cost+=.7;
      if(relation.flat&&[a,b,line].every(row=>row.width/row.available>.96))cost+=.9;
      const variation=Math.max(Math.abs(relation.first),Math.abs(relation.second));
      if(relation.turn&&variation>=.01&&variation<Math.min(.06,o.zone*.4))cost+=.55;
    }
  }
  if (local.length) cost += Math.abs(line.tracking - local.at(-1)!.tracking) / 40;
  return cost;
}
export function scoreLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:DocumentSnapshot['selection'],includeHyphenCost=true):number {
  let score=options.avoidRivers?analyzeRivers(lines,selection).cost:0;
  let context=emptyContext,paragraph=-1;
  for(const line of lines){
    if(line.paragraph!==paragraph){context=emptyContext;paragraph=line.paragraph;}
    const rhythm=advanceRhythm(context.rhythm,line,context.local.at(-1),context.count,options);
    if(line.begin>=selection.begin&&line.begin<selection.end)score+=scoreLine(line,context.local,options,context,baseLineCost(line,options,includeHyphenCost),rhythm);
    context=advanceScore(context,line,rhythm);
  }
  return score;
}
type Divisions=ReadonlyMap<number,boolean|'approved'|'pattern'>;
export function optimize(snapshot: DocumentSnapshot, options: OptimizerOptions, measure: Measure, divisions: Divisions = new Map(), avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver): Candidate[] {
  return prepareSearch(snapshot,options,measure,divisions)(avoidBreaks,onCandidate,observer);
}

/** Reuse measured line options when a later pass favors different break positions. */
export function prepareSearch(snapshot:DocumentSnapshot,options:OptimizerOptions,measure:Measure,divisions:Divisions=new Map()) {
  const o = validateOptions(options);
  const typography = adjustments(o);
  const fit=o.fitTypography&&o.perLine&&typography.length>1?widthFitter(o,typography):undefined;
  type Move = {line:LineMeasurement; style:number; base:number; blankHeight:number};
  type MoveSet = {moves:Move[];byStyle:Move[][];paragraph:number;locked:boolean};
  type State = {lines:LineMeasurement[]; score:number; y:number; style:number; key:string; context:ScoringContext};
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
  const initial:State={lines:[],score:0,y:initialBlank?.height??0,style:-1,key:'',context:emptyContext};
  function makeMove(line:LineMeasurement,style:number,base:number):Move{
    const blank=blanks.get(line.next);
    return {line:blank?{...line,next:blank.next}:line,style,base,blankHeight:blank?.height??0};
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
  function getMoves(begin:number,onMeasure:()=>void,frameWidth=snapshot.frame.width):MoveSet{
    const cacheKey=begin+'/'+frameWidth;
    const cached=measureCache.get(cacheKey);
    if(cached)return cached;
    const paragraph=snapshot.paragraphs.findIndex(p=>begin>=p.begin&&begin<p.end);
    const p=snapshot.paragraphs[paragraph];
    const locked=begin<snapshot.selection.begin||begin>=snapshot.selection.end;
    const group:MoveSet={moves:[],byStyle:[],paragraph,locked};
    measureCache.set(cacheKey,group);
    if(!p)return group;
    if(locked){
      const line=original.get(begin);
      if(line)group.moves.push(makeMove(line,-1,0));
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
        const move=makeMove(line,style,locked?0:baseLineCost(line,o));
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
      const last=path.lines.at(-1);
      const staysInParagraph=last&&last.next<snapshot.paragraphs[last.paragraph].end;
      const frameGroup=snapshot.frames?.findIndex(f=>path.y<f.top+f.height)??0;
      const groupKey=`${frameGroup}/${expectedLines===undefined?'':path.lines.length}/${!o.perLine&&staysInParagraph?path.style:''}`;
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
    let frontier:State|undefined,shownFrontier:State|undefined;
    const maySample=observer?.sample??previewLimiter(LIVE_UPDATES_PER_SECOND);
    const previewFloor=Math.max(.35,1-o.zone-Math.max(.09,2*o.tolerance));
    function progress(force=false){
      if(!observer||(!force&&!maySample()))return;
      observer.progress?.({line:depth,visited,total:snapshot.text.length,comparisons,layouts});
      if(!force&&!complete.size&&observer.explore&&frontier&&frontier!==shownFrontier){
        shownFrontier=frontier;
        if(frontier.lines.every(line=>line.final||!active(line)||line.width>=previewFloor*line.available)){
          observer.explore({...toCandidate(frontier,'exploring'),partial:true});
        }
      }
    }
    function toCandidate(state:State,id:string):Candidate{
      const lines=state.lines;
      return {id,lines,score:scoreLayout(lines,o,snapshot.selection),changes:lines.filter(line=>active(line)&&(line.tracking!==0||line.widthScale!==1||line.hyphen)).length,status:'estimated',options:o};
    }
    function record(state:State){
      layouts++;
      const prior=complete.get(state.key);
      if(!prior||state.score<prior.score)complete.set(state.key,state);
      if(complete.size>200){
        const keep=[...complete.values()].sort((a,b)=>a.score-b.score).slice(0,100);
        complete.clear();
        for(const path of keep)complete.set(path.key,path);
      }
    }

    const fixed=window?new Map(window.baseline.filter((_,i)=>i<window.first||i>window.last).map(line=>[line.begin,line])):undefined;
    const reflowStart=window?.baseline[window.first].begin,reflowEnd=window?.baseline[window.last].next;
    const comparisonBudget=window?100_000:2_000_000;
    function pass(limit:number){
      const pending=new Map<number,State[]>([[start,[initial]]]);
      for(const begin of positions){
        if(complete.size&&comparisons>=comparisonBudget)return;
        const paths=pending.get(begin);
        if(!paths)continue;
        pending.delete(begin);
        const pinned=fixed?.get(begin);
        const paragraph=snapshot.paragraphs.findIndex(p=>begin>=p.begin&&begin<p.end);
        const p=snapshot.paragraphs[paragraph];
        if(!p)continue;
        const survivors=prune(paths,limit);
        if(observer?.explore&&!complete.size&&survivors[0]?.lines.length)frontier=survivors[0];
        for(const state of survivors){
          const containers=snapshot.frames??[{top:0,height:snapshot.frame.height,width:snapshot.frame.width,begin:0,nodeId:''}];
          for(const [frameIndex,container] of containers.entries()){
            if(container.top+container.height<state.y-.001)continue;
            if(snapshot.frames&&!o.allowFrameReflow){
              const owner=containers.reduce((owner,f,i)=>f.begin<=begin?i:owner,0);
              if(frameIndex!==owner)continue;
            }
            const {moves,locked,byStyle}=getMoves(begin,()=>{if((++comparisons&127)===0)progress();},container.width);
            const scoring=state.lines.at(-1)?.paragraph===paragraph?state.context:emptyContext;
            const sameParagraph=scoring.local.length>0;
            if(window&&!pinned&&(begin<reflowStart!||begin>=reflowEnd!))continue;
            const eligible=!locked&&!o.perLine&&sameParagraph?(byStyle[state.style]??[]):moves;
            for(const {line,style,base,blankHeight} of eligible){
              if(complete.size&&comparisons>=comparisonBudget)return;
              comparisons++;
              if((comparisons&127)===0)progress();
              if(pinned&&(line.next!==pinned.next||line.end!==pinned.end||line.hyphen!==pinned.hyphen||line.tracking!==pinned.tracking||line.widthScale!==pinned.widthScale))continue;
              if(window&&!pinned&&line.next>reflowEnd!)continue;
              if(line.hyphen&&!locked&&o.maxHyphens!==null&&scoring.hyphens>=o.maxHyphens)continue;
              const count=state.lines.length+1;
              if(expectedLines!==undefined&&(count>expectedLines||count===expectedLines&&line.next<snapshot.text.length))continue;
              let y=state.y+(begin===p.begin?p.before:0);
              if(snapshot.frames){
                if(!o.allowFrameReflow&&line.next>(containers[frameIndex+1]?.begin??snapshot.text.length))continue;
                // Native flow advances only when the next line no longer fits.
                if(containers.slice(0,frameIndex).some(f=>Math.max(y,f.top)+line.height<=f.top+f.height+.001))continue;
                y=Math.max(y,container.top);
                if(y+line.height>container.top+container.height+.001)continue;
              }
              if(y+line.height>snapshot.frame.height+0.001)continue;
              const nextY=y+line.height+(line.next>=p.end?p.after:0)+blankHeight;
              if(blankHeight&&nextY>snapshot.frame.height+0.001)continue;
              const rhythm=advanceRhythm(scoring.rhythm,line,scoring.local.at(-1),scoring.count,o);
              const cost=locked?0:scoreLine(line,state.lines,o,scoring,base,rhythm)+(avoidBreaks?.has(line.end)&&!line.final ? .8 : 0);
              const next={lines:[...state.lines,{...line,y}],score:state.score+cost,y:nextY,style,key:`${state.key},${line.end}:${line.hyphen?1:0}`,context:advanceScore(scoring,line,rhythm)};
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
    if(!window&&observer?.beamWidth===undefined)pass(20);
    publish();
    progress(true);
    return [...complete.values()].sort((a,b)=>a.score-b.score).slice(0,100)
      .map((state,index)=>toCandidate(state,`candidate-${index}`)).sort((a,b)=>a.score-b.score);
  };
}
