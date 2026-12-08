import type {Candidate,DocumentSnapshot} from '../shared/types';
type Scope={begin:number;end:number};
export function interventionBand(cost:number){
  return cost<=1e-8?-2:Math.max(-1,Math.ceil(Math.log2(cost)));
}

export function graphFrontier<T>(entries:T[],x:(entry:T)=>number,y:(entry:T)=>number){
  const frontier:T[]=[];
  let bestY=Infinity, bestX=Infinity;
  for(const entry of [...entries].sort((a,b)=>x(a)-x(b)||y(a)-y(b))){
    const height=y(entry),width=x(entry);
    if(height<bestY){bestY=height;bestX=width;frontier.push(entry);}
    else if(height===bestY&&width===bestX)frontier.push(entry);
  }
  return frontier;
}
function lines(candidate:Candidate,scope?:Scope){return candidate.lines.filter(l=>!scope||(l.begin>=scope.begin&&l.begin<scope.end));}
export function layoutKey(candidate:Candidate,scope?:Scope):string{return lines(candidate,scope).map(l=>`${l.end}:${l.hyphen?1:0}`).join(',');}
export function compositionKey(candidate:Candidate,frames?:DocumentSnapshot['frames']):string{
  return candidate.lines.map(line=>{
    const frame=frames?.reduce((owner,entry,index)=>line.y>=entry.top-.25?index:owner,0)??0;
    // Ignore shaped vs. verified measurements and numerical noise in fitted adjustments.
    return [line.begin,line.end,line.next,Number(line.hyphen),frame,Math.round(line.tracking*1e6),Math.round(line.widthScale*1e8),line.measureInset??0].join(':');
  }).join(',');
}
export function scenarioKey(candidate:Candidate){
  return `${candidate.options.zone}/${candidate.measureInset??0}/${candidate.zoneFreedom??0}/${candidate.options.zoneSlack??0}`;
}
export function graphKey(candidate:Candidate,frames?:DocumentSnapshot['frames']){
  return scenarioKey(candidate)+'/'+compositionKey(candidate,frames);
}
export function plotKey(candidate:Candidate,frames?:DocumentSnapshot['frames']){
  return `${candidate.options.zone}/${compositionKey(candidate,frames)}`;
}
export function layoutDistance(a:Candidate,b:Candidate,scope?:Scope):{distance:number;changed:number;boundaries:number}{
  const boundaries=(c:Candidate)=>new Set(lines(c,scope).filter(l=>!l.final).map(l=>`${l.end}:${l.hyphen?1:0}`));
  const x=boundaries(a),y=boundaries(b);let shared=0;for(const end of x)if(y.has(end))shared++;
  const count=Math.max(x.size,y.size);return {distance:count?(count-shared)/count:0,changed:count-shared,boundaries:count};
}
/** Prefer a few meaningfully different layouts; never fill slots with tracking-only copies. */
export function selectDiverseCandidates(input:Candidate[],limit=3,scope?:Scope):Candidate[]{
  const unique=new Map<string,Candidate>();
  for(const c of [...input].sort((a,b)=>a.score-b.score)){const key=layoutKey(c,scope);if(!unique.has(key))unique.set(key,c);}
  const pool=[...unique.values()];if(!pool.length||limit<=0)return [];
  const best=pool.shift()!;const selected=[best];
  const fixed=input.find(candidate=>candidate.breakOnly);
  if(fixed&&fixed!==best&&limit>1){
    selected.push(fixed);
    const index=pool.findIndex(candidate=>layoutKey(candidate,scope)===layoutKey(fixed,scope));
    if(index>=0)pool.splice(index,1);
  }
  // Fixed line costs and difficult frames can raise every score. Keep the
  // allowable difference tied to the length of the layout, not its cost.
  const budget=Math.max(6,Math.min(14,lines(best,scope).length*.65));
  while(pool.length&&selected.length<limit){
    let choice=-1,utility=-Infinity;
    for(let i=0;i<pool.length;i++){
      const c=pool[i];if(c.score>best.score+budget)continue;
      const distances=selected.map(s=>layoutDistance(c,s,scope));
      if(distances.some(d=>d.changed<Math.min(2,d.boundaries)||d.distance<.15))continue;
      const value=Math.min(...distances.map(d=>d.distance))*10-(c.score-best.score)/Math.max(1,budget/4);
      if(value>utility){utility=value;choice=i;}
    }
    if(choice<0)break;
    selected.push(pool.splice(choice,1)[0]);
  }
  return selected;
}
