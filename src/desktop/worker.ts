import { parentPort, Worker, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { prepareSearch } from '../core/search';
import { makeMeasure } from './shaping';
import { resolveLanguage,hyphenationWords } from '../core/language';
import { layoutKey,selectDiverseCandidates } from '../core/diversity';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from '../core/intermediate';
import {measureWordGaps} from '../core/typography';
import {reportCandidate} from '../core/candidate-report';
import {METRIC_PROFILE,refinementDiscounts,refinementProfile,refinementSearchOptions,type MetricProfile} from '../core/metric-profile';
import {groupImplicitCandidates,IMPLICIT_GRAPH_EXTRAS_PER_GROUP,IMPLICIT_VARIANTS_PER_GROUP,implicitSettings,selectImplicitCandidates} from '../core/implicit-search';
import type {Candidate,DocumentSnapshot,FontBinding,OptimizerOptions,SearchMode,SearchTelemetry} from '../shared/types';

const byScore=(a:Candidate,b:Candidate)=>a.score-b.score||a.changes-b.changes;
function sendProgress(stats:SearchTelemetry){
  parentPort!.postMessage({type:'progress',stats,stage:`${stats.phase} · line ${Math.max(1,stats.line)} · ${stats.visited}/${stats.total} characters · ${stats.comparisons.toLocaleString('en-US')} checks · ${(stats.elapsedMs/1000).toFixed(1)}s`});
}
type StagePools=[Candidate[],Candidate[]];
type SearchBatch={candidates:Candidate[];stages?:StagePools};
function finish(candidates:Candidate[],stages?:StagePools){
  parentPort!.postMessage({candidates:candidates.map((candidate,index)=>({...candidate,id:'candidate-'+index})),stages});
}
function livePreview(scope:DocumentSnapshot['selection'],partitioned=false){
  const mayPreview=previewLimiter(LIVE_UPDATES_PER_SECOND);
  let leaders:{key:string;candidate:Candidate}[]=[];
  let shown:Candidate|undefined;
  let lastKey:string|undefined;
  function showNext(){
    if(!leaders.length)return;
    const last=leaders.findIndex(entry=>entry.key===lastKey);
    const entry=leaders[(last+1)%leaders.length];
    if(entry.candidate===shown||!mayPreview())return;
    shown=entry.candidate;lastKey=entry.key;
    if(partitioned)parentPort!.postMessage({type:'leaders',candidates:leaders.map(leader=>leader.candidate)});
    else parentPort!.postMessage({type:'preview',candidate:{...entry.candidate,id:'live-'+entry.key}});
  }
  function offer(candidates:Candidate[]){
    const best=new Map(leaders.map(entry=>[entry.key,entry.candidate]));
    for(const candidate of candidates){
      const key=layoutKey(candidate,scope);
      const prior=best.get(key);
      if(!prior||byScore(candidate,prior)<0)best.set(key,candidate);
    }
    leaders=[...best].sort((a,b)=>byScore(a[1],b[1])).slice(0,4).map(([key,candidate])=>({key,candidate}));
    showNext();
  }
  return {offer,showNext};
}

type Partition={index:number;count:number};
type WorkerOutput={type:'progress';stats?:SearchTelemetry}|{type:'leaders';candidates:Candidate[]}|SearchBatch|{error:string};
async function parallelImplicit(snapshot:DocumentSnapshot,count:number,started:number){
  const preview=livePreview(snapshot.selection);
  const updates=new Map<number,SearchTelemetry>();
  const mayReport=previewLimiter(LIVE_UPDATES_PER_SECOND);
  let latest:SearchTelemetry|undefined;
  function report(force=false){
    if(!latest||(!force&&!mayReport()))return;
    let comparisons=0,layouts=0;
    for(const update of updates.values()){comparisons+=update.comparisons;layouts+=update.layouts;}
    sendProgress({...latest,comparisons,layouts,elapsedMs:Date.now()-started});
  }
  const workers:Worker[]=[];
  const timer=setInterval(preview.showNext,1000/LIVE_UPDATES_PER_SECOND);
  let batches:SearchBatch[];
  try{
    const tasks=Array.from({length:count},(_,index)=>new Promise<SearchBatch>((resolve,reject)=>{
      const worker=new Worker(__filename,{workerData:{...workerData,partition:{index,count}}});
      workers.push(worker);
      worker.on('message',(message:WorkerOutput)=>{
        if('type' in message){
          if(message.type==='leaders')preview.offer(message.candidates);
          else if(message.stats){latest=message.stats;updates.set(index,latest);report();}
        }else if('error' in message)reject(new Error(message.error));
        else {preview.offer(message.candidates.slice(0,4));resolve(message);}
      });
      worker.once('error',reject);
      worker.once('exit',code=>reject(new Error(`Search worker exited (${code}).`)));
    }));
    batches=await Promise.all(tasks);
  }finally{
    clearInterval(timer);
    await Promise.all(workers.map(worker=>worker.terminate()));
  }
  report(true);
  const found=batches.flatMap(batch=>batch.candidates).sort((a,b)=>a.searchPass!-b.searchPass!);
  const stages:StagePools|undefined=workerData.prepareStages?
    [batches.flatMap(batch=>batch.stages?.[0]??[]),batches.flatMap(batch=>batch.stages?.[1]??[])]:undefined;
  finish(groupImplicitCandidates(found,snapshot.selection,implicitSettings(workerData.options),Boolean(stages)),stages);
}

async function run() {
  const {snapshot,options,bindings,mode='explicit',partition,prepareStages}=workerData as {
    snapshot:DocumentSnapshot; options:OptimizerOptions; bindings:FontBinding[]; mode?:SearchMode; partition?:Partition;prepareStages?:boolean;
  };
  const started=Date.now();
  const progress=(stage:string)=>parentPort!.postMessage({type:'progress',stage});
  const threads=Math.min(3,availableParallelism()-1);
  if(mode==='implicit'&&!partition&&snapshot.text.length>=250&&threads>1){
    progress('Preparing parallel searches…');
    return parallelImplicit(snapshot,threads,started);
  }
  const profile:MetricProfile=workerData.profile??METRIC_PROFILE;
  type Divisions=Map<number,'approved'|'pattern'>;
  const divisionCache=new Map<string,Divisions>();
  const hyphenators=new Map<string,(word:string)=>string>();
  const words=hyphenationWords(snapshot.text);
  async function loadDivisions(settings:OptimizerOptions):Promise<Divisions>{
    if(!settings.hyphenate)return new Map();
    const language=resolveLanguage(snapshot,settings.language);
    const key=[language,settings.minPrefix,settings.minSuffix].join('/');
    const cached=divisionCache.get(key);
    if(cached)return cached;
    let hyphenate=hyphenators.get(language);
    if(!hyphenate){
      const hyphenopoly=await import('hyphenopoly');
      // Hyphenopoly keeps the first limits used for each language. Apply each pass's limits below.
      const load:Promise<(word:string)=>string>|undefined=hyphenopoly.default.config({require:[language],hyphen:'|',leftmin:2,rightmin:2,
        loader:(file:string,directory:URL)=>readFile(new URL(file,directory))}).get(language);
      if(!load)throw new Error(`Could not load hyphenation patterns for ${language}.`);
      hyphenate=await load;
      hyphenators.set(language,hyphenate);
    }
    const divisions:Divisions=new Map();
    for (const {word,boundaries} of words) {
      if (settings.forbidden.includes(word)) continue;
      const split = settings.exceptions[word] ?? hyphenate(word);
      let offset = 0;
      const approved=Object.hasOwn(settings.exceptions,word);
      for (const part of split.split('|').slice(0, -1)) {
        offset += part.length;
        if (approved||offset >= settings.minPrefix && word.length - offset >= settings.minSuffix)
          divisions.set(boundaries[offset],approved?'approved':'pattern');
      }
    }
    divisionCache.set(key,divisions);
    return divisions;
  }
  const plans=mode==='implicit'?implicitSettings(options):[options];
  if(plans[0].hyphenate)progress('Preparing hyphenation…');
  const divisions=await loadDivisions(plans[0]);
  progress('Loading font measurements…');
  const engine = await makeMeasure(snapshot, bindings);
  try {
    const sample=previewLimiter(LIVE_UPDATES_PER_SECOND);
    const {offer,showNext}=livePreview(snapshot.selection,Boolean(partition));
    let comparisons=0,layouts=0;
    const report=(label:string)=>{
      let priorChecks=0,priorLayouts=0;
      return(p:import('../core/search').SearchProgress)=>{
        comparisons+=p.comparisons-priorChecks;layouts+=p.layouts-priorLayouts;priorChecks=p.comparisons;priorLayouts=p.layouts;
        const stats={...p,phase:label,comparisons,layouts,elapsedMs:Date.now()-started};
        sendProgress(stats);
        showNext();
      };
    };
    const gapCache=new Map<string,ReturnType<typeof measureWordGaps>>();
    const rank=(candidates:Candidate[],limit=24,searchPass?:number,metric=profile,evaluation=options)=>candidates.slice(0,limit).map(candidate=>{
      const lines=candidate.lines.map(line=>{
        if(line.begin<snapshot.selection.begin||line.begin>=snapshot.selection.end)return line;
        const key=[line.begin,line.end,line.hyphen,line.tracking,line.widthScale].join(':');
        let wordGaps=gapCache.get(key);
        if(!wordGaps){wordGaps=measureWordGaps(line,snapshot.text,engine.measure);gapCache.set(key,wordGaps);}
        return {...line,wordGaps,gapSource:'shaped estimate' as const};
      });
      const effective=mode==='implicit'?{...candidate,searchMode:mode,searchPass}:{...candidate,options:evaluation};
      return reportCandidate(snapshot,{...effective,lines},metric,limit>5?engine.measure:undefined);
    }).sort(byScore);
    const observe=(label:string,searchPass?:number,beamWidth?:number)=>({sample,beamWidth,progress:report(label),
      leaders:(candidates:Candidate[])=>offer(rank(candidates,5,searchPass))});
    function merge(candidates:Candidate[]){
      const unique=new Map<string,Candidate>();
      for(const candidate of candidates.sort(byScore)){
        const key=layoutKey(candidate,snapshot.selection);
        if(!unique.has(key))unique.set(key,candidate);
      }
      return [...unique.values()];
    }
    const stages:StagePools|undefined=prepareStages?[[],[]]:undefined;
    async function prepareRefinementStages(settings:OptimizerOptions,index?:number){
      if(!stages)return;
      const divisions=await loadDivisions(settings);
      const discounts=refinementDiscounts(settings);
      for(const stage of [1,2] as const){
        const refined=refinementSearchOptions(settings,stage);
        const metric=refinementProfile(stage,discounts);
        const search=prepareSearch(snapshot,refined,engine.measure,divisions,metric);
        const results=search(undefined,undefined,{sample,beamWidth:index===undefined?undefined:12,
          progress:report('Searching '+'+'.repeat(stage)+' variants')});
        const ranked=rank(results,24,index,metric,refined);
        const selected=mode==='implicit'?selectImplicitCandidates(ranked,IMPLICIT_VARIANTS_PER_GROUP+IMPLICIT_GRAPH_EXTRAS_PER_GROUP,snapshot.selection)
          .map((candidate,index)=>index<IMPLICIT_VARIANTS_PER_GROUP?candidate:{...candidate,graphOnly:true}):ranked;
        stages[stage-1].push(...selected);
      }
    }
    if(mode==='implicit'){
      const found:Candidate[]=[];
      for(const [index,settings] of plans.entries()){
        if(partition&&index%partition.count!==partition.index)continue;
        const cap=settings.maxHyphensPerParagraph;
        const budget=!settings.hyphenate?'No hyphenation':cap===undefined?'Unlimited hyphens':`Up to ${cap} per paragraph`;
        const label='Exploring permissions '+(index+1)+'/'+plans.length+' · '+budget;
        const search=prepareSearch(snapshot,settings,engine.measure,await loadDivisions(settings),profile);
        const candidates=rank(search(undefined,undefined,observe(label,index,12)),24,index);
        offer(candidates);
        found.push(...candidates);
        await prepareRefinementStages(settings,index);
      }
      if(partition)parentPort!.postMessage({candidates:found.sort(byScore),stages});
      else finish(groupImplicitCandidates(found,snapshot.selection,plans,Boolean(stages)),stages);
      return;
    }
    const enabled=options.tracking.enabled||options.widthScale.enabled;
    const base=enabled?{...options,tracking:{...options.tracking,enabled:false},widthScale:{...options.widthScale,enabled:false}}:options;
    function runSearch(settings:typeof base,label:string){
      const search=prepareSearch(snapshot,settings,engine.measure,divisions,profile);
      let candidates=rank(search(undefined,undefined,observe(label)),32);
      offer(candidates);
      const recoveries:Candidate[]=[];
      for(const candidate of candidates.slice(0,3)){
        const finding=candidate.report?.findings.filter(f=>f.cost>0||['cut','short','rhythm'].includes(f.issue))
          .sort((a,b)=>b.cost-a.cost||a.line-b.line)[0];
        if(!finding)continue;
        const location=finding.line,paragraph=candidate.lines[location].paragraph;
        let first=location,last=location;
        while(first>0&&first>location-3&&candidate.lines[first-1].paragraph===paragraph)first--;
        while(last+1<candidate.lines.length&&last<location+3&&candidate.lines[last+1].paragraph===paragraph)last++;
        const repaired=rank(search(new Set([candidate.lines[location].end]),undefined,observe('Refining line breaks'),{baseline:candidate.lines,first,last}),8);
        recoveries.push(...repaired);
        offer(repaired);
      }
      candidates=merge([...candidates,...recoveries]);
      if(candidates.length&&selectDiverseCandidates(candidates,3,snapshot.selection).length<3){
        const avoid=new Set(candidates[0].lines.filter(line=>!line.final).map(line=>line.end));
        const alternatives=rank(search(avoid,undefined,observe('Searching alternatives')),16);
        offer(alternatives);
        candidates=merge([...candidates,...alternatives]);
      }
      return candidates;
    }
    const fixed=runSearch(base,'Searching line breaks');
    let candidates=fixed;
    if(enabled){
      candidates=merge([...fixed,...runSearch(options,'Searching with typography adjustments')]);
      const best=fixed[0];
      if(best)candidates=[...candidates.filter(c=>c!==best),{...best,breakOnly:true}].sort((a,b)=>a.score-b.score||a.changes-b.changes);
    }
    if(candidates.length)await prepareRefinementStages(options);
    finish(candidates,stages);
  }
  finally { engine.dispose(); }
}
run().catch(error => parentPort!.postMessage({ error: String(error.message ?? error) }));
