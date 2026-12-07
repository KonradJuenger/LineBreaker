import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {Worker} from 'node:worker_threads';
import {corpus} from '../tests/quality-corpus.mjs';

const {values}=parseArgs({options:{
  suite:{type:'string',default:'quick'}, case:{type:'string'}, profile:{type:'string'},
  out:{type:'string',default:'.flatterwerk/quality'}, legacy:{type:'string',default:'.flatterwerk/flattersatz-legacy-worker.cjs'},
  serif:{type:'string'}, sans:{type:'string'},
  text:{type:'string'}, language:{type:'string',default:'en-us'}, width:{type:'string'}, awareness:{type:'string',default:'0'},
}});
if(!['quick','full'].includes(values.suite))throw new Error('Use --suite quick or --suite full.');
if(!['0','1','2'].includes(values.awareness))throw new Error('Use --awareness 0, 1 or 2.');
const work=resolve('.flatterwerk');
const out=resolve(values.out);
await Promise.all([mkdir(work,{recursive:true}),mkdir(out,{recursive:true})]);
const workerFile=join(work,'quality-worker.cjs');
const toolsFile=join(work,'quality-tools.cjs');
const buildOptions={bundle:true,platform:'node',format:'cjs',packages:'external'};
await Promise.all([
  build({...buildOptions,entryPoints:['src/desktop/worker.ts'],outfile:workerFile}),
  build({...buildOptions,outfile:toolsFile,stdin:{contents:[
    "export {DEFAULTS} from './src/shared/options';",
    "export {METRIC_PROFILE} from './src/core/metric-profile';",
    "export {reportCandidate} from './src/core/candidate-report';",
    "export {greedyLayout} from './src/core/greedy';",
    "export {makeMeasure} from './src/desktop/shaping';",
  ].join('\n'),resolveDir:process.cwd()}}),
]);
const require=createRequire(import.meta.url);
const {DEFAULTS,METRIC_PROFILE,reportCandidate,greedyLayout,makeMeasure}=require(toolsFile);
const overrides=values.profile?JSON.parse(await readFile(values.profile,'utf8')):{};
const profile={...METRIC_PROFILE,...overrides,weights:{...METRIC_PROFILE.weights,...overrides.weights}};
for(const [key,value] of Object.entries(profile.weights))if(!Number.isFinite(value)||value<0)throw new Error('Invalid weight '+key);
for(const [key,value] of Object.entries(profile))if(!['weights','id'].includes(key)&&(!Number.isFinite(value)||value<=0))throw new Error('Invalid threshold '+key);
const fontRoot=join(process.env.WINDIR??'C:/Windows','Fonts');
const fonts=[{family:'Georgia',path:resolve(values.serif??join(fontRoot,'georgia.ttf'))},
  {family:'Arial',path:resolve(values.sans??join(fontRoot,'arial.ttf'))}];
const legacy=resolve(values.legacy);
const hasLegacy=existsSync(legacy);
if(!hasLegacy)console.log('Legacy comparison unavailable. Pass --legacy with a pre-rewrite worker bundle.');
if(!['de','en-us','en-gb'].includes(values.language))throw new Error('Use --language de, en-us, or en-gb.');
if(values.case&&values.text)throw new Error('Choose either --case or --text.');
const inputText=values.text?.trim()?await readFile(values.text,'utf8'):null;
const selected=inputText!==null?[{id:'custom',language:values.language,passage:inputText.trim().split(/\r?\n+/u).map(line=>line.trim()).filter(Boolean)}]:
  values.case?corpus.filter(c=>c.id===values.case):values.suite==='quick'?
  corpus.filter(c=>['en-narrative','de-technical','en-dialogue','de-dialogue'].includes(c.id)):corpus;
if(!selected.length)throw new Error('Unknown case. Choose '+corpus.map(c=>c.id).join(', ')+'.');
if(selected.some(entry=>!entry.passage.length))throw new Error('The input has no text to set.');
const widths=values.width?[Number(values.width)]:values.suite==='quick'?[225]:[135,225,330];
if(widths.some(width=>!Number.isFinite(width)||width<=0))throw new Error('Supply a positive measure in points.');
const report=[];

