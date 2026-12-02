import type {Candidate, DocumentSnapshot} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout} from './search';
import type {MetricProfile} from './metric-profile';
import {implicitReferenceOptions} from './implicit-search';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile?:MetricProfile):Candidate{
  const evaluation=candidate.searchMode==='implicit'?implicitReferenceOptions(candidate.options):candidate.options;
  const report=analyzeLayout(candidate.lines,evaluation,snapshot.selection,snapshot,profile);
  const additionalCost=report.findings.reduce((sum,finding)=>
    finding.issue==='gap'||finding.issue==='texture'?sum+finding.cost:sum,0);
  const score=scoreLayout(candidate.lines,evaluation,snapshot.selection,snapshot,profile)+additionalCost;
  const display=candidate.options.anchorRhythm!==evaluation.anchorRhythm
    ?analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile):report;
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  return {...candidate,report:display,score,rivers:measured?report.rivers.length:undefined};
}
