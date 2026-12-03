import type {CSSProperties} from 'react';
import type {Candidate,RefinementStage} from '../shared/types';
import {IMPLICIT_VARIANTS_PER_GROUP,type implicitGroup} from '../core/implicit-search';

export type VariantRow=ReturnType<typeof implicitGroup>&{indices:number[]};
const columns=Array.from({length:IMPLICIT_VARIANTS_PER_GROUP},(_,index)=>index);
const headings=['Lowest cost','2nd','3rd','4th'];

export function VariantStageButton({label,stage,busy,choose,available}:{label:string;stage?:RefinementStage;busy:boolean;choose:(stage:RefinementStage)=>void;available:RefinementStage[]}){
  const next=available.find(value=>value>(stage??0))??available[0];
  const title=next===3?'Show +++ tracking refinement':next===2?'Show ++ variant':
    next===1?(stage===1?'No ++ layout met the hyphenation limit':'Show + variant'):'No refinement found';
  return <button type="button" className="variant-refine" disabled={busy||!next||next===stage} aria-pressed={Boolean(stage)}
    aria-label={'Refine '+label} aria-description={title} title={title} onClick={()=>choose(next)}>{'+'.repeat(stage??1)}</button>;
}

export function ImplicitVariants({rows,candidates,selected,stage,busy,choose,refine,stagesFor}:{
  rows:VariantRow[];
  candidates:Candidate[];
  selected:number;
  stage?:RefinementStage;
  busy:boolean;
  choose:(index:number)=>void;
  refine:(index:number,stage:RefinementStage)=>void;
  stagesFor:(index:number)=>RefinementStage[];
}){
  const scores=rows.flatMap(row=>row.indices.map(index=>candidates[index].score));
  const lowest=Math.min(...scores),span=Math.max(...scores)-lowest;
  return <table className="variant-grid" aria-label="Variants by allowed changes">
    <thead><tr>{headings.map(heading=><th key={heading} scope="col">{heading}</th>)}</tr></thead>
    {rows.map(row=><tbody key={row.key}>
      <tr><th scope="rowgroup" colSpan={columns.length}>{row.name}{row.wider&&<small>Wider limits</small>}</th></tr>
      <tr>{columns.map(position=>{
        const index=row.indices[position];
        const variant=candidates[index];
        if(!variant)return <td key={position} className="variant-empty">—</td>;
        const rank=span>1e-9?(variant.score-lowest)/span:0;
        const color='oklch(60% .19 '+(202+130*rank)+')';
        const style={'--variant-score-color':color} as CSSProperties;
        const label=row.name+(row.wider?' with wider limits':'')+', variant '+(position+1);
        return <td key={position}><div className="variant-split" style={style}>
          <button type="button" disabled={busy} aria-pressed={selected===index&&!stage}
            aria-label={label+', cost '+variant.score.toFixed(2)} onClick={()=>choose(index)}>
            <span className="variant-score">{variant.score.toFixed(2)}</span>
          </button>
          <VariantStageButton label={label} stage={selected===index?stage:undefined} busy={busy} choose={stage=>refine(index,stage)} available={stagesFor(index)}/>
        </div></td>;
      })}</tr>
    </tbody>)}
  </table>;
}