function runWorker(path,input){
  const started=performance.now();
  let firstMs=null,telemetry;
  const running=new Worker(path,{workerData:input});
  return new Promise((resolve,reject)=>{
    running.on('message',message=>{
      if(message.type==='progress'){telemetry=message.stats??telemetry;return;}
      if(message.type==='preview'){
        if(!message.candidate.partial&&firstMs===null)firstMs=performance.now()-started;
        return;
      }
      if(message.error)reject(new Error(message.error));
      else resolve({candidate:message.candidates[0],firstMs,elapsedMs:performance.now()-started,telemetry});
      void running.terminate();
    });
    running.on('error',reject);running.on('exit',code=>reject(new Error('Worker exited before completing ('+code+').')));
  });
}
function snapshotFor(entry,width,font){
  const text=entry.passage.join('\n');
  let end=0;
  const paragraphs=entry.passage.map((paragraph,i)=>{
    const begin=end;
    end+=paragraph.length+(i<entry.passage.length-1?1:0);
    return {begin,end,left:0,right:0,first:i?9:0,leading:16,before:0,after:0};
  });
  return {version:1,id:entry.id,fingerprint:entry.id,name:entry.id,text,
    positions:Array.from({length:text.length+1},(_,i)=>i),paragraphs,
    glyphs:[{begin:0,end:text.length,family:font.family,postscript:font.family,style:'Regular',size:12,tracking:0,scaleX:1,scaleY:1}],
    selection:{begin:0,end:text.length},frame:{width,height:8000},dpi:72,warnings:[]};
}
for(const font of (values.suite==='quick'?fonts.slice(0,1):fonts)){
  const fontHash=createHash('sha256').update(await readFile(font.path)).digest('hex');
  const bindings=[{postscript:font.family,path:font.path,index:0}];
  for(const entry of selected)for(const width of widths){
    const snapshot=snapshotFor(entry,width,font);
    const options={...DEFAULTS,language:entry.language,languageAwareness:Number(values.awareness),maxHyphens:hasLegacy?10:null};
    const input={snapshot,options,bindings,profile};
    const engine=await makeMeasure(snapshot,bindings);
    try{
      const greedy=reportCandidate(snapshot,{lines:greedyLayout(snapshot,engine.measure),options},profile);
      const current=await runWorker(workerFile,input);
      const legacyResult=hasLegacy?await runWorker(legacy,{
        ...input,options:{...options,fontScale:{enabled:false,min:1,max:1}},
      }):null;
      if(legacyResult?.candidate)legacyResult.candidate=reportCandidate(snapshot,legacyResult.candidate,profile);
      const summarize=result=>result?.candidate?{firstMs:result.firstMs,elapsedMs:result.elapsedMs,
        explored:result.telemetry?.comparisons,lines:result.candidate.lines.length,score:result.candidate.score,
        findings:result.candidate.report.summary}:null;
      const row={case:entry.id,holdout:entry.holdout??false,words:snapshot.text.split(/\s+/u).length,
        font:font.family,fontHash,width,options,profile,text:snapshot.text,greedy,current,legacy:legacyResult};
      report.push(row);
      console.log(JSON.stringify({case:row.case,holdout:row.holdout,font:row.font,width,
        greedy:greedy.report.summary,current:summarize(current),legacy:summarize(legacyResult)}));
    }finally{engine.dispose();}
  }
}
const esc=value=>String(value).replace(/[&<>"]/gu,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[char]);
const proof=(name,candidate,width,font)=>{
  if(!candidate)return '<section><h3>'+name+'</h3><p>No layout</p></section>';
  const entries=candidate.report.findings;
  const lines=candidate.lines.map((line,i)=>{
    const matches=entries.filter(item=>item.lines.includes(i));
    const label=matches.map(item=>item.issue).join(', ');
    return '<div class="line" title="'+esc(label)+'"><span class="words" style="padding-left:'+line.x+'pt">'+esc(line.text)+'</span><span class="mark">'+esc(label)+'</span></div>';
  }).join('');
  return '<section><h3>'+name+'</h3><div style="width:'+width+'pt;font-family:'+esc(font)+'">'+lines+'</div></section>';
};
const html=report.map(row=>'<article><h2>'+esc(row.case+' · '+row.font+' · '+row.width+' pt')+'</h2><details><summary>Source text</summary><p>'+esc(row.text)+'</p></details><div class="compare">'+
  proof('Greedy',row.greedy,row.width,row.font)+proof('Legacy',row.legacy?.candidate,row.width,row.font)+
  proof('Current',row.current.candidate,row.width,row.font)+'</div></article>').join('');
await Promise.all([
  writeFile(join(out,'report.json'),JSON.stringify(report)),
  writeFile(join(out,'proof.html'),'<!doctype html><meta charset="utf-8"><title>Flattersatz quality experiments</title><style>body{font:14px system-ui;margin:24px}.compare{display:flex;flex-wrap:wrap;gap:24px}.line{position:relative;min-height:20px;white-space:pre}.words{font-size:12pt}.mark{display:block;color:#763521;font:10px system-ui}article{border-top:1px solid;padding:14px 0}details p{max-width:75ch;white-space:pre-line}</style><h1>Flattersatz quality experiments</h1>'+html),
]);
const lost=report.filter(row=>row.legacy?.candidate&&!row.current.candidate);
const regressions=report.filter(row=>row.holdout&&row.legacy?.candidate&&row.current.candidate&&
  Object.keys(row.current.candidate.report.summary).some(key=>row.current.candidate.report.summary[key].severe>0&&row.legacy.candidate.report.summary[key].severe===0));
console.log(JSON.stringify({report:join(out,'report.json'),lostFeasibility:lost.map(row=>row.case),newSevereHoldout:regressions.map(row=>row.case)}));
if(lost.length||regressions.length)process.exitCode=1;
