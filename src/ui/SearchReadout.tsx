import type {Candidate,DocumentSnapshot,SearchTelemetry} from '../shared/types';

export function SearchReadout({stats,snapshot,candidate}:{stats?:SearchTelemetry;snapshot:DocumentSnapshot|null;candidate?:Candidate}){
  const number=(n:number)=>n.toLocaleString('en-US');
  const values=[
    [snapshot?.frames?'Linked frames':'Frame',snapshot?.frames?String(snapshot.frames.length):snapshot?`${snapshot.frame.width.toFixed(1)} × ${snapshot.frame.height.toFixed(1)} pt`:'—'],
    ['Search time',stats?`${(stats.elapsedMs/1000).toFixed(1)} s`:'—'],
    ['Comparisons',stats?number(stats.comparisons):'—'],
    ['Comparisons / s',stats&&stats.elapsedMs>0?number(Math.round(stats.comparisons/(stats.elapsedMs/1000))):'—'],
    ['Complete paths',stats?number(stats.layouts):'—'],
    [candidate?.partial?'Prefix cost':'Layout cost',candidate?candidate.score.toFixed(2):'—'],
  ];
  return <dl className="search-readout" aria-label="Search measurements">{values.map(([label,value])=><div key={label}><dt>{label}</dt><dd title={value}>{value}</dd></div>)}</dl>;
}
