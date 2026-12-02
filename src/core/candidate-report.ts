import type {Candidate, DocumentSnapshot} from '../shared/types';
import {analyzeLayout} from './layout-analysis';
import {scoreLayout} from './search';
import type {MetricProfile} from './metric-profile';

export function reportCandidate(snapshot:DocumentSnapshot,candidate:Candidate,profile?:MetricProfile):Candidate{
  const report=analyzeLayout(candidate.lines,candidate.options,snapshot.selection,snapshot,profile);
  const score=scoreLayout(candidate.lines,{...candidate.options,avoidRivers:false},snapshot.selection)+report.cost;
  const measured=report.lines.some(line=>line.spacing.status==='measured');
  return {...candidate,report,score,rivers:measured?report.rivers.length:undefined};
}
