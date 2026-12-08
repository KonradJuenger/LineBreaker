import type {Candidate, DocumentSnapshot, ScoreBreakdown} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout,type Measure} from './search';
import {METRIC_PROFILE,refinementProfile} from './metric-profile';
import {ragFit} from './rag-fit';
import {analyzeRivers,lineFrame,type RiverPoint} from './typography';
import {adjustmentChange,adjustmentCost,visibleCharacters} from './width-fit';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile=refinementProfile(candidate.refinement?.stage,candidate.refinement?.discounts),measure?:Measure):Candidate{
  const rivers:RiverPoint[][]=[];
  const riverCost=analyzeRivers(candidate.lines,snapshot.selection,rivers,METRIC_PROFILE,snapshot.frames).cost;
  const reference={...candidate.options,zone:candidate.referenceZone??candidate.options.zone,zoneSlack:undefined};
  const measuredLines=candidate.measureInset||candidate.lines.some(line=>line.measureInset)?
    candidate.lines.map(line=>line.measureInset?{...line,available:line.available+line.measureInset}:line):candidate.lines;
  const rag=ragFit(measuredLines,reference,snapshot.selection,snapshot.frames,riverCost);
  const report=analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,measure,{rivers,readings:rag.readings});
  const additionalCost=report.findings.reduce((sum,finding)=>
    finding.issue==='gap'||finding.issue==='texture'?sum+finding.cost:sum,0);
  const scoreBreakdown:ScoreBreakdown={rhythm:0,contour:0,breaks:0,adjustments:0,spacing:additionalCost,length:0};
  scoreLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,scoreBreakdown,riverCost);
  scoreBreakdown.rhythm=(rag.position+rag.rhythm)/4;
  scoreBreakdown.contour=Number.isFinite(scoreBreakdown.contour)?rag.defects/4:Infinity;
  scoreBreakdown.spacing=additionalCost+rag.rivers/4;
  const score=Object.values(scoreBreakdown).reduce((sum,cost)=>sum+cost,0);
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  const active=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
  const hyphens=active.filter(line=>line.hyphen).length;
  let typography=0,previous:Candidate['lines'][number]|undefined,previousCount=0;
  for(const line of active){
    const source=snapshot.text?.slice(line.begin,line.end)??line.text;
    const count=visibleCharacters(source);
    typography+=count*adjustmentCost(line,METRIC_PROFILE);
    if(previous?.paragraph===line.paragraph&&lineFrame(previous,snapshot.frames)===lineFrame(line,snapshot.frames)){
      typography+=Math.min(count,previousCount)*adjustmentChange(line,previous,METRIC_PROFILE);
    }
    previous=line;
    previousCount=count;
  }
  const comparison={
    visual:Number.isFinite(scoreBreakdown.contour)?rag.cost:Infinity,
    reading:hyphens+typography/20,
    hyphens,
    tracking:Math.max(0,...active.map(line=>Math.abs(line.tracking))),
    scaling:Math.max(0,...active.map(line=>Math.abs(1-line.widthScale)*100)),
    rag:{placement:rag.position,shape:rag.rhythm,defects:rag.defects,rivers:rag.rivers},
  };
  return {...candidate,report,score,scoreBreakdown,comparison,rivers:measured?report.rivers.length:undefined};
}
