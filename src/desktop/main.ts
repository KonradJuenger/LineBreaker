import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import type { Candidate, DocumentSnapshot, FontBinding, LineMeasurement, OptimizationResult, OptimizerOptions } from '../shared/types';
import { validateOptions } from '../shared/options';
import { AffinityService } from './affinity-service';
import {fitCapturedGaps} from './fit-gaps';
import {greedyLayout} from '../core/greedy';
import {makeMeasure} from './shaping';
import {refineTracking,refinementTrackingLimit} from '../core/tracking-refinement';
import {divisionEnding,measureWordGaps} from '../core/typography';
import {reportCandidate} from '../core/candidate-report';
import {implicitGroup,implicitReferenceOptions,selectGraphCandidates,selectImplicitCandidates,selectScenarioCandidates,usesFlatterzoneFreedom,type ImplicitHyphenBudget} from '../core/implicit-search';
import {refinementDiscounts,refinementProfile,refinementSearchOptions} from '../core/metric-profile';
import {withParagraphLocks,type ParagraphLocks} from '../core/paragraph-locks';
import {compositionKey,graphKey,scenarioKey} from '../core/diversity';
import {LIVE_UPDATES_PER_SECOND,previewLimiter} from '../core/intermediate';
let window: BrowserWindow; let snapshot: DocumentSnapshot | null = null;
let worker: Worker | null = null; let candidates: Candidate[] = []; const bindings: FontBinding[] = [];
let searchResults:OptimizationResult={candidates:[],refinements:[]};
const languageResults=new Map<number,OptimizationResult>();
let languageCacheKey='';
let paragraphLocks=new Map<number,LineMeasurement[]>();
let affinity: AffinityService; let activeOperation = false; let cancelled = false;
// Keep existing presets, font mappings and Chromium storage across the rename.
const userData=process.env.LINE_BREAKER_USER_DATA||join(app.getPath('appData'),'flatterwerk');
mkdirSync(userData,{recursive:true});app.setPath('userData',userData);
app.setName('Line Breaker');
const primaryInstance=app.requestSingleInstanceLock();
if(!primaryInstance)app.quit();
else app.on('second-instance',()=>{if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}});
async function exclusive<T>(run:()=>Promise<T>):Promise<T>{
  if(activeOperation)throw new Error('Wait for the current operation to finish.');
  activeOperation=true;cancelled=false;
  try{return await run();}finally{activeOperation=false;}
}
function checkCancelled(){if(cancelled)throw new Error('Operation cancelled.');}
const presets: Record<string, OptimizerOptions> = {};
function progress(stage: string, completed = 0, total = 1,stats?:import('../shared/types').SearchTelemetry) { window.webContents.send('progress', { stage, completed, total,stats }); }
function clearResults(){
  candidates=[];
  searchResults={candidates:[],refinements:[]};
  paragraphLocks.clear();
  languageResults.clear();languageCacheKey='';
}
async function composeResults(captured:DocumentSnapshot,results:OptimizationResult,locks:ParagraphLocks,keep?:Candidate):Promise<OptimizationResult>{
  const unavailable:string[]=[];
  const engine=locks.size?await makeMeasure(captured,bindings):undefined;
  const compose=(candidate:Candidate)=>{
    const result=candidate.id===keep?.id?keep:withParagraphLocks(captured,candidate,locks,engine?.measure);
    if(!result)unavailable.push(candidate.id);
    return result??candidate;
  };
  try{return {candidates:results.candidates.map(compose),refinements:results.refinements.map(compose),unavailable,lockedParagraphs:[...locks.keys()]};}
  finally{engine?.dispose();}
}
function setResults(results:OptimizationResult){
  const unavailable=new Set(results.unavailable);
  candidates=[...results.candidates,...results.refinements].filter(candidate=>!unavailable.has(candidate.id));
}
function searchWorker(snapshot:DocumentSnapshot,options:OptimizerOptions,liveHyphenBudget:ImplicitHyphenBudget,
  publishGraph:(candidates:Candidate[])=>void){
  return new Promise<{candidates:Candidate[];stages:[Candidate[],Candidate[]]}>((resolve,reject)=>{
    const active=new Worker(join(__dirname,'worker.cjs'),{workerData:{snapshot,options,bindings,mode:'implicit',prepareStages:true,liveHyphenBudget}});
    worker=active;
    let settled=false;
    active.on('message',async result=>{
      if(settled)return;
      if(result.type==='progress'){if(!cancelled)progress(result.stage,0,1,result.stats);return;}
      if(result.type==='preview'){
        const preview=!cancelled&&withParagraphLocks(snapshot,result.candidate,paragraphLocks);
        if(preview)window.webContents.send('candidates',[preview]);
        return;
      }
      if(result.type==='graph'){if(!cancelled)publishGraph(result.candidates);return;}
      settled=true;worker=null;await active.terminate();
      if(result.error)reject(new Error(result.error));else resolve(result);
    });
    active.once('error',error=>{settled=true;worker=null;reject(error);});
    active.once('exit',()=>{if(!settled){worker=null;reject(new Error('Search cancelled.'));}});
  });
}
async function prepareRefinements(captured:DocumentSnapshot,originals:Candidate[],stages:[Candidate[],Candidate[]],
  publishGraph:(candidates:Candidate[])=>void){
  const refinementGroup=(candidate:Candidate)=>implicitGroup(candidate.options).key+'/'+scenarioKey(candidate);
  const rows=new Map<string,Candidate[]>();
  for(const candidate of originals){
    if(candidate.measureInset||candidate.freedomRow||(candidate.graphOnly&&usesFlatterzoneFreedom(candidate)))continue;
    const key=refinementGroup(candidate);
    const row=rows.get(key)??[];
    row.push(candidate);rows.set(key,row);
  }
  const refinements:Candidate[]=[];
  const rescored=new Map<string,Candidate>();
  const trackingFits=new Map<string,ReturnType<typeof refineTracking>>();
  const gaps=new Map<string,NonNullable<LineMeasurement['wordGaps']>>();
  let engine:Awaited<ReturnType<typeof makeMeasure>>|undefined;
  try{
    if(originals.length)engine=await makeMeasure(captured,bindings);
    for(const [key,row] of rows){
      checkCancelled();
      row.sort((a,b)=>Number(!!a.graphOnly)-Number(!!b.graphOnly)||a.score-b.score||a.changes-b.changes);
      const base=row[0].options;
      const gridCount=row.filter(candidate=>!candidate.graphOnly).length;
      const discounts=refinementDiscounts(base);
      for(const stage of [1,2] as const){
        const options=refinementSearchOptions(base,stage);
        const profile=refinementProfile(stage,discounts);
        const pool=stages[stage-1].filter(candidate=>refinementGroup(candidate)===key);
        for(const candidate of row){
          const withinLimit=candidate.lines.every((line,i)=>{
            if(line.begin<captured.selection.begin||line.begin>=captured.selection.end||divisionEnding(line)===null)return true;
            if(options.maxHyphens===0)return false;
            const previous=candidate.lines[i-1];
            return options.maxHyphens!==1||previous?.paragraph!==line.paragraph||divisionEnding(previous)===null;
          });
          if(withinLimit){
            const key=profile.id+'/'+graphKey(candidate,captured.frames);
            let evaluation=rescored.get(key);
            if(!evaluation){
              evaluation=reportCandidate(captured,{...candidate,options},profile);
              rescored.set(key,evaluation);
            }
            pool.push({...evaluation,id:candidate.id,graphOnly:candidate.graphOnly,options});
          }
        }
        const gridRanked=selectImplicitCandidates(pool.filter(candidate=>!candidate.graphOnly),gridCount,captured.selection);
        const gridKeys=new Set(gridRanked.map(candidate=>compositionKey(candidate,captured.frames)));
        const graphRanked=selectGraphCandidates(pool.filter(candidate=>!gridKeys.has(compositionKey(candidate,captured.frames))),
          row.length-gridCount,captured.selection,captured.frames);
        for(const [index,original] of row.entries()){
          const layout=original.graphOnly?graphRanked[index-gridCount]:
            gridRanked[index]??gridRanked.at(-1);
          if(!layout)continue;
          const offered:Candidate={...layout,id:original.id+'+'.repeat(stage),searchMode:original.searchMode,graphOnly:original.graphOnly,
            refinement:{originalId:original.id,stage,discounts}};
          refinements.push(offered);
          if(stage!==2)continue;
          engine??=await makeMeasure(captured,bindings);
          checkCancelled();
          const {measure}=engine;
          const fitKey=JSON.stringify(options.tracking)+'/'+graphKey(layout,captured.frames);
          if(!trackingFits.has(fitKey))trackingFits.set(fitKey,refineTracking(layout.lines,options,captured,measure));
          const fit=trackingFits.get(fitKey);
          const lines=fit?.lines.map((line,i)=>{
            if(line.tracking===layout.lines[i].tracking)return layout.lines[i];
            const key=[line.begin,line.end,line.hyphen,line.tracking,line.widthScale].join('/');
            let wordGaps=gaps.get(key);
            if(!wordGaps){wordGaps=measureWordGaps(line,captured.text,measure);gaps.set(key,wordGaps);}
            return {...line,wordGaps,gapSource:'fitted estimate' as const};
          })??layout.lines;
          const limit=refinementTrackingLimit;
          const adjusted=fit?{...options,perLine:true,
            tracking:options.tracking.enabled?options.tracking:{enabled:true,min:-limit,max:limit}}:options;
          const changes=lines.filter(line=>line.begin>=captured.selection.begin&&line.begin<captured.selection.end&&
            (line.hyphen||line.tracking!==0||line.widthScale!==1)).length;
          refinements.push(reportCandidate(captured,{...offered,id:original.id+'+++',lines,changes,options:adjusted,breakOnly:false,
            refinement:{originalId:original.id,stage:3,discounts,trackingFit:fit?.refinement}},undefined,measure));
        }
      }
      publishGraph(refinements.slice(-row.length*3));
    }
  }finally{engine?.dispose();}
  return refinements;
}
async function verifySelection(captured:DocumentSnapshot,candidate:Candidate):Promise<Candidate>{
  if(candidate.status!=='estimated')return candidate;
  progress('Verifying in Affinity…');
  let checked=await affinity.verify(captured,candidate);
  if(checked.status==='verified'){
    const engine=await makeMeasure(captured,bindings);
    try{checked=reportCandidate(captured,checked,undefined,engine.measure);}finally{engine.dispose();}
  }
  checkCancelled();
  const updated=checked.status==='rejected'
    ?{...checked,pdf:undefined,reason:`${checked.reason??'Affinity could not reproduce this variant.'} Try another variant.`}
    :checked;
  candidates=candidates.map(entry=>entry.id===updated.id?updated:entry);
  if(!paragraphLocks.size){
    const previous=searchResults;
    searchResults={candidates:searchResults.candidates.map(entry=>entry.id===updated.id?updated:entry),
      refinements:searchResults.refinements.map(entry=>entry.id===updated.id?updated:entry)};
    const level=candidate.options.languageAwareness??0;
    if(languageResults.get(level)===previous)languageResults.set(level,searchResults);
  }
  return updated;
}
function demo(): {study:DocumentSnapshot;originalText:string} {
  const paragraphsAsSet = [
    [
      'The dispatcher pinned a handwritten notice to the loading board',
      'before sunrise on Tuesday, when the wind still carried rain',
      'from the harbor. It listed the intercontinental shipments',
      'that would arrive before the first ferry',
      'and those that would wait.',
      'One crate',
      'held an experimental spectrophotometer with a replacement case.',
      'The note gave its weight as 45',
      'kg and asked Delaney to leave it beside the freight elevator',
      'until the supervisor could check the inventory.',
    ],
    [
      'At dawn the first driver left a message under the door.',
      'At dawn the second driver carried a clipboard to the office.',
      'At dawn the third driver unlocked the refrigerated compartment.',
      'By noon only the consignment with the smallest label was missing,',
      'although the manifest showed an extraordinarily tidy record of',
      'every handover. The substitute clerk had written the address',
      'correctly but had left the classification field blank',
      'overnight.',
    ],
    [
      'The investigators took the ordinary precautions, collecting',
      'photographs and reconstructing the sequence of movements before',
      'closing the depot. They found an unmistakable discrepancy in the',
      'documentation: every barcode had been scanned at the wrong',
      'door. Nothing had disappeared. The electromechanical scanner had',
      'been assigned to the neighboring warehouse when a replacement',
      'arrived. The superintendent returned the consignment to its',
      'owner.',
    ],
  ];
  const passages=paragraphsAsSet.map(lines=>lines.join(' '));
  const text = passages.join('\n');
  let end = 0;
  const paragraphs = passages.map((passage, index) => {
    const begin = end;
    const last = index === passages.length - 1;
    end += passage.length + (last ? 0 : 1);
    return { begin, end, left: 0, right: 0, first: 0, leading: 17, before: 0, after: last ? 0 : 8 };
  });
  const study:DocumentSnapshot={version:1,id:'demo',fingerprint:'demo',name:'',text,positions:Array.from({length:text.length+1},(_,i)=>i),
    glyphs:[{begin:0,end:text.length,family:'Georgia',postscript:'Georgia',style:'Regular',size:12,tracking:0,scaleX:1,scaleY:1}],
    paragraphs,selection:{begin:0,end:text.length},frame:{width:370,height:550},dpi:72,
    warnings:['Estimated study. Affinity verification is required before application.'],demo:true};
  return {study,originalText:paragraphsAsSet.map(lines=>lines.join('\u2028')).join('\n')};
}
if(primaryInstance)app.whenReady().then(async () => {
  affinity=new AffinityService(app.isPackaged?process.resourcesPath:app.getAppPath());
  window = new BrowserWindow({ width: 1440, height: 1000, minWidth: 1050, minHeight: 700, title: process.env.FLATTERWERK_DEV_URL?'Line Breaker — Development':'Line Breaker', webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false } });
  if(process.env.FLATTERWERK_DEV_URL)window.on('page-title-updated',event=>event.preventDefault());
  affinity.client.onConnection=connected=>{if(!window.isDestroyed())window.webContents.send('connection',connected);};
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  const settingsPath = join(app.getPath('userData'), 'settings.json');
  try { const saved = JSON.parse(await readFile(settingsPath, 'utf8')); bindings.push(...saved.bindings); Object.assign(presets, saved.presets);affinity.loadControls(saved.controls); } catch { /* first launch */ }
  const save = () => writeFile(settingsPath, JSON.stringify({ bindings, presets,controls:affinity.saveControls() }, null, 2));
  const state=()=>({connected:affinity.connected,busy:activeOperation,snapshot});
  ipcMain.handle('state', async () => {try{await affinity.connect();}catch{/* The sample remains usable when Affinity is closed. */}return state();});
  ipcMain.handle('connect', async () => {await affinity.connect();return state();});
  ipcMain.handle('capture', () => exclusive(async () => {
    progress('Reading Affinity selection…');
    const captured=await affinity.capture();checkCancelled();
    progress('Finding fonts…');const {discoverFonts}=await import('./fonts');bindings.push(...await discoverFonts(captured.glyphs.map(g=>g.postscript),bindings));
    await fitCapturedGaps(captured,bindings).catch(()=>{captured.warnings.push('Word gap estimates are unavailable for this capture.');});
    await save();checkCancelled();snapshot=captured;clearResults();
    progress('Selection captured',1,1);return snapshot;
  }));
  ipcMain.handle('demo', () => exclusive(async () => {
    const {study,originalText}=demo();
    const fontPath=join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf');
    try {
      await readFile(fontPath);
      if(!bindings.some(b=>b.postscript==='Georgia'))bindings.push({postscript:'Georgia',path:fontPath,index:0});
      const engine=await makeMeasure(study,bindings);
      try{
        // Demo-only wraps take the place of spaces, so both versions share source offsets.
        study.originalLines=greedyLayout({...study,text:originalText},engine.measure)
          .map(line=>line.breakKind==='forced'?{...line,breakKind:'space'}:line);
      }finally{engine.dispose();}
    }catch{study.warnings.push('Add the Georgia font file to measure the example.');}
    snapshot=study;clearResults();
    return study;
  }));
  async function recapture(target:DocumentSnapshot['target'],range:{first:number;last:number}){
    const captured=await affinity.capture(target,range);
    await fitCapturedGaps(captured,bindings).catch(()=>{captured.warnings.push('Word gap estimates are unavailable for this capture.');});
    return captured;
  }
  ipcMain.handle('addFont', async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Font', extensions: ['ttf', 'otf', 'ttc'] }] }); if (result.canceled) return null;
    const {openSync}=await import('fontkit');const parsed = openSync(result.filePaths[0]); const fonts = 'fonts' in parsed ? parsed.fonts : [parsed];
    fonts.forEach((font, index) => { const old = bindings.findIndex(b => b.postscript === font.postscriptName); if (old >= 0) bindings.splice(old, 1); bindings.push({ postscript: font.postscriptName, path: result.filePaths[0], index }); }); await save(); return fonts.map(f => f.postscriptName).join(', ');
  });
  ipcMain.handle('optimize', async (_event, input, reuse, requestedBudget) => exclusive(async ():Promise<OptimizationResult> => {
    if (!snapshot) throw new Error('Capture a frame or open a study first.');
    const captured=snapshot;
    const options=implicitReferenceOptions(validateOptions(input));
    const level=options.languageAwareness??0;
    const key=JSON.stringify([captured.fingerprint,bindings,{...options,languageAwareness:0}]);
    const cached=reuse===true&&key===languageCacheKey?languageResults.get(level):undefined;
    if(cached){
      const results=await composeResults(captured,cached,paragraphLocks);
      checkCancelled();
      if(!results.candidates.some(candidate=>!results.unavailable?.includes(candidate.id)))throw new Error('No layout fits with the locked paragraphs.');
      searchResults=cached;setResults(results);
      progress('Restored language level '+level,1,1);
      return results;
    }
    progress('Searching line breaks…');
    const budget=requestedBudget===1||requestedBudget===2||requestedBudget===3?requestedBudget:undefined;
    let graph:Candidate[]=[];
    let pending:Candidate[]=[];
    const measured=new Map<string,Candidate>();
    const maySend=previewLimiter(LIVE_UPDATES_PER_SECOND);
    function flushGraph(){
      if(cancelled||!pending.length||!maySend())return;
      graph=selectScenarioCandidates([...graph,...pending],64,captured.selection,captured.frames);
      pending=[];
      window.webContents.send('search-graph',graph.map(candidate=>({...candidate,id:'live-'+graphKey(candidate,captured.frames),
        report:undefined,pdf:undefined,lines:candidate.lines.map(line=>({...line,wordGaps:undefined}))})));
    }
    function publishGraph(batch:Candidate[]){
      if(!batch.length)return;
      for(const entry of batch){
        if(entry.refinement&&entry.options.hyphenate&&entry.options.maxHyphensPerParagraph!==budget)continue;
        const key=graphKey(entry,captured.frames);
        const candidate=paragraphLocks.size?(measured.get(key)??withParagraphLocks(captured,entry,paragraphLocks)):entry;
        if(candidate){
          if(paragraphLocks.size){
            if(measured.size>=512)measured.clear();
            measured.set(key,candidate);
          }
          pending.push(candidate);
        }
      }
      flushGraph();
    }
    const timer=setInterval(flushGraph,1000/LIVE_UPDATES_PER_SECOND);
    try {
      const {candidates:estimated,stages}=await searchWorker(captured,options,budget,publishGraph);
      checkCancelled();
      const searchId=randomUUID();
      const originals=estimated.map(candidate=>({...candidate,id:`${searchId}:${candidate.id}`}));
      if(!originals.length){
        const reason=captured.frames&&!options.allowFrameReflow?
          'No layout fits while keeping text in its current linked frames and requiring at least two words on the last line of each multiline paragraph. Enable "Allow text to move between linked frames" or resize the frames.':
          'No layout fits this frame with at least two words on the last line of each multiline paragraph. Try resizing the frame.';
        throw new Error(reason);
      }
      progress('Preparing tracking refinements…');
      const refinements=await prepareRefinements(captured,originals,stages,publishGraph);
      checkCancelled();
      const base={candidates:originals,refinements};
      const results=await composeResults(captured,base,paragraphLocks);
      checkCancelled();
      const count=originals.filter(candidate=>!results.unavailable?.includes(candidate.id)).length;
      if(!count)throw new Error('The new layouts do not fit with the locked paragraphs. Unlock a paragraph and try again.');
      searchResults=base;
      if(key!==languageCacheKey){languageResults.clear();languageCacheKey=key;}
      languageResults.set(level,base);
      setResults(results);
      progress(`${count} estimated candidates`,1,1);
      return results;
    } finally {clearInterval(timer);}
  }));
  ipcMain.handle('toggleParagraphLock', (_event, id, paragraph) => exclusive(async () => {
    const candidate=candidates.find(entry=>entry.id===id);
    const section=snapshot?.paragraphs[paragraph];
    if(!snapshot||!candidate||candidate.partial||!Number.isInteger(paragraph)||!section||
      section.begin<snapshot.selection.begin||section.end>snapshot.selection.end)throw new Error('Select a result paragraph to lock.');
    const locks=new Map(paragraphLocks);
    const unlocking=locks.delete(paragraph);
    if(!unlocking){
      const lines=candidate.lines.filter(line=>line.paragraph===paragraph);
      if(!lines.length)throw new Error('No visible lines to lock.');
      locks.set(paragraph,lines);
    }
    const results=await composeResults(snapshot,searchResults,locks,unlocking?undefined:candidate);
    paragraphLocks=locks;
    setResults(results);
    return results;
  }));
  ipcMain.handle('cancel', async () => {cancelled=true;await worker?.terminate();worker=null;progress('Cancelling…');});
  ipcMain.handle('verify', (_event,id) => exclusive(async()=>{
    const candidate=candidates.find(c=>c.id===id);
    if(!snapshot||snapshot.demo||!candidate)throw new Error('Capture an Affinity paragraph and select a variant first.');
    const checked=await verifySelection(snapshot,candidate);
    progress(checked.status==='verified'?'Variant verified':checked.reason??'Affinity could not reproduce this variant.',1,1);
    return checked;
  }));
  ipcMain.handle('apply', (_event, id) => exclusive(async () => {
    const candidate=candidates.find(c=>c.id===id);
    if(!snapshot||snapshot.demo||!candidate)throw new Error('Capture an Affinity paragraph and select a variant first.');
    const checked=await verifySelection(snapshot,candidate);
    if(checked.status!=='verified')return {message:checked.reason??'Affinity could not reproduce this variant.',candidate:checked};
    progress('Applying in Affinity…');await affinity.apply(snapshot,checked);
    const previous=snapshot;clearResults();snapshot=null;
    const first=previous.paragraphs.findIndex(p=>previous.selection.begin>=p.begin&&previous.selection.begin<p.end);
    const last=previous.paragraphs.findIndex(p=>previous.selection.end-1>=p.begin&&previous.selection.end-1<p.end);
    let message='Applied · Ready for another search';
    try{snapshot=await recapture(previous.target,{first,last});}catch(error){message=`Applied. Capture selection again: ${(error as Error).message}`;}
    await save();progress(message,1,1);return {message,snapshot};
  }));
  ipcMain.handle('resetLineBreaks',()=>exclusive(async()=>{
    if(!snapshot||snapshot.demo)throw new Error('Capture an Affinity text frame first.');
    progress('Resetting line breaks…');
    const reset=await affinity.resetLineBreaks(snapshot);
    clearResults();snapshot=null;
    let message='Line breaks reset · Ready for another search';
    try{snapshot=await recapture(reset.target,reset.paragraphRange);}catch(error){message=`Line breaks reset. Capture selection again: ${(error as Error).message}`;}
    await save();progress(message,1,1);return {message,snapshot};
  }));
  ipcMain.handle('presets', () => presets);
  ipcMain.handle('savePreset', async (_event, name, input) => { if (typeof name !== 'string' || !name.trim() || name.length > 80 || ['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('Choose a preset name.'); presets[name] = validateOptions(input); await save(); });
  ipcMain.handle('readPdf', (_event,path) => {if(typeof path!=='string')throw new Error('Invalid preview.');return affinity.readPdf(path);});
  if (process.env.FLATTERWERK_DEV_URL) await window.loadURL(process.env.FLATTERWERK_DEV_URL); else await window.loadFile(join(__dirname, 'ui/index.html'));
});
app.on('window-all-closed', () => {void(async()=>{affinity?.client.close();await worker?.terminate();await affinity?.cleanup();app.quit();})();});
if(process.env.FLATTERWERK_DEV_URL)process.on('message',message=>{if(message==='flatterwerk:restart'){const finish=()=>{if(activeOperation)setTimeout(finish,100);else app.quit();};finish();}});
