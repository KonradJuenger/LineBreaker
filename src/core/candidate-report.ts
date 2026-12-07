import type {Candidate, DocumentSnapshot, ScoreBreakdown} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout,type Measure} from './search';
import {METRIC_PROFILE,refinementProfile} from './metric-profile';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile=refinementProfile(candidate.refinement?.stage,candidate.refinement?.discounts),measure?:Measure):Candidate{
  const report=analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,measure);
  const additionalCost=report.findings.reduce((sum,finding)=>
    finding.issue==='gap'||finding.issue==='texture'?sum+finding.cost:sum,0);
  const scoreBreakdown:ScoreBreakdown={rhythm:0,contour:0,breaks:0,adjustments:0,spacing:additionalCost,length:0};
  const score=scoreLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,scoreBreakdown)+additionalCost;
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  const canonical:ScoreBreakdown=profile===METRIC_PROFILE?scoreBreakdown:{rhythm:0,contour:0,breaks:0,adjustments:0,spacing:additionalCost,length:0};
  if(canonical!==scoreBreakdown)scoreLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,METRIC_PROFILE,canonical);
  const active=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
  const comparison={
    visual:canonical.rhythm+canonical.contour+canonical.spacing,
    reading:report.findings.reduce((sum,f)=>sum+(f.issue==='group'||f.issue==='missedBreak'||f.issue==='fragment'?f.cost:f.issue==='punctuation'?METRIC_PROFILE.weights.punctuation:0),0),
    hyphens:active.filter(line=>line.hyphen).length,
    tracking:Math.max(0,...active.map(line=>Math.abs(line.tracking))),
    scaling:Math.max(0,...active.map(line=>Math.abs(1-line.widthScale)*100)),
  };
  return {...candidate,report,score,scoreBreakdown,comparison,rivers:measured?report.rivers.length:undefined};
}
