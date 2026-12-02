import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import type { Candidate, DocumentSnapshot, FontBinding, OptimizerOptions } from '../shared/types';
import { validateOptions } from '../shared/options';
import { AffinityService } from './affinity-service';
import { selectDiverseCandidates } from '../core/diversity';
import {fitCapturedGaps} from './fit-gaps';
import {greedyLayout} from '../core/greedy';
import {makeMeasure} from './shaping';
import {refineTracking,refinementTrackingLimit} from '../core/tracking-refinement';
import {measureWordGaps} from '../core/typography';
import {reportCandidate} from '../core/candidate-report';
let window: BrowserWindow; let snapshot: DocumentSnapshot | null = null;
let worker: Worker | null = null; let candidates: Candidate[] = []; const bindings: FontBinding[] = [];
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
async function verifySelection(captured:DocumentSnapshot,candidate:Candidate):Promise<Candidate>{
  if(candidate.status!=='estimated')return candidate;
  progress('Verifying in Affinity…');
  const checked=await affinity.verify(captured,candidate);
  checkCancelled();
  const updated=checked.status==='rejected'
    ?{...checked,pdf:undefined,reason:`${checked.reason??'Affinity could not reproduce this variant.'} Try another variant, wider typography limits, or explicit line breaks.`}
    :checked;
  candidates=candidates.map(entry=>entry.id===updated.id?updated:entry);
  return updated;
}
function demo(): DocumentSnapshot {
  const passages = [
    'Typography gives language a visible rhythm. A deliberate alternation of short and long lines can bring structure to a paragraph, while a quieter edge suits continuous reading. The best setting depends on the words, the typeface, and the space available. To see the effect, read the passage once for meaning and once for the shape of the column. Notice where a line finishes with a complete phrase and where it leaves a small word behind. A good line break gives the eye a place to turn without asking the reader to put the phrase back together.',
    'Try reading this paragraph without looking at the right margin. The line endings rarely announce themselves unless a short word sticks out or several breaks fall at almost the same place. In a narrow column, a well-placed hyphen can make a long compound easier to carry across two lines. On a wider measure, a break after a comma may already do the work. Compare a few different layouts and notice where the punctuation gives you a pause. Then check whether the next line begins where you would expect the sentence to continue.',
    'Then look at the paragraph as a whole. A few nearly equal lines can make a quiet stretch before the edge opens again. The last line has a different job because it marks the end of a thought. Moving a single word can change that cue and the rhythm of the lines above it. In Block view, follow the right edge down the column and notice which line draws your eye first. Switch back to Text and see what the words are doing at that spot. The line that looks out of place may be carrying a long word or a phrase that belongs together. Try a different variant and read it again before deciding.',
  ];
  const text = passages.join('\n');
  let end = 0;
  const paragraphs = passages.map((passage, index) => {
    const begin = end;
    const last = index === passages.length - 1;
    end += passage.length + (last ? 0 : 1);
    return { begin, end, left: 0, right: 0, first: 0, leading: 17, before: 0, after: last ? 0 : 8 };
  });
  return { version: 1, id: 'demo', fingerprint: 'demo', name: '', text, positions: Array.from({ length: text.length + 1 }, (_, i) => i), glyphs: [{ begin: 0, end: text.length, family: 'Georgia', postscript: 'Georgia', style: 'Regular', size: 12, tracking: 0, scaleX: 1, scaleY: 1 }], paragraphs, selection: { begin: 0, end: text.length }, frame: { width: 370, height: 550 }, dpi: 72, warnings: ['Estimated study. Affinity verification is required before application.'], demo: true };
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
    await save();checkCancelled();snapshot=captured;candidates=[];
    progress('Selection captured',1,1);return snapshot;
  }));
  ipcMain.handle('demo', () => exclusive(async () => {
    const study=demo();
    const fontPath=join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf');
    try {
      await readFile(fontPath);
      if(!bindings.some(b=>b.postscript==='Georgia'))bindings.push({postscript:'Georgia',path:fontPath,index:0});
      const engine=await makeMeasure(study,bindings);
      try{study.originalLines=greedyLayout(study,engine.measure);}finally{engine.dispose();}
    }catch{study.warnings.push('Add the Georgia font file to measure the example.');}
    snapshot=study;candidates=[];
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
  ipcMain.handle('optimize', async (_event, input, mode='explicit') => exclusive(async () => {
    if (!snapshot) throw new Error('Capture a frame or open a study first.');
    if(mode!=='explicit'&&mode!=='implicit')throw new Error('Choose a search mode.');
    const captured=snapshot;
    const options = validateOptions(input);candidates=[];progress('Searching line breaks…');
    const estimated=await new Promise<Candidate[]>((resolve, reject) => {
      const active = new Worker(join(__dirname, 'worker.cjs'), { workerData: { snapshot, options, bindings, mode } }); worker = active;
      let settled = false;
      active.on('message', async result => {
        if(settled)return;
        if(result.type==='progress'){if(!cancelled)progress(result.stage,0,1,result.stats);return;}
        if(result.type==='preview'){if(!cancelled)window.webContents.send('candidates',[result.candidate]);return;}
        settled = true; worker = null; await active.terminate(); if (result.error) reject(new Error(result.error)); else resolve(result.candidates);
      });
      active.once('error', error => { settled = true; worker = null; reject(error); });
      active.once('exit', () => { if (!settled) { worker = null; reject(new Error('Search cancelled.')); } });
    });
    checkCancelled();
    const searchId=randomUUID();
    candidates=(mode==='implicit'?estimated:selectDiverseCandidates(estimated,captured.demo?3:20,captured.selection))
      .map(candidate=>({...candidate,id:`${searchId}:${candidate.id}`}));
    if(!candidates.length)throw new Error(mode==='implicit'
      ?'No layout fits this frame with at least two words on the last line of each multiline paragraph. Try resizing the frame.'
      :'No layout fits the selected limits. Multiline paragraphs need at least two words on their last line. Try wider typography limits or resizing the frame.');
    progress(`${candidates.length} estimated candidates`,1,1);return candidates;
  }));
  ipcMain.handle('cancel', async () => {cancelled=true;await worker?.terminate();worker=null;progress('Cancelling…');});
  ipcMain.handle('refine', (_event,id) => exclusive(async()=>{
    const captured=snapshot;
    const base=candidates.find(candidate=>candidate.id===id&&!candidate.refinement);
    if(!captured||!base||base.partial)throw new Error('Select a complete variant first.');
    const refinedId=base.id+'++';
    const cached=candidates.find(candidate=>candidate.id===refinedId);
    if(cached)return cached;
    progress('Fitting rhythm with tracking…');
    const engine=await makeMeasure(captured,bindings);
    try{
      const refined=refineTracking(base.lines,base.options,captured,engine.measure);
      if(!refined)return null;
      const lines=refined.lines.map((line,index)=>line===base.lines[index]?line:{...line,
        wordGaps:measureWordGaps(line,captured.text,engine.measure),gapSource:'fitted estimate' as const});
      const limit=refinementTrackingLimit;
      const options={...base.options,perLine:true,tracking:base.options.tracking.enabled?base.options.tracking:{enabled:true,min:-limit,max:limit}};
      const changes=lines.filter(line=>line.begin>=captured.selection.begin&&line.begin<captured.selection.end&&
        (line.hyphen||line.tracking!==0||line.widthScale!==1)).length;
      const candidate=reportCandidate(captured,{...base,id:refinedId,lines,changes,options,status:'estimated',pdf:undefined,
        reason:undefined,breakOnly:false,refinement:{...refined.refinement,originalId:base.id}});
      candidates.push(candidate);
      return candidate;
    }finally{engine.dispose();}
  }));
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
    const previous=snapshot;candidates=[];snapshot=null;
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
    candidates=[];snapshot=null;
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
