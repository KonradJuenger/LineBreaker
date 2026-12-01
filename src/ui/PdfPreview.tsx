import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

export function PdfPreview({ file, width, height, zone, texture }: {file:string;width:number;height:number;zone:number;texture:boolean}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const overlay=useRef<HTMLCanvasElement>(null);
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
      const content=await page.getTextContent();if(disposed||!overlay.current)return;
      const layer=overlay.current;layer.width=canvas.width;layer.height=canvas.height;layer.style.width=canvas.style.width;layer.style.height=canvas.style.height;
      const ctx=layer.getContext('2d');if(!ctx)return;ctx.scale(ratio,ratio);
      const palette=getComputedStyle(layer),wordFill=palette.getPropertyValue('--word-fill').trim(),wordStroke=palette.getPropertyValue('--word-stroke').trim(),spaceFill=palette.getPropertyValue('--space-fill').trim();
      let previous:{right:number;y:number}|undefined;
      for(const item of content.items){
        if(!('str' in item)||!item.str)continue;
        const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        const height=Math.max(7,item.height*1.25),width=item.width*1.25;
        if(previous&&Math.abs(previous.y-y)<1&&x-previous.right>1){ctx.fillStyle=spaceFill;ctx.fillRect(previous.right,y-height*.8,x-previous.right,height);}
        const family=content.styles[item.fontName]?.fontFamily??'serif';ctx.font=`${height}px ${family}`;
        const tokens=item.str.match(/\s+|\S+/g)??[];const measured=tokens.map(t=>ctx.measureText(t).width);const total=measured.reduce((a,b)=>a+b,0)||1;
        let left=x;
        tokens.forEach((token,index)=>{const w=measured[index]/total*width,space=/\s/.test(token);ctx.fillStyle=space?spaceFill:wordFill;ctx.fillRect(left,y-height*.8,w,height);if(!space){ctx.strokeStyle=wordStroke;ctx.lineWidth=.5;ctx.strokeRect(left+.2,y-height*.8+.2,Math.max(0,w-.4),height-.4);}left+=w;});
        previous={right:x+width,y};
      }
      layer.dataset.textureRendered='true';
    }
    void render().catch(e=>{if(!disposed)setError(`Preview unavailable: ${e instanceof Error?e.message:String(e)}`);});
    return()=>{disposed=true;destroy?.();};
  },[file]);
  return <div className="paper native-paper" style={{width:width*1.25,minHeight:height*1.25}}><div className="zone" style={{width:`${zone*100}%`}}/><canvas ref={ref} aria-label="Affinity-rendered text preview" role="img"/><canvas ref={overlay} className="word-texture" aria-hidden="true" style={{visibility:texture?'visible':'hidden'}}/>{error&&<p role="alert">{error}</p>}</div>;
}
