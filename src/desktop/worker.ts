import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { prepareSearch } from '../core/search';
import { makeMeasure } from './shaping';
import { resolveLanguage,hyphenationWords } from '../core/language';
import { layoutKey,selectDiverseCandidates } from '../core/diversity';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from '../core/intermediate';
import {measureWordGaps} from '../core/typography';
import {reportCandidate} from '../core/candidate-report';
import {METRIC_PROFILE,type MetricProfile} from '../core/metric-profile';
const require = createRequire(__filename);
async function run() {
  const { snapshot, options, bindings } = workerData;
  const started=Date.now();
  const progress=(stage:string)=>parentPort!.postMessage({type:'progress',stage});
  const profile:MetricProfile=workerData.profile??METRIC_PROFILE;
  const divisions = new Map<number, 'approved'|'pattern'>();
  if (options.hyphenate) {
    progress('Preparing hyphenation…');
    const language=resolveLanguage(snapshot,options.language);
    const hyphenopoly = await import('hyphenopoly');
    const hyphenate = await hyphenopoly.default.config({ require: [language], hyphen: '|', leftmin: options.minPrefix, rightmin: options.minSuffix, loader: (file: string, directory: URL) => readFile(new URL(file, directory)) }).get(language);
    for (const {word,boundaries} of hyphenationWords(snapshot.text)) {
      if (options.forbidden.includes(word)) continue;
      const split = options.exceptions[word] ?? hyphenate(word);
      let offset = 0;
      const approved=Object.hasOwn(options.exceptions,word);
      for (const part of split.split('|').slice(0, -1)) {
        offset += part.length;
        if (approved||offset >= options.minPrefix && word.length - offset >= options.minSuffix)
          divisions.set(boundaries[offset],approved?'approved':'pattern');
      }
    }
  }
  progress('Loading font measurements…');
  const engine = await makeMeasure(snapshot, bindings);
  try {
    const sample=previewLimiter(LIVE_UPDATES_PER_SECOND);
    const mayPreview=previewLimiter(LIVE_UPDATES_PER_SECOND);
    let comparisons=0,layouts=0;
    const report=(label:string)=>{
      let priorChecks=0,priorLayouts=0;
      return(p:import('../core/search').SearchProgress)=>{
        comparisons+=p.comparisons-priorChecks;layouts+=p.layouts-priorLayouts;priorChecks=p.comparisons;priorLayouts=p.layouts;
        const stats={...p,phase:label,comparisons,layouts,elapsedMs:Date.now()-started};
        parentPort!.postMessage({type:'progress',stats,stage:`${label} · line ${Math.max(1,p.line)} · ${p.visited}/${p.total} characters · ${comparisons.toLocaleString('en-US')} checks · ${(stats.elapsedMs/1000).toFixed(1)}s`});
      };
    };
    let bestShown=Infinity;
    const show=(candidate:import('../shared/types').Candidate)=>parentPort!.postMessage({type:'preview',candidate});
    const preview=(candidate:import('../shared/types').Candidate)=>{
      if(candidate.score>=bestShown||bestShown!==Infinity&&!mayPreview())return;
      bestShown=candidate.score;
      show(candidate);
    };
    const explore=(candidate:import('../shared/types').Candidate)=>{
      if(bestShown===Infinity&&mayPreview())show(candidate);
    };
    const gapCache=new Map<string,ReturnType<typeof measureWordGaps>>();
    type Candidate=import('../shared/types').Candidate;
    const rank=(candidates:Candidate[],limit=24)=>candidates.slice(0,limit).map(candidate=>{
      const lines=candidate.lines.map(line=>{
        if(line.begin<snapshot.selection.begin||line.begin>=snapshot.selection.end)return line;
        const key=[line.begin,line.end,line.hyphen,line.tracking,line.widthScale,line.fontScale].join(':');
        let wordGaps=gapCache.get(key);
        if(!wordGaps){wordGaps=measureWordGaps(line,snapshot.text,engine.measure);gapCache.set(key,wordGaps);}
        return {...line,wordGaps,gapSource:'shaped estimate' as const};
      });
      return reportCandidate(snapshot,{...candidate,lines,options},profile);
    }).sort((a,b)=>a.score-b.score||a.changes-b.changes);
    function merge(candidates:Candidate[]){
      const unique=new Map<string,Candidate>();
      for(const candidate of candidates.sort((a,b)=>a.score-b.score||a.changes-b.changes)){
        const key=layoutKey(candidate,snapshot.selection);
        if(!unique.has(key))unique.set(key,candidate);
      }
      return [...unique.values()];
    }
    const enabled=options.tracking.enabled||options.widthScale.enabled||options.fontScale.enabled;
    const base=enabled?{...options,tracking:{...options.tracking,enabled:false},widthScale:{...options.widthScale,enabled:false},fontScale:{...options.fontScale,enabled:false}}:options;
    function runSearch(settings:typeof base,label:string){
      const search=prepareSearch(snapshot,settings,engine.measure,divisions);
      let candidates=rank(search(undefined,preview,{sample,progress:report(label),explore}));
      const recoveries:Candidate[]=[];
      for(const candidate of candidates.slice(0,3)){
        const finding=candidate.report?.findings.filter(f=>f.cost>0||['cut','short','rhythm'].includes(f.issue))
          .sort((a,b)=>b.cost-a.cost||a.line-b.line)[0];
        if(!finding)continue;
        const location=finding.line,paragraph=candidate.lines[location].paragraph;
        let first=location,last=location;
        while(first>0&&first>location-3&&candidate.lines[first-1].paragraph===paragraph)first--;
        while(last+1<candidate.lines.length&&last<location+3&&candidate.lines[last+1].paragraph===paragraph)last++;
        recoveries.push(...rank(search(new Set([candidate.lines[location].end]),undefined,undefined,{baseline:candidate.lines,first,last}),6));
      }
      candidates=merge([...candidates,...recoveries]);
      if(candidates.length&&selectDiverseCandidates(candidates,3,snapshot.selection).length<3){
        const avoid=new Set(candidates[0].lines.filter(line=>!line.final).map(line=>line.end));
        candidates=merge([...candidates,...rank(search(avoid,undefined,{sample,progress:report('Searching alternatives')}),12)]);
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
    parentPort!.postMessage({candidates:candidates.map((c,index)=>({...c,id:'candidate-'+index}))});
  }
  finally { engine.dispose(); }
}
run().catch(error => parentPort!.postMessage({ error: String(error.message ?? error) }));
