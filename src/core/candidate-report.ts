import type {Candidate, DocumentSnapshot, ScoreBreakdown} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout} from './search';
import {refinementProfile} from './metric-profile';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile=refinementProfile(candidate.refinement?.stage,candidate.refinement?.discounts)):Candidate{
  const report=analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile);
  const additionalCost=report.findings.reduce((sum,finding)=>
    finding.issue==='gap'||finding.issue==='texture'?sum+finding.cost:sum,0);
  const scoreBreakdown:ScoreBreakdown={rhythm:0,contour:0,breaks:0,adjustments:0,spacing:additionalCost,length:0};
  const score=scoreLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,scoreBreakdown)+additionalCost;
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  return {...candidate,report,score,scoreBreakdown,rivers:measured?report.rivers.length:undefined};
}
