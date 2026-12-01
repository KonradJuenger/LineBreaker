import type { Adjustment, Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions } from '../shared/types';
import { validateOptions } from '../shared/options';
import { previewLimiter } from './intermediate';
export type Measure = (begin: number, end: number, hyphen: boolean, adjustment: Adjustment) => number;
export interface SearchProgress {line:number;visited:number;total:number;comparisons:number;layouts:number}
interface SearchObserver {
  progress?: (progress: SearchProgress) => void;
  explore?: (candidate: Candidate) => void;
  sample?: () => boolean;
}
export function target(o: OptimizerOptions, index: number, width: number) {
  const pattern = o.rhythm === 'short-long' ? ['short', 'long'] : o.rhythm === 'long-short' ? ['long', 'short'] : o.pattern;
  return width * (pattern[index % pattern.length] === 'short' ? 1 - o.zone : 1);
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
export function scoreLine(line: LineMeasurement, previous: LineMeasurement[], o: OptimizerOptions,prepared?:ScoringContext): number {
  const ratio = line.width / line.available;
  if (ratio > 1.0001) return Infinity;
  let cost = line.hyphen ? 2.5 : 0;
  if(line.hyphen){let streak=prepared?.hyphens??0;if(!prepared)for(let i=previous.length-1;i>=0&&previous[i].paragraph===line.paragraph&&previous[i].hyphen;i--)streak++;cost+=40*streak*streak;}
  cost += Math.abs(line.tracking) / 15 + Math.abs(line.widthScale - 1) * 80 + Math.abs(line.fontScale - 1) * 100;
  if (line.final && !o.includeFinal) return cost + Math.max(0, 0.3 - ratio) * 30;
  const local = prepared?.local??previous.filter(l => l.paragraph === line.paragraph);
  cost += 50 * Math.max(0, 1 - o.zone - ratio) ** 2;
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
export function adjustments(o: OptimizerOptions): Adjustment[] {
  const values = (l: typeof o.tracking, normal: number) => l.enabled ? [...new Set([l.min, (l.min + l.max) / 2, l.max, Math.max(l.min, Math.min(l.max, normal))])] : [normal];
  return values(o.tracking, 0).flatMap(tracking => values(o.widthScale, 1).flatMap(widthScale => values(o.fontScale, 1).map(fontScale => ({ tracking, widthScale, fontScale }))));
}
export function optimize(snapshot: DocumentSnapshot, options: OptimizerOptions, measure: Measure, divisions: Map<number, boolean> = new Map(), avoidBreaks?:ReadonlySet<number>,onCandidate?:(candidate:Candidate)=>void,observer?:SearchObserver): Candidate[] {
  const o = validateOptions(options);
  type State = { pos: number; lines: LineMeasurement[]; score: number; hyphens: number; y: number;key:string };
  const neutral = { tracking: 0, widthScale: 1, fontScale: 1 };
  let states: State[] = [{ pos: 0, lines: [], score: 0, hyphens: 0, y: 0,key:'' }];
  const completed: State[] = [];
  let bestCompleted:State|undefined,lastReported=Infinity;
  const candidate=(s:State,id:string):Candidate=>({id,lines:s.lines,score:s.lines.reduce((cost,line,index)=>cost+scoreLine(line,s.lines.slice(0,index),o),0),changes:s.lines.filter(l=>l.tracking!==0||l.fontScale!==1||l.widthScale!==1||l.hyphen).length,status:'estimated',options:o});
  let comparisons=0,visited=0,depth=0,layouts=0;
  let trial:State|undefined,lastTrial:State|undefined;
  const maySample=observer?.sample??previewLimiter(o.previewUpdatesPerSecond||2);
  function checkpoint(summary=false){
    if(!observer||(!summary&&!maySample()))return;
    observer.progress?.({line:depth,visited,total:snapshot.text.length,comparisons,layouts});
    if(!summary&&o.previewUpdatesPerSecond>0&&observer.explore&&trial&&trial!==lastTrial){
      lastTrial=trial;
      observer.explore({...candidate(trial,'exploring'),partial:true});
    }
  }
  function prune(bucket:State[],includeTypography=true){const seen=new Set<string>();return bucket.sort((a,b)=>a.score-b.score).filter(s=>{const last=s.lines.at(-1);const key=s.key+(includeTypography&&!o.perLine&&last?`|${last.tracking}:${last.widthScale}:${last.fontScale}`:'');if(seen.has(key))return false;seen.add(key);return true;}).slice(0,100);}
  function enqueue(state:State,buckets:Map<number,State[]>){visited=Math.max(visited,state.pos);const bucket=buckets.get(state.pos)??[];bucket.push(state);if(bucket.length>=400)bucket.splice(0,bucket.length,...prune(bucket));buckets.set(state.pos,bucket);}
  function complete(state:State){layouts++;visited=Math.max(visited,state.pos);completed.push(state);if(!bestCompleted||state.score<bestCompleted.score)bestCompleted=state;if(completed.length>=400)completed.splice(0,completed.length,...prune(completed,false));}
  const sizes=new Map<string,number>();
  checkpoint(true);
  const breaks = new Set<number>([snapshot.text.length]);
  divisions=new Map(divisions);
  for (const match of snapshot.text.matchAll(/[ \n\u2028\u00ad]/g)) {if(match[0]==='\u00ad'){if(o.hyphenate){breaks.add(match.index);divisions.set(match.index,true);}}else breaks.add(match.index);}
  for (const pos of divisions.keys()) breaks.add(pos);
  // PDF/native line ranges end at the last visible character. Keep trailing
  // spaces in the story, but consume them through `next`, not the visible end.
  const ends = [...new Set([...breaks].map(end=>{while(end>0&&snapshot.text[end-1]===' ')end--;return end;}))].sort((a, b) => a - b);
  for (let iteration = 0; states.length && iteration < 500; iteration++) {
    depth=iteration+1;
    const buckets = new Map<number, State[]>();
    for (const s of states) {
      const paragraphIndex = snapshot.paragraphs.findIndex(p => s.pos >= p.begin && s.pos < p.end);
      const p = snapshot.paragraphs[paragraphIndex] ?? snapshot.paragraphs.at(-1)!;
      const first = s.pos === p.begin;
      const available = snapshot.frame.width - p.left - p.right - (first ? p.first : 0);
      const locked = s.pos < snapshot.selection.begin || s.pos >= snapshot.selection.end;
      if(locked&&snapshot.originalLines){
        const original=snapshot.originalLines.find(l=>l.begin===s.pos);
        if(original){
          const nextState={pos:original.next,lines:[...s.lines,{...original,y:s.y}],score:s.score,hyphens:original.hyphen?s.hyphens+1:0,y:s.y+original.height,key:`${s.key},${original.end}:${original.hyphen?1:0}`};
          if(nextState.pos>=snapshot.text.length)complete(nextState);
          else enqueue(nextState,buckets);
        }
        continue;
      }
      const variants = locked ? [neutral] : o.perLine ? adjustments(o) : s.lines.filter(l => l.paragraph === paragraphIndex).length ? [s.lines.at(-1)!] : adjustments(o);
      const scoring=prepareScore(s.lines,paragraphIndex,o);
      const forced = snapshot.text.slice(s.pos).search(/[\n\u2028]/);
      const boundary = forced < 0 ? snapshot.text.length : s.pos + forced;
      for (const end of ends) {
        if (end <= s.pos || end > boundary) continue;
        const hyphen = divisions.get(end) === true;
        if (hyphen && (!o.hyphenate || locked || (first?0:s.hyphens) >= o.maxHyphens)) continue;
        let next = hyphen&&snapshot.text[end]==='\u00ad'?end+1:end;
        if (!hyphen) { while (snapshot.text[next] === ' ') next++; if (/[\n\u2028]/.test(snapshot.text[next] ?? 'x')) next++; }
        const final = !hyphen && next >= boundary;
        for (const adj of variants) {
          if((++comparisons&127)===0)checkpoint();
          const width = measure(s.pos, end, hyphen, adj);
          if (width > available + 0.001) continue;
          const sizeKey=`${s.pos}:${end}`;
          let size=sizes.get(sizeKey);if(size===undefined){size=Math.max(...snapshot.glyphs.filter(g => g.begin < end && g.end > s.pos).map(g => g.size), 10);sizes.set(sizeKey,size);}
          const height = Math.max(p.leading, size * adj.fontScale * 1.2);
          const y = s.y + (first ? p.before : 0);
          if (y + height > snapshot.frame.height + 0.001) continue;
          const line: LineMeasurement = { ...adj, begin: s.pos, end, next, text: snapshot.text.slice(s.pos, end).replaceAll('\u00ad', '') + (hyphen ? '-' : ''), width, available, x: p.left + (first ? p.first : 0), y, height, final, hyphen, paragraph: paragraphIndex };
          const novelty=(avoidBreaks?.has(end) && !final) ? 0.8 : 0;
          const state = { pos: next, lines: [...s.lines, line], score: s.score + scoreLine(line, s.lines, o,scoring)+novelty, hyphens: hyphen ? s.hyphens + 1 : 0, y: y + height + (final ? p.after : 0),key:`${s.key},${end}:${hyphen?1:0}` };
          if (locked && snapshot.originalLines && !snapshot.originalLines.some(l => l.begin === line.begin && l.end === line.end)) continue;
          trial=state;
          if (next >= snapshot.text.length) {
            if (!o.preserveLineCount || state.lines.length === snapshot.originalLines?.length) complete(state);
          } else {
            enqueue(state,buckets);
          }
        }
      }
    }
    states = [...buckets.values()].flatMap(bucket=>prune(bucket));
    if (states.length > 3000) states = states.sort((a, b) => a.score - b.score).slice(0, 3000);
    if(onCandidate&&bestCompleted&&bestCompleted.score<lastReported){lastReported=bestCompleted.score;onCandidate(candidate(bestCompleted,'intermediate'));}
    checkpoint();
  }
  checkpoint(true);
  const seen = new Set<string>();
  return completed.sort((a, b) => a.score - b.score).filter(s => {
    const signature = s.lines.map(l => `${l.end}:${l.hyphen}`).join(',');
    if (seen.has(signature)) return false; seen.add(signature); return true;
  }).slice(0, 100).map((s,i)=>candidate(s,`candidate-${i}`)).sort((a,b)=>a.score-b.score);
}
