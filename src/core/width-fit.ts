import type {Adjustment,OptimizerOptions} from '../shared/types';

const axes=['tracking','widthScale'] as const;
const key=(a:Adjustment)=>[a.tracking,a.widthScale].join('/');

export function adjustmentCost(a:Adjustment){
  return Math.abs(a.tracking)/15+Math.abs(a.widthScale-1)*80;
}

export function adjustments(options:OptimizerOptions):Adjustment[]{
  const values=(l:OptimizerOptions['tracking'],normal:number)=>{
    if(!l.enabled)return [normal];
    const fractions=options.fitTypography&&!options.perLine
      ?[0,.25,.5,.75,1]:[0,.5,1];
    return [...new Set([l.min,l.max,Math.max(l.min,Math.min(l.max,normal)),...fractions.slice(1,-1).map(f=>l.min+(l.max-l.min)*f)])];
  };
  return values(options.tracking,0).flatMap(tracking=>values(options.widthScale,1).map(widthScale=>({tracking,widthScale})));
}

export function widthFitter(options:OptimizerOptions,styles:Adjustment[]){
  const indices=new Map(styles.map((style,index)=>[key(style),index]));
  const spans=axes.flatMap(axis=>{
    const {enabled,min,max}=options[axis];
    if(!enabled||min===max)return [];
    return styles.flatMap((style,first)=>style[axis]===min
      ?[{axis,style,first,last:indices.get(key({...style,[axis]:max}))!,min,max}]
      :[]);
  });
  return (widths:number[],available:number)=>{
    const fractions=options.anchorRhythm
      ?options.rhythm==='natural'?[1]:options.rhythm==='custom'?[0,.5,1]:[0,1]
      :[0,.25,.5,.75,1];
    const seen=new Set(indices.keys());
    const fits:Adjustment[]=[];
    for(const fraction of fractions){
      // Leave space for floating-point rounding at the column edge.
      const desired=available*(1-options.zone*(1-fraction))-1e-7;
      let best:Adjustment|undefined,cost=Infinity;
      for(const {axis,style,first,last,min,max} of spans){
        const from=widths[first],to=widths[last];
        if(Math.abs(to-from)<1e-9)continue;
        const ratio=(desired-from)/(to-from);
        if(ratio<0||ratio>1)continue;
        // The shaper's width is affine in any one adjustment with the others held fixed.
        const fit={...style,[axis]:min+(max-min)*ratio};
        const price=adjustmentCost(fit);
        if(price<cost&&!seen.has(key(fit))){best=fit;cost=price;}
      }
      if(best){fits.push(best);seen.add(key(best));}
    }
    return fits;
  };
}
