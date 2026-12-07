import {describe,expect,it} from 'vitest';
import {graphMarkerHeight,spreadGraphPoints} from '../src/ui/graph-placement';

describe('graph marker placement',()=>{
  it('compresses dense groups toward their score coordinates while retaining the detailed grid',()=>{
    const points=Array.from({length:160},(_,index)=>({x:280+index%4*80,y:200+index%5*60}));
    const place=(spread:number)=>spreadGraphPoints(points,720,544,48,spread);
    const detailed=place(1);
    const middle=place(.3);
    const overview=place(.16);
    expect(overview.map(mark=>mark.point)).toEqual(detailed.map(mark=>mark.point));
    for(const [index,mark] of detailed.entries()){
      const distance=({position,anchor}:typeof mark)=>Math.hypot(position.x-anchor.x,position.y-anchor.y);
      expect(distance(middle[index])).toBeCloseTo(distance(mark)*.3);
      expect(distance(overview[index])).toBeCloseTo(distance(mark)*.16);
      expect(detailed.slice(index+1).every(other=>Math.abs(mark.position.x-other.position.x)>=48
        ||Math.abs(mark.position.y-other.position.y)>=graphMarkerHeight)).toBe(true);
    }
  });
});
