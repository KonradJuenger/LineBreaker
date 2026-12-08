import {LinkedFrames} from './LinkedFrames';
import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {analyzeLayout,type LayoutReport} from '../core/layout-analysis';
import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../shared/types';
import {AnalysisMarks,type ProofOptions} from './PreviewAnalysis';
import {previewScale,wordBlockHeightEm} from './specimen';
import {LineMetricsRail,type LineRailOptions} from './LineMetricsRail';
import {Flatterzone} from './Flatterzone';
import {ParagraphLocks,type ParagraphLockControls} from './ParagraphLocks';

type Props = {
  file:string;
  snapshot:DocumentSnapshot;
  darkPaper:boolean;
  lines?:LineMeasurement[];
  options:OptimizerOptions;
  measureInset?:number;
  showBlocks:boolean;
  showAnalysis:boolean;
  onZoneChange?:(zone:number)=>void;
  report?:LayoutReport;
  proof:ProofOptions;
  side:string;
  rail?:LineRailOptions;
  locks?:ParagraphLockControls;
};

export function PdfPreview({file,snapshot,darkPaper,lines,options,measureInset=0,showBlocks,showAnalysis,onZoneChange,report,proof,side,rail,locks}:Props) {
  const {width,height}=snapshot.frame;
  const ref=useRef<HTMLCanvasElement>(null);
  const blocks=useRef<HTMLCanvasElement>(null);
  const [error,setError]=useState('');
  const paper=useRef<HTMLDivElement>(null);
  const [geometry,setGeometry]=useState<{file:string;baseline:number;xOffset:number}>();
  useEffect(()=>{
    let disposed=false;
    let destroy:(()=>void)|undefined;
    setError('');
    async function render(){
      const [{getDocument,GlobalWorkerOptions},data]=await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'),window.flatterwerk.readPdf(file)]);
      if(disposed)return;
      GlobalWorkerOptions.workerSrc=workerUrl;
      const loading=getDocument({data:new Uint8Array(data),useSystemFonts:false,disableFontFace:false});
      destroy=()=>{void loading.destroy();};
      const pdf=await loading.promise;
      if(disposed){await pdf.destroy();return;}
      const page=await pdf.getPage(1);
      if(disposed)return;
      const viewport=page.getViewport({scale:previewScale});
      const canvas=ref.current;
      const layer=blocks.current;
      if(!canvas||!layer)return;
      canvas.dataset.rendered='false';
      layer.dataset.rendered='false';
      const ratio=window.devicePixelRatio||1;
      // Affinity's selection PDFs can have different crops for the same frame.
      const frameWidth=width*previewScale,frameHeight=height*previewScale;
      canvas.width=Math.ceil(frameWidth*ratio);canvas.height=Math.ceil(frameHeight*ratio);
      canvas.style.width=`${frameWidth}px`;canvas.style.height=`${frameHeight}px`;
      const task=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0],background:darkPaper?'#000000':'#ffffff'});
      destroy=()=>{task.cancel();void pdf.destroy();};
      await task.promise;
      canvas.dataset.rendered='true';
      const content=await page.getTextContent();if(disposed)return;
      layer.width=canvas.width;layer.height=canvas.height;
      layer.style.width=canvas.style.width;layer.style.height=canvas.style.height;
      const ctx=layer.getContext('2d');
      if(!ctx)return;
      ctx.scale(ratio,ratio);
      ctx.fillStyle=darkPaper?'#fff':'#000';
      let firstBaseline=Infinity;
      for(const item of content.items){
        if(!('str' in item)||!item.str)continue;
        const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        if(item.str.trim())firstBaseline=Math.min(firstBaseline,y/previewScale);
        const fontSize=item.height*previewScale,width=item.width*previewScale;
        const blockHeight=fontSize*wordBlockHeightEm;
        const family=content.styles[item.fontName]?.fontFamily??'serif';ctx.font=`${fontSize}px ${family}`;
        const tokens=item.str.match(/\s+|\S+/g)??[];const measured=tokens.map(t=>ctx.measureText(t).width);const total=measured.reduce((a,b)=>a+b,0)||1;
        let left=x;
        for(const [index,token] of tokens.entries()){
          const w=measured[index]/total*width,space=/\s/.test(token);
          if(!space)ctx.fillRect(left,y-blockHeight,w,blockHeight);
          left+=w;
        }
      }
      layer.dataset.rendered='true';
      if(Number.isFinite(firstBaseline))setGeometry({file,baseline:firstBaseline,xOffset:viewport.convertToViewportPoint(0,0)[0]/previewScale});
    }
    void render().catch(e=>{if(!disposed)setError(`Preview unavailable: ${e instanceof Error?e.message:String(e)}`);});
    return()=>{disposed=true;destroy?.();};
  },[file,width,height,darkPaper]);
  const ready=showAnalysis&&geometry?.file===file?geometry:null;
  const analysis=showAnalysis&&lines?.length?(report??analyzeLayout(lines,options,snapshot.selection,snapshot)):null;
  const selection=proof.selection;
  useEffect(()=>{
    if(ready&&selection?.side===side)paper.current?.querySelector('[data-proof-line]')?.scrollIntoView({block:'nearest'});
  },[ready,selection,side]);
  return <div ref={paper} className="paper native-paper" data-dark-paper={darkPaper} style={{width:width*previewScale,height:height*previewScale}}>
      <canvas ref={ref} aria-label="Affinity-rendered text preview" role="img" style={{visibility:showBlocks?'hidden':undefined}}/>
      <canvas ref={blocks} className="word-blocks" role="img" aria-label="Affinity word blocks" hidden={!showBlocks}/>
      {ready&&analysis&&lines&&<AnalysisMarks analysis={analysis} lines={lines} baselineOffset={ready.baseline} xOffset={ready.xOffset} side={side} proof={proof}/>}
      {locks&&lines&&geometry?.file===file&&<ParagraphLocks snapshot={snapshot} lines={lines} controls={locks} baseline={geometry.baseline}/>}
      <LinkedFrames snapshot={snapshot}/>
      {snapshot.frames?snapshot.frames.map(frame=><Flatterzone key={frame.nodeId} paper={paper} zone={options.zone} onChange={onZoneChange} bounds={{top:frame.top*previewScale,width:(frame.width-measureInset)*previewScale,height:frame.height*previewScale}}/>):<Flatterzone paper={paper} zone={options.zone} onChange={onZoneChange}
        bounds={measureInset?{top:0,width:(width-measureInset)*previewScale,height:height*previewScale}:undefined}/>}
      {rail&&lines&&geometry?.file===file&&<LineMetricsRail lines={lines} text={snapshot.text} report={report} rail={rail} baseline={geometry.baseline}/>}
      {error&&<p role="alert">{error}</p>}
  </div>;
}
