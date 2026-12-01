import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { prepareSearch } from '../core/search';
import { makeMeasure } from './shaping';
import { resolveLanguage,hyphenationWords } from '../core/language';
import { layoutKey,selectDiverseCandidates } from '../core/diversity';
import { LIVE_UPDATES_PER_SECOND, previewLimiter } from '../core/intermediate';
import { analyzeRivers,measureWordGaps } from '../core/typography';
const require = createRequire(__filename);
async function run() {
  const { snapshot, options, bindings } = workerData;
  const started=Date.now();
  const progress=(stage:string)=>parentPort!.postMessage({type:'progress',stage});
  const divisions = new Map<number, boolean>();
  if (options.hyphenate) {
    progress('Preparing hyphenation…');
    const language=resolveLanguage(snapshot,options.language);
    const hyphenopoly = await import('hyphenopoly');
    const hyphenate = await hyphenopoly.default.config({ require: [language], hyphen: '|', leftmin: options.minPrefix, rightmin: options.minSuffix, loader: (file: string, directory: URL) => readFile(new URL(file, directory)) }).get(language);
    for (const {word,boundaries} of hyphenationWords(snapshot.text)) {
      if (options.forbidden.includes(word)) continue;
      const split = options.exceptions[word] ?? hyphenate(word);
      let offset = 0;
      for (const part of split.split('|').slice(0, -1)) { offset += part.length; if (offset >= options.minPrefix && word.length - offset >= options.minSuffix) divisions.set(boundaries[offset], true); }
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
      if(candidate.score>=bestShown||!mayPreview())return;
      bestShown=candidate.score;
      show(candidate);
    };
    const explore=(candidate:import('../shared/types').Candidate)=>{
      if(bestShown===Infinity&&mayPreview())show(candidate);
    };
    const search=prepareSearch(snapshot,options,engine.measure,divisions);
    // Measure interior spaces on the shortlist rather than checking every path.
    const gapCache=new Map<string,ReturnType<typeof measureWordGaps>>();
    const rank=(candidates:import('../shared/types').Candidate[])=>options.avoidRivers?candidates.map(candidate=>{
      const lines=candidate.lines.map(line=>{
        if(line.begin<snapshot.selection.begin||line.begin>=snapshot.selection.end)return line;
        const key=`${line.begin}:${line.end}:${line.hyphen}:${line.tracking}:${line.widthScale}:${line.fontScale}`;
        let wordGaps=gapCache.get(key);
        if(!wordGaps){wordGaps=measureWordGaps(line,snapshot.text,engine.measure);gapCache.set(key,wordGaps);}
        return {...line,wordGaps};
      });
      const result=analyzeRivers(lines,snapshot.selection);
      return {...candidate,lines,rivers:result.count,score:candidate.score+result.cost};
    }).sort((a,b)=>a.score-b.score):candidates;
    let candidates=rank(search(undefined,preview,{sample,progress:report('Searching line breaks'),explore}));
    for(let pass=0;pass<2;pass++){
      const selected=selectDiverseCandidates(candidates,3,snapshot.selection);if(selected.length>=3||!selected.length)break;
      const avoid=new Set<number>(selected.flatMap(c=>c.lines.filter(l=>!l.final&&l.begin>=snapshot.selection.begin&&l.begin<snapshot.selection.end).map(l=>l.end)));
      const alternatives=rank(search(avoid,preview,{sample,progress:report(`Searching alternatives ${pass+1}/2`)}));
      const unique=new Map();for(const c of [...candidates,...alternatives].sort((a,b)=>a.score-b.score)){const key=layoutKey(c,snapshot.selection);if(!unique.has(key))unique.set(key,c);}
      candidates=[...unique.values()];
    }
    parentPort!.postMessage({candidates:candidates.map((c,index)=>({...c,id:`candidate-${index}`}))});
  }
  finally { engine.dispose(); }
}
run().catch(error => parentPort!.postMessage({ error: String(error.message ?? error) }));
