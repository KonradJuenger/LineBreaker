import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {analyzeLayout,type LayoutReport} from '../core/layout-analysis';
import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../shared/types';
import {AnalysisMarks,AnalysisNotes,previewScale,type ProofOptions} from './PreviewAnalysis';

type Props = {
  file:string;
  snapshot:DocumentSnapshot;
  lines?:LineMeasurement[];
  options:OptimizerOptions;
  showBlocks:boolean;
  showAnalysis:boolean;
  report?:LayoutReport;
  proof:ProofOptions;
  side:string;
};

export function PdfPreview({file,snapshot,lines,options,showBlocks,showAnalysis,report,proof,side}:Props) {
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
      canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
      canvas.style.width=`${viewport.width}px`;canvas.style.height=`${viewport.height}px`;
      const task=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0],background:'#ffffff'});
      destroy=()=>{task.cancel();void pdf.destroy();};
      await task.promise;
      canvas.dataset.rendered='true';
      const content=await page.getTextContent();if(disposed)return;
      layer.width=canvas.width;layer.height=canvas.height;
      layer.style.width=canvas.style.width;layer.style.height=canvas.style.height;
      const ctx=layer.getContext('2d');
      if(!ctx)return;
      ctx.scale(ratio,ratio);
      ctx.fillStyle='#000';
      let firstBaseline=Infinity;
      for(const item of content.items){
        if(!('str' in item)||!item.str)continue;
        const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        if(item.str.trim())firstBaseline=Math.min(firstBaseline,y/previewScale);
        const height=Math.max(7,item.height*previewScale),width=item.width*previewScale;
        const family=content.styles[item.fontName]?.fontFamily??'serif';ctx.font=`${height}px ${family}`;
        const tokens=item.str.match(/\s+|\S+/g)??[];const measured=tokens.map(t=>ctx.measureText(t).width);const total=measured.reduce((a,b)=>a+b,0)||1;
        let left=x;
        for(const [index,token] of tokens.entries()){
          const w=measured[index]/total*width,space=/\s/.test(token),top=y-height*.8;
          if(!space)ctx.fillRect(left,top,w,height);
          left+=w;
        }
      }
      layer.dataset.rendered='true';
      if(Number.isFinite(firstBaseline))setGeometry({file,baseline:firstBaseline,xOffset:viewport.convertToViewportPoint(0,0)[0]/previewScale});
    }
    void render().catch(e=>{if(!disposed)setError(`Preview unavailable: ${e instanceof Error?e.message:String(e)}`);});
    return()=>{disposed=true;destroy?.();};
  },[file]);
  const ready=showAnalysis&&geometry?.file===file?geometry:null;
  const analysis=showAnalysis&&lines?.length?(report??analyzeLayout(lines,options,snapshot.selection,snapshot)):null;
  const selection=proof.selection;
  useEffect(()=>{
    if(ready&&selection?.side===side)paper.current?.querySelector('[data-proof-line]')?.scrollIntoView({block:'nearest'});
  },[ready,selection,side]);
  return <>
    <div ref={paper} className="paper native-paper" style={{width:width*previewScale,minHeight:height*previewScale}}>
      <div className="zone" style={{width:`${options.zone*100}%`}}/>
      <canvas ref={ref} aria-label="Affinity-rendered text preview" role="img" style={{visibility:showBlocks?'hidden':undefined}}/>
      <canvas ref={blocks} className="word-blocks" role="img" aria-label="Affinity word blocks" hidden={!showBlocks}/>
      {ready&&analysis&&lines&&<AnalysisMarks analysis={analysis} lines={lines} baselineOffset={ready.baseline} xOffset={ready.xOffset} side={side} proof={proof}/>}
      {error&&<p role="alert">{error}</p>}
    </div>
    {analysis&&<AnalysisNotes analysis={analysis} side={side} proof={proof}/>}
  </>;
}
