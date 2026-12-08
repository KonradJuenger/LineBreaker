import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../shared/types';
import {METRIC_PROFILE} from './metric-profile';
import {target,type RhythmCosts,type RhythmReading} from './rhythm';
import {lineFrame} from './typography';

function residual(line:LineMeasurement,index:number,factors:readonly number[]){
  return line.width-line.available*factors[index%factors.length];
}

function ragTerms(line:LineMeasurement,previous:LineMeasurement|undefined,before:LineMeasurement|undefined,index:number,
  factors:readonly number[],natural:boolean,inner:number,threshold:number){
  const error=residual(line,index,factors);
  const fill=natural?100*line.width/line.available:0;
  const miss=natural?0:100*error/line.available;
  const position=natural ? .02*Math.max(0,90-Math.max(fill,inner))**2 : 0;
  let defect=natural?2*Math.max(0,inner-fill)**2:0;
  if(previous&&before){
    const previousError=residual(previous,index-1,factors);
    const second=100*(error-previousError)/Math.max(line.available,previous.available);
    const first=100*(previousError-residual(before,index-2,factors))/Math.max(before.available,previous.available);
    const cut=Math.min(-first,second);
    const stair=first*second>0?Math.min(Math.abs(first),Math.abs(second)):0;
    defect+=2*Math.max(0,cut-threshold,stair-100*METRIC_PROFILE.nearEdge)**2;
  }
  return {position,miss,defect};
}

function placementCost(sum:number,count:number,slack:number){
  return count?count*Math.max(0,Math.abs(sum/count)-slack)**2:0;
}

function patternIncrement(miss:number,sum:number,count:number,slack:number){
  // Online update of the centered sum of squares. Slack affects the mean only.
  const shape=count?count/(count+1)*(miss-sum/count)**2:0;
  if(!slack)return miss**2+shape;
  return 2*shape+placementCost(sum+miss,count+1,slack)-placementCost(sum,count,slack);
}

function prepareTerms(options:OptimizerOptions){
  const natural=options.rhythm==='natural'&&!options.anchorRhythm;
  const slack=100*(options.zoneSlack??0);
  const inner=100*(1-options.zone-options.tolerance)-slack;
  const threshold=100*(natural?Math.min(options.zone,.12)/2:METRIC_PROFILE.nearEdge);
  const period=options.rhythm==='natural'?1:options.rhythm==='custom'?options.pattern.length:2;
  const phases:RhythmReading[]=options.rhythm==='alternating'?['short-long','long-short']:['pattern'];
  return {natural,slack,phases,terms:phases.map(phase=>{
    const factors=Array.from({length:period},(_,index)=>target(options,index,1,phase));
    return (line:LineMeasurement,previous:LineMeasurement|undefined,before:LineMeasurement|undefined,index:number)=>
      ragTerms(line,previous,before,index,factors,natural,inner,threshold);
  })};
}

export function prepareRag(options:OptimizerOptions){
  const {natural,slack,terms}=prepareTerms(options);
  const primary=terms[0],alternate=terms.at(1);
  return (costs:RhythmCosts,line:LineMeasurement,index:number,previous?:LineMeasurement,before?:LineMeasurement):RhythmCosts=>{
    if(!ragLineIncluded(line,options)||!(line.available>0))return costs;
    const first=primary(line,previous,before,index);
    if(natural){
      const cost=costs[0]+first.position+first.defect;
      return [cost,cost,0,0,costs[4]+1];
    }
    const second=alternate?.(line,previous,before,index)??first;
    const a=costs[0]+first.defect+patternIncrement(first.miss,costs[2],costs[4],slack);
    const b=alternate?costs[1]+second.defect+patternIncrement(second.miss,costs[3],costs[4],slack):a;
    return [a,b,costs[2]+first.miss,costs[3]+second.miss,costs[4]+1];
  };
}

export function ragLineIncluded(line:LineMeasurement,options:OptimizerOptions){
  return !line.final||options.includeFinal||line.breakKind==='forced';
}

export function ragFit(lines:LineMeasurement[],options:OptimizerOptions,selection:DocumentSnapshot['selection'],
  frames?:DocumentSnapshot['frames'],riverCost=0){
  const {natural,slack,phases,terms:phaseTerms}=prepareTerms(options);
  let position=0,rhythm=0,defects=0,count=0;
  const readings=new Map<number,RhythmReading>();
  for(let start=0;start<lines.length;){
    let end=start;
    while(end<lines.length&&lines[end].paragraph===lines[start].paragraph)end++;
    let best:{position:number;rhythm:number;defects:number;count:number;phase:RhythmReading}|undefined;
    for(const [index,phase] of phases.entries()){
      let sum=0,signed=0,damage=0,eligible=0;
      let previous:LineMeasurement|undefined,before:LineMeasurement|undefined;
      for(let i=start;i<end;i++){
        const line=lines[i];
        if(line.begin<selection.begin||line.begin>=selection.end||!ragLineIncluded(line,options)){
          before=previous=undefined;
          continue;
        }
        if(!(line.available>0))return {position:Infinity,rhythm:0,defects:0,rivers:0,cost:Infinity,readings};
        if(previous&&lineFrame(previous,frames)!==lineFrame(line,frames))before=previous=undefined;
        const terms=phaseTerms[index](line,previous,before,i-start);
        // The signed and squared residuals separate placement from shape without counting a miss twice.
        sum+=natural?terms.position:terms.miss**2;
        signed+=terms.miss;
        damage+=terms.defect;
        eligible++;
        before=previous;
        previous=line;
      }
      const placement=natural?sum:placementCost(signed,eligible,slack);
      const relative=natural?0:2*Math.max(0,sum-signed**2/Math.max(1,eligible));
      if(!best||placement+relative+damage<best.position+best.rhythm+best.defects){
        best={position:placement,rhythm:relative,defects:damage,count:eligible,phase};
      }
    }
    if(best){
      position+=best.position;
      rhythm+=best.rhythm;
      defects+=best.defects;
      count+=best.count;
      readings.set(lines[start].paragraph,best.phase);
    }
    start=end;
  }
  position/=Math.max(1,count);
  rhythm/=Math.max(1,count);
  defects/=Math.max(1,count);
  const rivers=options.avoidRivers?16*riverCost/Math.max(1,count):0;
  return {position,rhythm,defects,rivers,cost:position+rhythm+defects+rivers,readings};
}
