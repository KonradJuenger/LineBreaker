import type {Candidate, DocumentSnapshot, ScoreBreakdown} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout,type Measure} from './search';
import {METRIC_PROFILE,refinementProfile} from './metric-profile';
import {patternError} from './rhythm';
import {adjustmentCost} from './width-fit';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile=refinementProfile(candidate.refinement?.stage,candidate.refinement?.discounts),measure?:Measure):Candidate{
  const report=analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,measure);
  const additionalCost=report.findings.reduce((sum,finding)=>
    finding.issue==='gap'||finding.issue==='texture'?sum+finding.cost:sum,0);
  const scoreBreakdown:ScoreBreakdown={rhythm:0,contour:0,breaks:0,adjustments:0,spacing:additionalCost,length:0};
  const score=scoreLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile,scoreBreakdown)+additionalCost;
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  const active=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
  const hyphens=active.filter(line=>line.hyphen).length;
  const {rhythm,contour,spacing}=scoreBreakdown;
  const patterned=candidate.options.rhythm!=='natural'||candidate.options.anchorRhythm;
  const comparison={
    visual:patterned&&Number.isFinite(contour)?patternError(candidate.lines,candidate.options,snapshot.selection):rhythm+contour+spacing,
    // One point per discretionary hyphen. On one line, 6 tracking units cost .54 and 1% width change costs .84.
    reading:hyphens+3*active.reduce((sum,line)=>sum+adjustmentCost(line,METRIC_PROFILE),0),
    hyphens,
    tracking:Math.max(0,...active.map(line=>Math.abs(line.tracking))),
    scaling:Math.max(0,...active.map(line=>Math.abs(1-line.widthScale)*100)),
  };
  return {...candidate,report,score,scoreBreakdown,comparison,rivers:measured?report.rivers.length:undefined};
}
