import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import { AffinityClient } from './affinity-client';
import { readPdfLines } from './pdf';
import { verifyCandidate } from '../core/verification';
import {reportCandidate} from '../core/candidate-report';
import type { Candidate, DocumentSnapshot } from '../shared/types';
interface NativePdf {pdf:string;parts?:DocumentSnapshot['pdfParts'];overflow?:string}
interface Applied extends NativePdf {historyBefore:number;historyAfter:number;documentId:string;reflowBreaks:number[];text:string }
export interface ReflowControls {hash:string;breaks:number[]}
const textHash=(text:string)=>createHash('sha256').update(text).digest('hex');
export class AffinityService {
  readonly client: AffinityClient;
  private source='';private directory='';private files=new Set<string>();
  private controls=new Map<string,ReflowControls>();
  constructor(private resources:string) {this.client=new AffinityClient(join(resources,'scripts','affinity-mcp-bridge.mjs'));}
  get connected(){return this.client.connected;}
  async connect() {
    this.source=await readFile(join(this.resources,'affinity','operations.js'),'utf8');
    await this.client.connect();
    if(!this.directory){const env=await this.client.execute<{desktop:string}>(this.source,{kind:'environment'});this.directory=join(env.desktop,'Line Breaker');await mkdir(this.directory,{recursive:true});}
  }
  private path(){const file=join(this.directory,`${randomUUID()}.pdf`);this.files.add(file);return file;}
  private async run<T>(input:unknown){await this.connect();return this.client.execute<T>(this.source,input);}
  private async composePdf(result:NativePdf,snapshot:DocumentSnapshot){
    if(!result.parts?.length)return;
    const {PDFDocument}=await import('pdf-lib');
    const output=await PDFDocument.create();
    const page=output.addPage([snapshot.frame.width,snapshot.frame.height]);
    for(const part of result.parts){
      this.files.add(part.pdf);
      const source=await PDFDocument.load(await readFile(part.pdf));
      const original=source.getPage(0);
      if(!original.node.Contents())continue;
      const embedded=await output.embedPage(original);
      page.drawPage(embedded,{x:0,y:snapshot.frame.height-part.top-original.getHeight()});
    }
    await writeFile(result.pdf,await output.save());
  }
  loadControls(value:unknown){if(value&&typeof value==='object')for(const[id,control]of Object.entries(value)){const c=control as ReflowControls;if(typeof c?.hash==='string'&&Array.isArray(c.breaks)&&c.breaks.every(i=>Number.isSafeInteger(i)&&i>=0))this.controls.set(id,c);}}
  saveControls(){return Object.fromEntries([...this.controls].slice(-32));}
  async capture(target?:DocumentSnapshot['target'],paragraphRange?:{first:number;last:number}):Promise<DocumentSnapshot> {
    await this.connect();
    const snapshot=await this.run<DocumentSnapshot>({kind:'capture',path:this.path(),target,paragraphRange});
    await this.composePdf({pdf:snapshot.baselinePdf!,parts:snapshot.pdfParts},snapshot);
    delete snapshot.pdfParts;
    snapshot.originalLines=await readPdfLines(snapshot.baselinePdf!,snapshot);
    if(!snapshot.originalLines.length)throw new Error('No visible text was exported from the selected frame.');
    // Verify that a recreated frame preserves the source's native line composition.
    const result=await this.run<NativePdf>({kind:'evaluate',snapshot,path:this.path()});
    await this.composePdf(result,snapshot);
    const recreated=await readPdfLines(result.pdf,snapshot);
    const baseline=snapshot.originalLines;
    if(recreated.length!==baseline.length||recreated.some((l,i)=>l.begin!==baseline[i].begin||l.end!==baseline[i].end||Math.abs(l.width-baseline[i].width)>.25||Math.abs(l.y-baseline[i].y)>.25))throw new Error('This frame uses layout settings that cannot yet be reproduced. Use a single-column frame without insets or object wraps.');
    // Native line spacing is more reliable than an estimated font-leading conversion.
    for(let i=1;i<baseline.length;i++)if(baseline[i].paragraph===baseline[i-1].paragraph&&(!snapshot.frames||snapshot.frames.findIndex(f=>baseline[i].y>=f.top&&baseline[i].y<f.top+f.height)===snapshot.frames.findIndex(f=>baseline[i-1].y>=f.top&&baseline[i-1].y<f.top+f.height)))snapshot.paragraphs[baseline[i].paragraph].leading=baseline[i].y-baseline[i-1].y;
    const owned=this.controls.get(snapshot.id);
    if(owned&&owned.hash===textHash(snapshot.text)){
      snapshot.reflowBreaks=owned.breaks.filter(pos=>snapshot.text[pos]==='\u2028');
      const editable=new Set(snapshot.reflowBreaks.filter(pos=>pos>=snapshot.selection.begin&&pos<snapshot.selection.end));
      snapshot.text=snapshot.text.split('').map((char,index)=>editable.has(index)?' ':char).join('');
      for(const line of baseline)if(editable.has(line.end))line.final=false;
    }
    return snapshot;
  }
  async verify(snapshot:DocumentSnapshot,candidate:Candidate):Promise<Candidate>{
    const result=await this.run<NativePdf>({kind:'evaluate',snapshot,candidate,path:this.path()});
    await this.composePdf(result,snapshot);
    if(result.overflow)return {...candidate,status:'rejected',reason:result.overflow,pdf:result.pdf};
    try{
      const actual=await readPdfLines(result.pdf,snapshot);
      const checked=verifyCandidate(candidate,actual,snapshot);
      return {...(checked.status==='verified'?reportCandidate(snapshot,checked):checked),pdf:result.pdf};
    }catch(error){return {...candidate,status:'rejected',reason:(error as Error).message};}
  }
  async apply(snapshot:DocumentSnapshot,candidate:Candidate):Promise<void>{
    if(candidate.partial||candidate.status!=='verified')throw new Error('Only verified candidates can be applied.');
    let applied:Applied;
    try{applied=await this.run<Applied>({kind:'apply',snapshot,candidate,path:this.path()});}
    catch(error){throw new Error(`Apply was not confirmed: ${(error as Error).message} Check Affinity before retrying; use Undo if the change was applied.`);}
    try{
      await this.composePdf(applied,snapshot);
      if(applied.overflow)throw new Error(applied.overflow);
      const actual=await readPdfLines(applied.pdf,snapshot);
      const checked=verifyCandidate(candidate,actual,snapshot);
      if(checked.status!=='verified')throw new Error(checked.reason);
      this.controls.delete(snapshot.id);this.controls.set(snapshot.id,{hash:textHash(applied.text),breaks:applied.reflowBreaks??[]});
    }catch(error){
      try{await this.run({kind:'rollback',snapshot,historyAfter:applied.historyAfter});}
      catch(rollback){throw new Error(`Verification failed. ${String((rollback as Error).message)} Source undo position: ${applied.historyBefore}.`);}
      throw new Error(`Application was rolled back: ${(error as Error).message}`);
    }
  }
  async readPdf(file:string){if(!this.files.has(file)||!resolve(file).startsWith(resolve(this.directory)+sep))throw new Error('Unknown preview file.');return new Uint8Array(await readFile(file));}
  async resetLineBreaks(snapshot:DocumentSnapshot){
    const result=await this.run<{id:string;target:DocumentSnapshot['target'];paragraphRange:{first:number;last:number};text:string;reflowBreaks:number[];breaks:number;hyphens:number}>({kind:'resetLineBreaks',snapshot});
    this.controls.delete(result.id);this.controls.set(result.id,{hash:textHash(result.text),breaks:result.reflowBreaks});
    return result;
  }
  async cleanup(){for(const file of this.files){try{await unlink(file);}catch{/* May be in use during shutdown. */}}this.files.clear();}
  close(){this.client.close();void this.cleanup();}
}
