import type {Candidate} from '../shared/types';
import {layoutKey} from './diversity';

/** Limit all interim previews, including native verification updates. Zero disables them. */
export function previewLimiter(updatesPerSecond:number,now=Date.now){
  let lastTime=-Infinity;
  return()=>{const time=now();if(updatesPerSecond<=0||time-lastTime<1000/updatesPerSecond)return false;lastTime=time;return true;};
}
/** Copy only improved complete layouts; never stream the search beam. */
export function intermediatePublisher(emit:(candidate:Candidate)=>void,now=Date.now,updatesPerSecond=2){
  let lastTime=-Infinity,lastScore=Infinity,lastLayout='';
  return(candidate:Candidate)=>{
    if(updatesPerSecond<=0||candidate.score>=lastScore||now()-lastTime<1000/updatesPerSecond)return;
    const key=layoutKey(candidate);if(key===lastLayout)return;
    lastScore=candidate.score;lastLayout=key;lastTime=now();emit(candidate);
  };
}
