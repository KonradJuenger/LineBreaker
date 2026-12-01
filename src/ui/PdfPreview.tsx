import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

export function PdfPreview({ file, width, height, zone }: {file:string;width:number;height:number;zone:number}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const [error,setError]=useState('');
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
      const viewport=page.getViewport({scale:1.25});
      const canvas=ref.current;
      if(!canvas)return;
      canvas.dataset.rendered='false';
      const ratio=window.devicePixelRatio||1;
      canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
      canvas.style.width=`${viewport.width}px`;canvas.style.height=`${viewport.height}px`;
      const task=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0],background:'#ffffff'});
      destroy=()=>{task.cancel();void pdf.destroy();};
      await task.promise;
      canvas.dataset.rendered='true';
    }
    void render().catch(e=>{if(!disposed)setError(`Preview unavailable: ${e instanceof Error?e.message:String(e)}`);});
    return()=>{disposed=true;destroy?.();};
  },[file]);
  return <div className="paper native-paper" style={{width:width*1.25,minHeight:height*1.25}}><div className="zone" style={{width:`${zone*100}%`}}/><canvas ref={ref} aria-label="Affinity-rendered text preview" role="img"/>{error&&<p role="alert">{error}</p>}</div>;
}
