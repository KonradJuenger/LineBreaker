import { parentPort, Worker, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { prepareSearch,type Measure,type SearchGeometry } from '../core/search';
import { makeMeasure } from './shaping';
import { resolveLanguage,hyphenationWords } from '../core/language';
import { graphKey,layoutKey,selectDiverseCandidates } from '../core/diversity';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from '../core/intermediate';
import {measureWordGaps,paragraphHyphenCounts} from '../core/typography';
import {reportCandidate} from '../core/candidate-report';
import {METRIC_PROFILE,refinementDiscounts,refinementProfile,refinementSearchOptions,type MetricProfile} from '../core/metric-profile';
import {refineTracking,refinementTrackingLimit} from '../core/tracking-refinement';
import {geometryVariants,groupImplicitCandidates,implicitSettings,selectScenarioCandidates,type ImplicitHyphenBudget} from '../core/implicit-search';
import type {Candidate,DocumentSnapshot,FontBinding,OptimizerOptions,SearchMode,SearchTelemetry} from '../shared/types';

const byScore=(a:Candidate,b:Candidate)=>a.score-b.score||a.changes-b.changes;
function sendProgress(stats:SearchTelemetry){
  parentPort!.postMessage({type:'progress',stats,stage:`${stats.phase} · line ${Math.max(1,stats.line)} · ${stats.visited}/${stats.total} characters · ${stats.comparisons.toLocaleString('en-US')} checks · ${(stats.elapsedMs/1000).toFixed(1)}s`});
}
type StagePools=[Candidate[],Candidate[]];
type SearchBatch={candidates:Candidate[];stages?:StagePools;frontier?:Candidate[]};
function finish(candidates:Candidate[],stages?:StagePools){
  parentPort!.postMessage({candidates:candidates.map((candidate,index)=>({...candidate,id:'candidate-'+index})),stages});
}
function makeRanker(snapshot:DocumentSnapshot,options:OptimizerOptions,mode:SearchMode,profile:MetricProfile,measure:Measure){
  const gapCache=new Map<string,ReturnType<typeof measureWordGaps>>();
  const scored=new Map<string,Candidate>();
  return (candidates:Candidate[],limit=24,searchPass?:number,metric=profile,evaluation=options)=>candidates.slice(0,limit).map(candidate=>{
    const effective=mode==='implicit'?{...candidate,searchMode:mode,searchPass}:{...candidate,options:evaluation};
    const detail=limit>5;
    const key=[metric.id,Number(detail),graphKey(candidate,snapshot.frames)].join('/');
    const prior=scored.get(key);
    if(prior)return {...effective,lines:prior.lines,report:prior.report,score:prior.score,
      scoreBreakdown:prior.scoreBreakdown,comparison:prior.comparison,rivers:prior.rivers};
    const lines=candidate.lines.map(line=>{
      if(line.begin<snapshot.selection.begin||line.begin>=snapshot.selection.end)return line;
      const key=[line.begin,line.end,line.hyphen,line.tracking,line.widthScale].join(':');
      let wordGaps=gapCache.get(key);
      if(!wordGaps){wordGaps=measureWordGaps(line,snapshot.text,measure);gapCache.set(key,wordGaps);}
      return {...line,wordGaps,gapSource:'shaped estimate' as const};
    });
    const result=reportCandidate(snapshot,{...effective,lines},metric,detail?measure:undefined);
    if(scored.size>=512)scored.delete(scored.keys().next().value!);
    scored.set(key,result);
    return result;
  }).sort(byScore);
}
function polish(snapshot:DocumentSnapshot,finalists:Candidate[],measure:Measure){
  const polished:Candidate[]=[];
  for(const entry of finalists){
    const fit=refineTracking(entry.lines,entry.options,snapshot,measure);
    if(!fit)continue;
    const tracking=entry.options.tracking.enabled?entry.options.tracking:
      {enabled:true,min:-refinementTrackingLimit,max:refinementTrackingLimit};
    const options={...entry.options,tracking,perLine:true};
    for(const amount of [.25,.5,1]){
      const lines=fit.lines.map((line,i)=>{
        const original=entry.lines[i];
        if(line===original||amount===1)return line;
        return {...line,width:original.width+amount*(line.width-original.width),
          tracking:original.tracking+amount*(line.tracking-original.tracking)};
      });
      const changes=lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end&&
        (line.hyphen||line.tracking!==0||line.widthScale!==1)).length;
      polished.push({...entry,options,lines,changes});
    }
  }
  return polished;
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

type Partition={index:number;count:number;splitZones:boolean};
type WorkerOutput={type:'progress';stats?:SearchTelemetry}|{type:'leaders'|'graph';candidates:Candidate[]}|SearchBatch|{error:string};
function liveGraph(snapshot:DocumentSnapshot,budget:ImplicitHyphenBudget){
  const maySend=previewLimiter(LIVE_UPDATES_PER_SECOND);
  const seen=new Set<string>();
  const published=new Set<string>();
  let retained:Candidate[]=[];
  let pending:Candidate[]=[];
  function flush(){
    if(!pending.length||!maySend())return;
    retained=selectScenarioCandidates([...retained,...pending],64,snapshot.selection,snapshot.frames);
    pending=[];
    const additions=retained.filter(candidate=>!published.has(candidate.id));
    for(const candidate of additions)published.add(candidate.id);
    if(additions.length)parentPort!.postMessage({type:'graph',candidates:additions});
  }
  function offer(candidates:Candidate[]){
    for(const candidate of candidates){
      if(candidate.partial||!candidate.comparison)continue;
      if(budget!==undefined&&candidate.comparison.hyphens>budget){
        const active=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
        if([...paragraphHyphenCounts(active).values()].some(count=>count>budget))continue;
      }
      const id=candidate.id.startsWith('live-')?candidate.id:'live-'+graphKey(candidate,snapshot.frames);
      if(seen.has(id))continue;
      seen.add(id);
      pending.push({...candidate,id,report:undefined,pdf:undefined});
    }
    flush();
  }
  return {offer,flush,get candidates(){return selectScenarioCandidates([...retained,...pending],64,snapshot.selection,snapshot.frames);}};
}
async function parallelImplicit(snapshot:DocumentSnapshot,geometries:ReturnType<typeof geometryVariants>,count:number,splitZones:boolean,started:number){
  const preview=livePreview(snapshot.selection);
  const graph=liveGraph(snapshot,workerData.liveHyphenBudget);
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
  const timer=setInterval(()=>{preview.showNext();graph.flush();},1000/LIVE_UPDATES_PER_SECOND);
  let batches:SearchBatch[];
  try{
    const tasks=Array.from({length:count},(_,index)=>new Promise<SearchBatch>((resolve,reject)=>{
      const worker=new Worker(__filename,{workerData:{...workerData,partition:{index,count,splitZones}}});
      workers.push(worker);
      worker.on('message',(message:WorkerOutput)=>{
        if('type' in message){
          if(message.type==='leaders')preview.offer(message.candidates);
          else if(message.type==='graph')graph.offer(message.candidates);
          else if(message.type==='progress'&&message.stats){latest=message.stats;updates.set(index,latest);report();}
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
  const found=batches.flatMap(batch=>batch.candidates).sort((a,b)=>a.searchPass!-b.searchPass!);
  if(splitZones&&found.length){
    // Both lanes contribute to the same set of finalists for each measure.
    const options:OptimizerOptions=workerData.options;
    const engine=await makeMeasure(snapshot,workerData.bindings);
    try{
      const insets=geometries.filter(variant=>!variant.zoneFreedom).map(variant=>variant.measureInset);
      const limit=3*geometries.length/insets.length;
      const rank=makeRanker(snapshot,options,'implicit',workerData.profile??METRIC_PROFILE,engine.measure);
      for(const inset of insets){
        const pool=found.filter(candidate=>(candidate.measureInset??0)===inset);
        const finalists=selectScenarioCandidates(pool,limit,snapshot.selection,snapshot.frames);
        const polished=polish(snapshot,finalists,engine.measure);
        found.push(...rank(polished,polished.length));
      }
    }finally{engine.dispose();}
  }
  report(true);
  const stages:StagePools|undefined=workerData.prepareStages?
    [batches.flatMap(batch=>batch.stages?.[0]??[]),batches.flatMap(batch=>batch.stages?.[1]??[])]:undefined;
  const archived=[...batches.flatMap(batch=>batch.frontier??[]),...graph.candidates,...(stages?.flat()??[])];
  finish(groupImplicitCandidates(found,snapshot.selection,implicitSettings(workerData.options),Boolean(stages),archived,snapshot.frames),stages);
}

async function run() {
  const {snapshot,options,bindings,mode='explicit',partition,prepareStages}=workerData as {
    snapshot:DocumentSnapshot; options:OptimizerOptions; bindings:FontBinding[]; mode?:SearchMode; partition?:Partition;prepareStages?:boolean;
  };
  const started=Date.now();
  const progress=(stage:string)=>parentPort!.postMessage({type:'progress',stage});
  const geometries=mode==='implicit'?geometryVariants(snapshot,options.zone):[];
  const measures=(geometries.at(-1)?.measureIndex??0)+1;
  if(mode==='implicit'&&!partition&&snapshot.text.length>=250){
    const cores=availableParallelism()-1;
    // Keep the requested depth and its soft limits together so they reuse fitted widths.
    const splitZones=snapshot.text.length>=750&&cores>=measures*2;
    const threads=Math.min(cores,measures*(splitZones?2:1));
    if(threads>1){
      progress('Preparing parallel searches…');
      return parallelImplicit(snapshot,geometries,threads,splitZones,started);
    }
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
    const geometryPools=new Map<string,SearchGeometry>();
    function prepare(settings:OptimizerOptions,allowed:Divisions,metric=profile,inset=0){
      const fitted=settings.fitTypography&&settings.perLine&&settings.tracking.enabled;
      const key=JSON.stringify({...settings,maxHyphens:null,maxHyphensPerParagraph:undefined,
        zone:fitted?settings.zone:undefined,zoneSlack:undefined,
        fittedWeights:fitted?[metric.weights.tracking,metric.weights.glyphWidth]:undefined});
      let geometry=geometryPools.get(key);
      if(!geometry){geometry=new Map();geometryPools.set(key,geometry);}
      return prepareSearch(snapshot,settings,engine.measure,allowed,metric,geometry,inset);
    }
    const sample=previewLimiter(LIVE_UPDATES_PER_SECOND);
    const preview=livePreview(snapshot.selection,Boolean(partition));
    const graph=mode==='implicit'?liveGraph(snapshot,workerData.liveHyphenBudget):undefined;
    const offer=(candidates:Candidate[])=>{preview.offer(candidates);graph?.offer(candidates);};
    let comparisons=0,layouts=0;
    const report=(label:string)=>{
      let priorChecks=0,priorLayouts=0;
      return(p:import('../core/search').SearchProgress)=>{
        comparisons+=p.comparisons-priorChecks;layouts+=p.layouts-priorLayouts;priorChecks=p.comparisons;priorLayouts=p.layouts;
        const stats={...p,phase:label,comparisons,layouts,elapsedMs:Date.now()-started};
        sendProgress(stats);
        preview.showNext();
        graph?.flush();
      };
    };
    const rank=makeRanker(snapshot,options,mode,profile,engine.measure);
    const observe=(label:string,searchPass?:number,beamWidth?:number,tag?:(candidate:Candidate)=>Candidate,stratifyHyphens=false)=>
      ({sample,beamWidth,stratifyHyphens,graph:mode==='implicit',progress:report(label),
        leaders:(candidates:Candidate[])=>offer(rank(tag?candidates.map(tag):candidates,5,searchPass))});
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
        const search=prepare(refined,divisions,metric);
        const results=search(undefined,undefined,{sample,graph:mode==='implicit',beamWidth:index===undefined?undefined:12,
          progress:report('Searching '+'+'.repeat(stage)+' variants')});
        const ranked=rank(results,24,index,metric,refined);
        stages[stage-1].push(...ranked);
      }
    }
    if(mode==='implicit'){
      const found:Candidate[]=[];
      const perMeasure=geometries.length/measures;
      const variants=geometries.map((variant,index)=>({...variant,order:index%perMeasure})).filter(variant=>{
        if(!partition)return true;
        const lane=partition.splitZones?variant.measureIndex*2+Number(variant.zone!==options.zone):variant.measureIndex;
        return lane%partition.count===partition.index;
      });
      const base=plans[0];
      const [hyphens,tracking,fitted,wide]=plans.filter(plan=>plan.hyphenate&&plan.maxHyphensPerParagraph===undefined);
      const uniform={...tracking,perLine:false};
      const families=[
        {settings:hyphens,label:'Testing hyphenation',beam:3,referenceBeam:7},
        {settings:uniform,label:'Testing uniform tracking',beam:1,referenceBeam:2},
        {settings:tracking,label:'Fitting line tracking',beam:2,referenceBeam:4},
        {settings:fitted,label:'Fitting line typography',beam:2,referenceBeam:4},
        {settings:wide,label:'Exploring wider typography limits',beam:1,referenceBeam:3},
      ];
      async function sampleGeometry(settings:OptimizerOptions,variant:typeof variants[number],beam:number,label:string,limit:number,pass:number){
        const index=pass*measures+variant.measureIndex;
        const search=prepare({...settings,zone:variant.zone,zoneSlack:variant.zoneSlack},await loadDivisions(settings),profile,variant.measureInset);
        const tag=(candidate:Candidate)=>({...candidate,referenceZone:options.zone,zoneFreedom:variant.zoneFreedom});
        const phase=`${label} · ${+(variant.zone*100).toFixed(1)}% zone${variant.zoneSlack?` ± ${variant.zoneSlack*100} pp`:''}${variant.measureInset?` · −${variant.measureInset.toFixed(1)} pt`:''}`;
        const results=rank(search(undefined,undefined,observe(phase,index,beam,tag,settings.hyphenate)).map(tag),limit,index);
        offer(results);
        found.push(...results);
      }
      const first=variants.find(variant=>!variant.zoneFreedom);
      if(first)await sampleGeometry(base,first,2,'Finding the first wraps',16,0);
      for(const variant of variants)await sampleGeometry(base,variant,6,'Testing breakpoints',24,1+variant.order);
      for(const variant of variants){
        const reference=!variant.zoneFreedom&&!variant.measureInset;
        for(const [index,family] of families.entries()){
          const pass=1+perMeasure+variant.order*families.length+index;
          await sampleGeometry(family.settings,variant,reference?family.referenceBeam:family.beam,family.label,reference?40:24,pass);
        }
      }
      if(!partition?.splitZones){
        const finalists=selectScenarioCandidates(found,variants.length*3,snapshot.selection,snapshot.frames);
        if(finalists.length)progress('Refining the best wraps…');
        const polished=polish(snapshot,finalists,engine.measure);
        const scoredPolish=rank(polished,polished.length);
        offer(scoredPolish);
        found.push(...scoredPolish);
      }
      const frontier=graph?.candidates??[];
      if(partition)parentPort!.postMessage({candidates:found.sort(byScore),stages,frontier});
      else finish(groupImplicitCandidates(found,snapshot.selection,plans,Boolean(stages),[...frontier,...(stages?.flat()??[])],snapshot.frames),stages);
      return;
    }
    const enabled=options.tracking.enabled||options.widthScale.enabled;
    const base=enabled?{...options,tracking:{...options.tracking,enabled:false},widthScale:{...options.widthScale,enabled:false}}:options;
    function runSearch(settings:typeof base,label:string){
      const search=prepare(settings,divisions);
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
