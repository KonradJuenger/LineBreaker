import {useLayoutEffect,useRef,useState} from 'react';
import {analyzeLayout,type LayoutReport} from '../core/layout-analysis';
import type {DocumentSnapshot,LineMeasurement,OptimizerOptions,WordGap} from '../shared/types';
import {AnalysisMarks,AnalysisNotes,previewScale,type ProofOptions} from './PreviewAnalysis';

type Props = {
  snapshot:DocumentSnapshot;
  lines?:LineMeasurement[];
  options:OptimizerOptions;
  showBlocks:boolean;
  showAnalysis:boolean;
  report?:LayoutReport;
  proof:ProofOptions;
  side:string;
};

/** Match annotations to the browser's actual wraps and word positions. */
function readPreviewLines(paper:HTMLDivElement,width:number,lines?:LineMeasurement[]){
  const origin=paper.getBoundingClientRect();
  const insetX=origin.left+paper.clientLeft,insetY=origin.top+paper.clientTop;
  const range=document.createRange();
  const result:LineMeasurement[]=[];
  paper.querySelectorAll('.line,.sample-text').forEach((element,index)=>{
    const node=element.firstChild;
    if(!(node instanceof Text))return;
    const text=node.data;
    const rows:{top:number;left:number;right:number;height:number;begin:number;end:number;gaps:WordGap[]}[]=[];
    for(const word of text.matchAll(/\S+/gu)){
      const end=word.index+word[0].length;
      range.setStart(node,word.index);range.setEnd(node,end);
      const {top,left,right,height}=range.getBoundingClientRect();
      const row=rows.at(-1);
      if(row&&Math.abs(top-row.top)<1){
        if(left>row.right)row.gaps.push({left:(row.right-row.left)/previewScale,right:(left-row.left)/previewScale});
        row.right=right;row.end=end;
      }else rows.push({top,left,right,height,begin:word.index,end,gaps:[]});
    }
    for(const [rowIndex,row] of rows.entries()){
      const measured=lines?.[index];
      const base=measured??{
        begin:row.begin,end:row.end,next:rows[rowIndex+1]?.begin??text.length,
        text:text.slice(row.begin,row.end),available:width,final:rowIndex===rows.length-1,paragraph:0,
        hyphen:false,tracking:0,widthScale:1,fontScale:1,
      };
      result.push({...base,x:(row.left-insetX)/previewScale,y:(row.top+row.height*.78-insetY)/previewScale,
        width:(row.right-row.left)/previewScale,height:row.height/previewScale,wordGaps:row.gaps});
    }
  });
  return result;
}

export function EstimatedPreview({snapshot,lines,options,showBlocks,showAnalysis,report,proof,side}:Props){
  const {width,height}=snapshot.frame;
  const ref=useRef<HTMLDivElement>(null);
  const [geometry,setGeometry]=useState<LineMeasurement[]>([]);
  useLayoutEffect(()=>{
    if(showAnalysis&&ref.current)setGeometry(readPreviewLines(ref.current,width,lines));
  },[showAnalysis,lines,snapshot.text,width]);
  const analysis=showAnalysis?(report??(lines&&analyzeLayout(lines,options,snapshot.selection,snapshot))):null;
  const selection=proof.selection;
  useLayoutEffect(()=>{
    if(showAnalysis&&selection?.side===side)ref.current?.querySelector('[data-proof-line]')?.scrollIntoView({block:'nearest'});
  },[showAnalysis,selection,side]);
  function renderText(text:string){
    if(!showBlocks)return text;
    return text.split(/(\s+)/u).filter(Boolean).map((token,index)=>
      /\s/u.test(token)?token:<span key={index} className="token-block" aria-hidden="true">{token}</span>);
  }
  return <>
    <div ref={ref} className="paper" role="img" aria-label={showBlocks?'Estimated word blocks':'Estimated text preview'} style={{width:width*previewScale,minHeight:height*previewScale}}>
      <div className="zone" style={{width:`${options.zone*100}%`}} />
      {lines ? lines.map((line,index)=>
        <div className="line" key={index} style={{position:'absolute',top:line.y*previewScale,left:line.x*previewScale,fontFamily:snapshot.glyphs[0]?.family,fontSize:(snapshot.glyphs[0]?.size??12)*line.fontScale*previewScale,letterSpacing:`${line.tracking/1000}em`,transform:`scaleX(${line.widthScale})`,transformOrigin:'left',whiteSpace:'pre'}}>
          {renderText(line.text)}
        </div>
      ) : <div className="sample-text">{renderText(snapshot.text)}</div>}
      {analysis&&lines&&geometry.length===lines.length&&<AnalysisMarks analysis={analysis} lines={geometry} side={side} proof={proof}/>}
    </div>
    {analysis&&<AnalysisNotes analysis={analysis} side={side} proof={proof}/>}
  </>;
}
