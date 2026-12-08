import {LinkedFrames} from './LinkedFrames';
import {useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {analyzeLayout,type LayoutReport} from '../core/layout-analysis';
import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../shared/types';
import {AnalysisMarks,type ProofOptions} from './PreviewAnalysis';
import {previewScale,specimenTokens,wordBlockHeightEm} from './specimen';
import {LineMetricsRail,type LineRailOptions} from './LineMetricsRail';
import {Flatterzone} from './Flatterzone';
import {ParagraphLocks,type ParagraphLockControls} from './ParagraphLocks';

type Props = {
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

/** Place marks against the same word spans in every view mode. */
function readPreviewLines(paper:HTMLDivElement,lines:LineMeasurement[]){
  const origin=paper.getBoundingClientRect();
  const insetX=origin.left+paper.clientLeft,insetY=origin.top+paper.clientTop;
  const result:LineMeasurement[]=[];
  paper.querySelectorAll('.line').forEach((element,index)=>{
    const line=lines[index];
    const tokens=[...element.querySelectorAll('[data-word]')];
    if(!line||!tokens.length)return;
    const first=tokens[0].getBoundingClientRect(),last=tokens.at(-1)!.getBoundingClientRect();
    result.push({...line,x:(first.left-insetX)/previewScale,y:(first.top+first.height*.78-insetY)/previewScale,
      width:(last.right-first.left)/previewScale,height:first.height/previewScale});
  });
  return result;
}


export function EstimatedPreview({snapshot,darkPaper,lines,options,measureInset=0,showBlocks,showAnalysis,onZoneChange,report,proof,side,rail,locks}:Props){
  const {width,height}=snapshot.frame;
  const ref=useRef<HTMLDivElement>(null);
  const [geometry,setGeometry]=useState<LineMeasurement[]>([]);
  const runs=useMemo(()=>lines?lines.map(line=>specimenTokens(snapshot,line)):[specimenTokens(snapshot)],[snapshot,lines]);
  useLayoutEffect(()=>{
    if((showAnalysis||rail?.visible)&&ref.current&&lines)setGeometry(readPreviewLines(ref.current,lines));
  },[showAnalysis,rail?.visible,lines,width]);
  const analysis=showAnalysis?(report??(lines&&analyzeLayout(lines,options,snapshot.selection,snapshot))):null;
  const selection=proof.selection;
  useLayoutEffect(()=>{
    if(showAnalysis&&selection?.side===side)ref.current?.querySelector('[data-proof-line]')?.scrollIntoView({block:'nearest'});
  },[showAnalysis,selection,side]);
  function renderText(tokens:ReturnType<typeof specimenTokens>){
    return tokens.map(({start,word,parts})=><span key={start} data-word={word?'':undefined}
      className={showBlocks&&word?'token-block':undefined} style={parts[0].style} aria-hidden={showBlocks||undefined}>
      {parts.length===1?parts[0].text:parts.map(({text,style},index)=><span key={index} style={style}>{text}</span>)}
    </span>);
  }
  return <div ref={ref} className="paper" data-dark-paper={darkPaper} style={{width:width*previewScale,height:height*previewScale,'--word-block-height':wordBlockHeightEm+'em'} as CSSProperties}>
    <div className="estimated-content" role="img" aria-label={showBlocks?'Estimated word blocks':'Estimated text preview'}>
      {lines ? lines.map((line,index)=>
        <div className="line" data-paragraph={line.paragraph} key={line.begin} style={{position:'absolute',top:line.y*previewScale,left:line.x*previewScale,
          fontSize:runs[index][0]?.parts[0]?.style.fontSize,transform:'scaleX('+line.widthScale+')',transformOrigin:'left',whiteSpace:'pre'}}>
          {renderText(runs[index])}
        </div>
      ) : <div className="sample-text">{renderText(runs[0])}</div>}
      {analysis&&lines&&geometry.length===lines.length&&<AnalysisMarks analysis={analysis} lines={geometry} side={side} proof={proof}/>}
    </div>
    {locks&&lines&&<ParagraphLocks snapshot={snapshot} lines={lines} controls={locks}/>}
    <LinkedFrames snapshot={snapshot}/>
    {snapshot.frames?snapshot.frames.map(frame=><Flatterzone key={frame.nodeId} paper={ref} zone={options.zone} onChange={onZoneChange} bounds={{top:frame.top*previewScale,width:(frame.width-measureInset)*previewScale,height:frame.height*previewScale}}/>):<Flatterzone paper={ref} zone={options.zone} onChange={onZoneChange}
      bounds={measureInset?{top:0,width:(width-measureInset)*previewScale,height:height*previewScale}:undefined}/>}
    {rail&&lines&&geometry.length===lines.length&&<LineMetricsRail lines={geometry} text={snapshot.text} report={report} rail={rail}/>}
  </div>;
}
