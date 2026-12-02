export const LIVE_UPDATES_PER_SECOND = 8;

/** Rate-limit updates at their source. A rate of zero disables updates. */
export function previewLimiter(updatesPerSecond:number,now=()=>performance.now()){
  let lastTime=-Infinity;
  return()=>{const time=now();if(updatesPerSecond<=0||time-lastTime<1000/updatesPerSecond)return false;lastTime=time;return true;};
}
