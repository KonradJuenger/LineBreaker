import type { Adjustment, Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions } from '../shared/types';
import { validateOptions } from '../shared/options';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from './intermediate';
import { hyphenationWords } from './language';
import { analyzeRivers } from './typography';
export interface Measure {
  (begin:number,end:number,hyphen:boolean,adjustment:Adjustment):number;
  widths?(begin:number,end:number,hyphen:boolean,adjustments:Adjustment[]):number[];
}
export interface SearchProgress {line:number;visited:number;total:number;comparisons:number;layouts:number}
interface SearchObserver {
  progress?: (progress: SearchProgress) => void;
  explore?: (candidate: Candidate) => void;
  sample?: () => boolean;
}
export function target(o: OptimizerOptions, index: number, width: number) {
  const pattern = o.rhythm === 'short-long' ? ['short', 'long'] : o.rhythm === 'long-short' ? ['long', 'short'] : o.pattern;
  const length=pattern[index % pattern.length];
  return width*(length==='short'?1-o.zone:length==='medium'?1-o.zone/2:1);
}
function rhythmCost(line:LineMeasurement,index:number,o:OptimizerOptions,phase:'short-long'|'long-short') {
  if(line.final&&!o.includeFinal)return 0;
  const short=(index%2===0)===(phase==='short-long');
  const wanted=line.available*(short?1-o.zone:1);
  return o.strength*500*Math.max(0,Math.abs(line.width-wanted)/line.available-o.tolerance)**2;
}
interface ScoringContext {local:LineMeasurement[];shortFirst:number;longFirst:number;hyphens:number}
function prepareScore(previous:LineMeasurement[],paragraph:number,o:OptimizerOptions):ScoringContext {
  const local=previous.filter(l=>l.paragraph===paragraph);let shortFirst=0,longFirst=0,hyphens=0;
  if(o.rhythm==='alternating')for(let i=0;i<local.length;i++){shortFirst+=rhythmCost(local[i],i,o,'short-long');longFirst+=rhythmCost(local[i],i,o,'long-short');}
  for(let i=previous.length-1;i>=0&&previous[i].paragraph===paragraph&&previous[i].hyphen;i--)hyphens++;
  return {local,shortFirst,longFirst,hyphens};
}
function baseLineCost(line:LineMeasurement,o:OptimizerOptions):number {
  const ratio = line.width / line.available;
  if (ratio > 1.0001) return Infinity;
  let cost = (line.hyphen ? 2.5 : 0) + (line.final ? 0 : 1.2);
  cost += Math.abs(line.tracking) / 15 + Math.abs(line.widthScale - 1) * 80 + Math.abs(line.fontScale - 1) * 100;
  if(line.final&&!o.includeFinal)return cost;
  // Let a word fall slightly outside the zone without paying the same rate
  // as a line that ends far inside the column.
  const shortfall=Math.max(0,1-o.zone-ratio);
  const beyondShoulder=Math.max(0,shortfall-Math.max(.025,o.tolerance));
  return cost+75*shortfall**2+200*beyondShoulder**2;
}
export function scoreLine(line: LineMeasurement, previous: LineMeasurement[], o: OptimizerOptions,prepared?:ScoringContext,base?:number): number {
  let cost=base??baseLineCost(line,o);
  if(line.hyphen){let streak=prepared?.hyphens??0;if(!prepared)for(let i=previous.length-1;i>=0&&previous[i].paragraph===line.paragraph&&previous[i].hyphen;i--)streak++;cost+=40*streak*streak;}
  const ratio=line.width/line.available;
  const followsLine=previous.at(-1)?.paragraph===line.paragraph;
  const text=line.text??'';
  if(o.preferPunctuation){
    if(followsLine&&/^[,.;:!?%)\]»”’]/u.test(text))cost+=3;
    if(!line.final&&/[([{«„“‘]$/u.test(text))cost+=3;
    if(!line.final&&!line.hyphen&&line.available>=180&&ratio>=.7&&!/[,.;:!?–—][»”’'"\])]*$/u.test(text))cost+=.18;
  }
  if(o.avoidShortEndings&&line.final&&followsLine){
    cost+=100*Math.max(0,.35-ratio)**2;
    if(ratio<.35&&/^\S+$/u.test(text))cost+=1.2;
  }
  if(line.final&&!o.includeFinal)return cost;
  const local = prepared?.local??previous.filter(l => l.paragraph === line.paragraph);
  if(o.rhythm==='alternating'){
    // Compare the two complete phase costs, rather than choosing an easy target per line.
    let shortFirst=prepared?.shortFirst??0,longFirst=prepared?.longFirst??0;
    if(!prepared)for(let i=0;i<local.length;i++){shortFirst+=rhythmCost(local[i],i,o,'short-long');longFirst+=rhythmCost(local[i],i,o,'long-short');}
    cost+=Math.min(shortFirst+rhythmCost(line,local.length,o,'short-long'),longFirst+rhythmCost(line,local.length,o,'long-short'))-Math.min(shortFirst,longFirst);
  }
  else if (o.rhythm !== 'natural') cost += o.strength * 500 * Math.max(0, Math.abs(line.width - target(o, local.length, line.available)) / line.available - o.tolerance) ** 2;
  else if (local.length >= 2) {
    const a = local.at(-2)!.width / local.at(-2)!.available;
    const b = local.at(-1)!.width / local.at(-1)!.available;
    if ((b - a) * (ratio - b) > 0) cost += 2;
    if (Math.abs(ratio - b) < 0.025) cost += 0.7;
  }
  if (local.length) cost += Math.abs(line.tracking - local.at(-1)!.tracking) / 40;
  return cost;
}
export function scoreLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:DocumentSnapshot['selection']):number {
  const riverCost=options.avoidRivers?analyzeRivers(lines,selection).cost:0;
  return lines.reduce((score,line,index)=>line.begin<selection.begin||line.begin>=selection.end?score:score+scoreLine(line,lines.slice(0,index),options),riverCost);
}
export function adjustments(o: OptimizerOptions): Adjustment[] {
  const values = (l: typeof o.tracking, normal: number) => l.enabled ? [...new Set([l.min, (l.min + l.max) / 2, l.max, Math.max(l.min, Math.min(l.max, normal))])] : [normal];
  return values(o.tracking, 0).flatMap(tracking => values(o.widthScale, 1).flatMap(widthScale => values(o.fontScale, 1).map(fontScale => ({ tracking, widthScale, fontScale }))));
}
export function optimize(snapshot: DocumentSnapshot, options: OptimizerOptions, measure: Measure, divisions: Map<number, boolean> = new Map(), avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver): Candidate[] {
  return prepareSearch(snapshot,options,measure,divisions)(avoidBreaks,onCandidate,observer);
}

/** Reuse measured line options when a later pass favors different break positions. */
export function prepareSearch(snapshot:DocumentSnapshot,options:OptimizerOptions,measure:Measure,divisions:Map<number,boolean>=new Map()) {
  const o = validateOptions(options);
  const typography = adjustments(o);
  type Move = {line:LineMeasurement; style:number; base:number};
  type MoveSet = {moves:Move[];byStyle:Move[][];paragraph:number;locked:boolean};
  type State = {lines:LineMeasurement[]; score:number; y:number; style:number; key:string};
  const initial:State={lines:[],score:0,y:0,style:-1,key:''};
  const expectedLines=o.preserveLineCount?snapshot.originalLines?.length:undefined;
  const active=(line:LineMeasurement)=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end;
  const original=new Map(snapshot.originalLines?.map(line=>[line.begin,line]));
  const measureCache=new Map<number,MoveSet>();
  const divisionsByEnd=new Map(divisions);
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
      divisionsByEnd.set(match.index,true);
    }
    breaks.add(match.index);
  }
  if(o.hyphenate)for(const end of divisionsByEnd.keys())breaks.add(end);
  const ends=[...new Set([...breaks].map(end=>{
    while(end>0&&snapshot.text[end-1]===' ')end--;
    return end;
  }))].sort((a,b)=>a-b);
  const boundaries=ends.map(end=>{
    const hyphen=o.hyphenate&&divisionsByEnd.get(end)===true;
    let next=end;
    if(hyphen){if(snapshot.text[next]==='\u00ad')next++;}
    else{
      while(snapshot.text[next]===' ')next++;
      if(/[\n\u2028]/.test(snapshot.text[next]??''))next++;
    }
    return {end,next,hyphen};
  });
  const positions=[...new Set([0,...boundaries.map(b=>b.next),...[...original.values()].map(l=>l.next)])].sort((a,b)=>a-b);
  function getMoves(begin:number,onMeasure:()=>void):MoveSet{
    const cached=measureCache.get(begin);
    if(cached)return cached;
    const paragraph=snapshot.paragraphs.findIndex(p=>begin>=p.begin&&begin<p.end);
    const p=snapshot.paragraphs[paragraph];
    const locked=begin<snapshot.selection.begin||begin>=snapshot.selection.end;
    const group:MoveSet={moves:[],byStyle:[],paragraph,locked};
    measureCache.set(begin,group);
    if(!p)return group;
    if(locked){
      const line=original.get(begin);
      if(line)group.moves.push({line,style:-1,base:0});
      if(snapshot.originalLines)return group;
    }
    const first=begin===p.begin;
    const x=p.left+(first?p.first:0);
    const available=snapshot.frame.width-x-p.right;
    if(available<=0)return group;
    const forced=snapshot.text.slice(begin,p.end).search(/[\n\u2028]/);
    const boundary=forced<0?p.end:begin+forced;
    for(const {end,next,hyphen} of boundaries){
      if(end<=begin)continue;
      if(end>boundary)break;
      const final=!hyphen&&next>=boundary;
      if(locked&&hyphen)continue;
      const styles=locked?[{tracking:0,widthScale:1,fontScale:1}]:typography;
      const widths=measure.widths?.(begin,end,hyphen,styles);
      let size:number|undefined,text:string|undefined;
      for(const [style,adjustment] of styles.entries()){
        onMeasure();
        const width=widths?.[style]??measure(begin,end,hyphen,adjustment);
        if(width>available+0.001||width<0||!Number.isFinite(width))continue;
        size??=Math.max(10,...snapshot.glyphs.filter(g=>g.begin<end&&g.end>begin).map(g=>g.size));
        text??=snapshot.text.slice(begin,end).replaceAll('\u00ad','')+(hyphen?'-':'');
        const height=Math.max(p.leading,size*adjustment.fontScale*1.2);
        const line={...adjustment,begin,end,next,text,width,available,x,y:0,height,final,hyphen,paragraph};
        const move={line,style,base:locked?0:baseLineCost(line,o)};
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
      const groupKey=`${expectedLines===undefined?'':path.lines.length}/${!o.perLine&&staysInParagraph?path.style:''}`;
      const identity=path.key;
      let group=groups.get(groupKey);
      if(!group){group={best:[],lowest:path,seen:new Set()};groups.set(groupKey,group);}
      if(path.y<group.lowest.y)group.lowest=path;
      if(group.best.length>=limit||group.seen.has(identity))continue;
      group.seen.add(identity);group.best.push(path);
    }
    return [...groups.values()].flatMap(({best,lowest})=>best.includes(lowest)?best:[...best,lowest]);
  }
  return function search(avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver):Candidate[]{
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
      return {id,lines,score:scoreLayout(lines,o,snapshot.selection),changes:lines.filter(line=>active(line)&&(line.tracking!==0||line.fontScale!==1||line.widthScale!==1||line.hyphen)).length,status:'estimated',options:o};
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

    function pass(limit:number){
      const pending=new Map<number,State[]>([[0,[initial]]]);
      for(const begin of positions){
        const paths=pending.get(begin);
        if(!paths)continue;
        pending.delete(begin);
        const {moves,paragraph,locked,byStyle}=getMoves(begin,()=>{if((++comparisons&127)===0)progress();});
        const p=snapshot.paragraphs[paragraph];
        if(!p||!moves.length)continue;
        const survivors=prune(paths,limit);
        if(observer?.explore&&!complete.size&&survivors[0]?.lines.length)frontier=survivors[0];
        for(const state of survivors){
          const scoring=prepareScore(state.lines,paragraph,o);
          const sameParagraph=scoring.local.length>0;
          const eligible=!locked&&!o.perLine&&sameParagraph?(byStyle[state.style]??[]):moves;
          for(const {line,style,base} of eligible){
            comparisons++;
            if((comparisons&127)===0)progress();
            if(line.hyphen&&!locked&&scoring.hyphens>=o.maxHyphens)continue;
            const count=state.lines.length+1;
            if(count>(expectedLines??500)||(count===expectedLines&&line.next<snapshot.text.length))continue;
            const y=state.y+(begin===p.begin?p.before:0);
            if(y+line.height>snapshot.frame.height+0.001)continue;
            const cost=locked?0:scoreLine(line,state.lines,o,scoring,base)+(avoidBreaks?.has(line.end)&&!line.final ? .8 : 0);
            const next={lines:[...state.lines,{...line,y}],score:state.score+cost,y:y+line.height+(line.next>=p.end?p.after:0),style,key:`${state.key},${line.end}:${line.hyphen?1:0}`};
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
    function publish(){
      if(!onCandidate||!complete.size)return;
      const best=[...complete.values()].reduce((a,b)=>a.score<=b.score?a:b);
      const candidate=toCandidate(best,'intermediate');
      if(candidate.score<previewScore){previewScore=candidate.score;onCandidate(candidate);}
    }
    progress(true);
    pass(2);
    publish();
    pass(20);
    publish();
    progress(true);
    return [...complete.values()].sort((a,b)=>a.score-b.score).slice(0,100)
      .map((state,index)=>toCandidate(state,`candidate-${index}`)).sort((a,b)=>a.score-b.score);
  };
}
