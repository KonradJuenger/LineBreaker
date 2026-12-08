import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../shared/types';
import {initialRhythmCosts,target,type RhythmReading} from './rhythm';
import {prepareRag} from './rag-fit';
import {lineFrame} from './typography';
import type {Measure} from './search';

export const refinementTrackingLimit=6;
const epsilon=.001;
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));

type Row={index:number;position:number;line:LineMeasurement;edge:number;min:number;max:number;slope:number};

function fitEdges(rows:Row[],aim:(row:Row)=>number){
  let before=0,error=0,tracking=0;
  const edges=rows.map(row=>{
    const ideal=aim(row),adjusted=clamp(ideal,row.min,row.max);
    const edge=row.slope>1e-9&&Math.abs(adjusted-row.edge)>epsilon?adjusted:row.edge;
    before+=(ideal-row.edge)**2;
    error+=(ideal-edge)**2;
    if(edge!==row.edge)tracking+=Math.abs(edge-row.edge)/row.slope;
    return edge;
  });
  return {edges,before,error,tracking};
}

function evenEdge(rows:Row[],zone:number){
  const inner=Math.max(...rows.map(({line})=>line.x+line.available*(1-zone)));
  const outer=Math.min(...rows.map(({line})=>line.x+line.available))-1e-7;
  if(inner>outer)return;
  const low=Math.max(inner,...rows.map(row=>row.min));
  const high=Math.min(outer,...rows.map(row=>row.max));
  if(low<=high){
    // At equal fit quality the weighted median uses the least total tracking.
    const movable=rows.filter(row=>row.slope>0).sort((a,b)=>a.edge-b.edge);
    let remaining=movable.reduce((total,row)=>total+1/row.slope,0)/2;
    for(const row of movable){
      remaining-=1/row.slope;
      if(remaining<=0)return clamp(row.edge,low,high);
    }
    return low;
  }
  let start=inner,end=outer;
  for(let i=0;i<32;i++){
    const mid=(start+end)/2;
    const slope=rows.reduce((sum,row)=>sum+mid-clamp(mid,row.min,row.max),0);
    if(slope<0)start=mid;else end=mid;
  }
  return (start+end)/2;
}

export function refineTracking(lines:LineMeasurement[],options:OptimizerOptions,snapshot:DocumentSnapshot,measure:Measure){
  const groups=new Map<string,Row[]>();
  const alternatingRows=new Map<number,Row[]>();
  let paragraph=-1,position=0;
  for(const [index,line] of lines.entries()){
    if(line.paragraph!==paragraph){paragraph=line.paragraph;position=0;}
    const linePosition=position++;
    if(line.final&&!options.includeFinal||line.begin<snapshot.selection.begin||line.begin>=snapshot.selection.end)continue;
    const edge=line.x+line.width;
    const slope=(measure(line.begin,line.end,line.hyphen,{...line,tracking:line.tracking+1})-
      measure(line.begin,line.end,line.hyphen,line));
    let min=edge,max=edge;
    const {enabled,min:allowedMin,max:allowedMax}=options.tracking;
    if(line.widthScale===1&&slope>1e-9&&(!enabled||(line.tracking>=allowedMin&&line.tracking<=allowedMax))){
      const limit=refinementTrackingLimit;
      const lower=Math.max(enabled?allowedMin:-Infinity,Math.min(-limit,line.tracking),line.tracking-limit);
      const upper=Math.min(enabled?allowedMax:Infinity,Math.max(limit,line.tracking),line.tracking+limit);
      min=Math.max(line.x,edge+slope*(lower-line.tracking));
      max=Math.min(line.x+line.available-1e-7,edge+slope*(upper-line.tracking));
      if(max<min){min=edge;max=edge;}
    }
    const frame=snapshot.frames?.filter(frame=>frame.top<=line.y+.25).at(-1)?.top??0;
    const key=`${paragraph}/${frame}`;
    const rows=groups.get(key)??[];
    const row={index,position:linePosition,line,edge,min,max,slope};
    rows.push(row);
    groups.set(key,rows);
    if(options.rhythm==='alternating'){
      const body=alternatingRows.get(paragraph)??[];
      body.push(row);
      alternatingRows.set(paragraph,body);
    }
  }
  const patternedFit=(rows:Row[],phase:RhythmReading)=>fitEdges(rows,({line,position})=>line.x+target(options,position,line.available,phase));
  const cost=(rows:Row[],edges:number[],phase:RhythmReading)=>{
    const adjusted=rows.map(({line},i)=>({...line,width:edges[i]-line.x}));
    const targetOptions=phase==='pattern'?options:{...options,rhythm:phase};
    const advance=prepareRag(targetOptions);
    let costs=initialRhythmCosts;
    for(let i=0;i<rows.length;i++){
      const line=adjusted[i],frame=lineFrame(line,snapshot.frames);
      const previous=i>0&&lineFrame(adjusted[i-1],snapshot.frames)===frame?adjusted[i-1]:undefined;
      const before=previous&&i>1&&lineFrame(adjusted[i-2],snapshot.frames)===frame?adjusted[i-2]:undefined;
      costs=advance(costs,line,rows[i].position,previous,before);
    }
    return costs[0]/rows.length;
  };
  const phases=new Map<number,RhythmReading>();
  for(const [paragraph,rows] of alternatingRows){
    const shortLong=patternedFit(rows,'short-long'),longShort=patternedFit(rows,'long-short');
    const difference=cost(rows,shortLong.edges,'short-long')-cost(rows,longShort.edges,'long-short');
    phases.set(paragraph,(Math.abs(difference)<=epsilon**2?shortLong.tracking<=longShort.tracking:difference<0)?'short-long':'long-short');
  }

  const result=[...lines];
  let before=0,after=0,count=0,changed=false,evenFallback=false;
  for(const rows of groups.values()){
    const even=rows.length>1?evenEdge(rows,options.zone):undefined;
    const evenFit=even===undefined?undefined:fitEdges(rows,()=>even);
    let best=evenFit;
    if(options.rhythm!=='natural'){
      const phase=phases.get(rows[0].line.paragraph)??'pattern';
      const pattern=patternedFit(rows,phase);
      best=evenFit&&!options.anchorRhythm&&pattern.error>epsilon**2&&
        cost(rows,evenFit.edges,phase)<cost(rows,pattern.edges,phase)?evenFit:pattern;
      evenFallback||=best===evenFit;
      if(cost(rows,best.edges,phase)>=cost(rows,rows.map(row=>row.edge),phase)-epsilon**2)continue;
    }
    if(!best)continue;
    before+=best.before;after+=best.error;count+=rows.length;
    for(const [i,row] of rows.entries()){
      const edge=best.edges[i];
      if(edge===row.edge||edge>row.line.x+row.line.available)continue;
      result[row.index]={...row.line,width:edge-row.line.x,tracking:row.line.tracking+(edge-row.edge)/row.slope,
        geometrySource:'fitted estimate',wordGaps:undefined,gapSource:undefined};
      changed=true;
    }
  }
  if(!changed||before-after<=epsilon**2)return;
  return {lines:result,refinement:{before:Math.sqrt(before/count),after:Math.sqrt(after/count),evenFallback}};
}
