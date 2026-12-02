import type {CSSProperties} from 'react';
import type {Candidate} from '../shared/types';
import {IMPLICIT_VARIANTS_PER_GROUP,type implicitGroup} from '../core/implicit-search';

export type VariantRow=ReturnType<typeof implicitGroup>&{indices:number[]};
const columns=Array.from({length:IMPLICIT_VARIANTS_PER_GROUP},(_,index)=>index);
const headings=['Lowest cost','2nd','3rd','4th'];

export function ImplicitVariants({rows,candidates,selected,refined,busy,choose,refine}:{
  rows:VariantRow[];
  candidates:Candidate[];
  selected:number;
  refined:boolean;
  busy:boolean;
  choose:(index:number)=>void;
  refine:(index:number)=>void;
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
          <button type="button" disabled={busy} aria-pressed={selected===index&&!refined}
            aria-label={label+', cost '+variant.score.toFixed(2)} onClick={()=>choose(index)}>
            <span className="variant-score">{variant.score.toFixed(2)}</span>
          </button>
          <button type="button" className="variant-refine" disabled={busy} aria-pressed={selected===index&&refined}
            aria-label={'Refine '+label+' with tracking'} title="Fit the rhythm with tracking" onClick={()=>refine(index)}>++</button>
        </div></td>;
      })}</tr>
    </tbody>)}
  </table>;
}
