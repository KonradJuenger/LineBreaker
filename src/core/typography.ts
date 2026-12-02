import type {LineMeasurement,OptimizerOptions,WordGap} from '../shared/types';
import type {Measure} from './search';

export const shortEndingRatio = .35;
export const strandedAtStart = /^[,.;:!?%)\]»”’]/u;
export const strandedAtEnd = /[([{«„“‘]$/u;
export interface RiverPoint extends WordGap { line: number }

export function inwardCut(before:LineMeasurement,middle:LineMeasurement,after:LineMeasurement,options:OptimizerOptions){
  if(middle.paragraph!==before.paragraph||middle.paragraph!==after.paragraph||middle.final||(after.final&&!options.includeFinal))return 0;
  const allowance=options.rhythm==='natural'?Math.min(options.zone,.12):options.zone;
  const normalize=Math.max(before.available,middle.available,after.available,1);
  const neighbors=Math.min(before.x+before.width,after.x+after.width);
  return Math.max(0,(neighbors-middle.x-middle.width)/normalize-allowance-options.tolerance);
}

/** Use shaped advances to locate interior gaps. Never treat the rag as a gap. */
export function measureWordGaps(line:LineMeasurement,text:string,measure:Measure):WordGap[]{
  const fragment=text.slice(line.begin,line.end);
  const gaps:WordGap[]=[];
  for(const match of fragment.matchAll(/[ \u00a0\u202f]+/g)){
    const start=match.index,end=start+match[0].length;
    if(start===0||end===fragment.length)continue;
    const left=measure(line.begin,line.begin+start,false,line);
    const right=measure(line.begin,line.begin+end,false,line);
    if(left>=0&&right>left&&right<line.width)gaps.push({left,right});
  }
  return gaps;
}

/** Count a river when a chain of interior spaces reaches three consecutive lines. */
export function analyzeRivers(lines:LineMeasurement[],selection:{begin:number;end:number},rivers?:RiverPoint[][]){
  type Track=WordGap & {center:number;depth:number;path?:RiverPoint[]};
  let previous:Track[]=[];
  let paragraph=-1,count=0,cost=0;
  for(const [index,line] of lines.entries()){
    if(line.begin<selection.begin||line.begin>=selection.end){previous=[];continue;}
    if(line.paragraph!==paragraph){previous=[];paragraph=line.paragraph;}
    const used=new Set<Track>();
    const tracks:Track[]=[];
    for(const gap of line.wordGaps??[]){
      const left=line.x+gap.left,right=line.x+gap.right,center=(left+right)/2;
      const drift=Math.min(2,Math.max(.4,(right-left)*.45));
      let closest:Track|undefined,distance=Infinity;
      for(const track of previous){
        const offset=Math.abs(center-track.center);
        if(used.has(track)||offset>drift||left>track.right||right<track.left||offset>=distance)continue;
        closest=track;distance=offset;
      }
      const depth=(closest?.depth??0)+1;
      if(closest)used.add(closest);
      if(depth===3)count++;
      if(depth>=3)cost+=Math.min(3,.8+(depth-3)*.65);
      const path=rivers?(closest?.path??[]):undefined;
      if(path){
        path.push({line:index,left,right});
        if(depth===3)rivers!.push(path);
      }
      tracks.push({left,right,center,depth,path});
    }
    previous=tracks;
  }
  return {count,cost};
}
