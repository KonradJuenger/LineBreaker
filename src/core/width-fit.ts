import type {Adjustment,OptimizerOptions} from '../shared/types';
import {METRIC_PROFILE,type MetricProfile} from './metric-profile';

const axes=['tracking','widthScale'] as const;
const key=(a:Adjustment)=>[a.tracking,a.widthScale].join('/');
export function visibleCharacters(text:string){
  const visible=text.replace(/[\s\u00ad\u2028]/gu,'');
  return visible.length-(visible.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length??0);
}

export function adjustmentCost(a:Adjustment,profile:MetricProfile){
  return profile.weights.tracking*(a.tracking/6)**2+profile.weights.glyphWidth*((a.widthScale-1)*100)**2;
}

export function adjustmentChange(a:Adjustment,b:Adjustment,profile:MetricProfile){
  return profile.weights.trackingChange*((a.tracking-b.tracking)/6)**2+
    profile.weights.glyphWidthChange*((a.widthScale-b.widthScale)*100)**2;
}

export function scalingAllowed({tracking,widthScale}:Adjustment,options:OptimizerOptions){
  if(Math.abs(widthScale-1)<1e-8)return true;
  const {min,max}=options.tracking;
  const limit=widthScale>1?max:min;
  return options.tracking.enabled&&options.widthScale.enabled&&Math.sign(limit)===Math.sign(widthScale-1)&&
    Math.abs(tracking-limit)<1e-8&&widthScale>=options.widthScale.min-1e-8&&widthScale<=options.widthScale.max+1e-8;
}

export function adjustments(options:OptimizerOptions):Adjustment[]{
  const values=(l:OptimizerOptions['tracking'],normal:number)=>{
    if(!l.enabled)return [normal];
    const fractions=options.fitTypography&&!options.perLine
      ?[0,.25,.5,.75,1]:[0,.5,1];
    return [...new Set([l.min,l.max,Math.max(l.min,Math.min(l.max,normal)),...fractions.slice(1,-1).map(f=>l.min+(l.max-l.min)*f)])];
  };
  const widths=[...new Set([1,...values(options.widthScale,1)])];
  return values(options.tracking,0).flatMap(tracking=>widths.map(widthScale=>({tracking,widthScale}))
    .filter(style=>scalingAllowed(style,options)));
}

export function widthFitter(options:OptimizerOptions,styles:Adjustment[],profile=METRIC_PROFILE){
  const indices=new Map(styles.map((style,index)=>[key(style),index]));
  const spans=axes.flatMap((axis,index)=>{
    const groups=new Map<number,Adjustment[]>();
    for(const style of styles){
      const fixed=style[axes[1-index]];
      const group=groups.get(fixed)??[];
      group.push(style);groups.set(fixed,group);
    }
    return [...groups.values()].flatMap(group=>{
      if(group.length<2)return [];
      group.sort((a,b)=>a[axis]-b[axis]);
      const style=group[0],end=group.at(-1)!;
      return [{axis,style,first:indices.get(key(style))!,last:indices.get(key(end))!,min:style[axis],max:end[axis]}];
    });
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
        if(!scalingAllowed(fit,options))continue;
        const price=adjustmentCost(fit,profile);
        if(price<cost&&!seen.has(key(fit))){best=fit;cost=price;}
      }
      if(best){fits.push(best);seen.add(key(best));}
    }
    return fits;
  };
}
