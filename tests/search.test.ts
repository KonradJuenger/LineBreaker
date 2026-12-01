import { describe, expect, it,vi } from 'vitest';
import { optimize, target,scoreLine } from '../src/core/search';
import { DEFAULTS, validateOptions } from '../src/shared/options';
import type { DocumentSnapshot,LineMeasurement } from '../src/shared/types';
const text = 'Small lines and larger lines form a rhythm with words and spaces between them.';
const snapshot: DocumentSnapshot = { version:1,id:'test',fingerprint:'test',name:'test',text,positions:Array.from({length:text.length+1},(_,i)=>i),glyphs:[{begin:0,end:text.length,family:'test',postscript:'test',style:'',size:10,tracking:0,scaleX:1,scaleY:1}],paragraphs:[{begin:0,end:text.length,left:0,right:0,first:0,leading:12,before:0,after:0}],selection:{begin:0,end:text.length},frame:{width:100,height:300},dpi:72,warnings:[] };
describe('rhythm search',()=>{
  it('uses the inner and outer edges of the zone for short and long lines',()=>{const o={...DEFAULTS,rhythm:'short-long' as const,zone:.2};expect(target(o,0,100)).toBe(80);expect(target(o,1,100)).toBe(100);});
  it('covers the source without overflowing or exceeding allowed adjustments',()=>{const results=optimize(snapshot,DEFAULTS,(a,b,_h,adj)=>(b-a)*5+adj.tracking*.01);expect(results.length).toBeGreaterThan(0);for(const c of results){expect(c.lines[0].begin).toBe(0);expect(c.lines.at(-1)!.next).toBe(text.length);expect(c.lines.every(l=>l.width<=l.available&&l.tracking>=-10&&l.tracking<=10)).toBe(true);for(let i=1;i<c.lines.length;i++)expect(c.lines[i].begin).toBe(c.lines[i-1].next);}});
  it('returns no candidate when frame height is insufficient',()=>{expect(optimize({...snapshot,frame:{width:100,height:1}},DEFAULTS,(a,b)=>(b-a)*5)).toEqual([]);});
  it('rejects invalid limits and malformed exception words',()=>{expect(()=>validateOptions({...DEFAULTS,zone:NaN})).toThrow();expect(()=>validateOptions({...DEFAULTS,exceptions:{word:'wo|rk'}})).toThrow();});
  it('preserves paragraph-wide adjustments when requested',()=>{for(const c of optimize(snapshot,{...DEFAULTS,perLine:false},(a,b)=>(b-a)*5))expect(new Set(c.lines.map(l=>l.tracking)).size).toBe(1);});
  it('heavily penalizes consecutive hyphens and resets the streak per paragraph',()=>{
    const line={width:90,available:100,tracking:0,widthScale:1,fontScale:1,paragraph:0,hyphen:true,final:true} as LineMeasurement;
    const isolated=scoreLine(line,[],DEFAULTS);expect(scoreLine(line,[line],DEFAULTS)-isolated).toBe(40);expect(scoreLine(line,[line,line],DEFAULTS)-isolated).toBe(160);
    expect(scoreLine({...line,paragraph:1},[line,line],DEFAULTS)).toBe(isolated);
  });
  it('does not return duplicate line-break layouts with different tracking',()=>{const c=optimize(snapshot,DEFAULTS,(a,b)=>(b-a)*5);expect(new Set(c.map(c=>c.lines.map(l=>l.end).join(','))).size).toBe(c.length);});
  it('chooses the better alternating direction separately for each paragraph',()=>{
    const line={width:100,available:100,tracking:0,widthScale:1,fontScale:1,hyphen:false,final:false} as LineMeasurement;
    const lines=[100,80,100,80,100,80].map((width,i)=>({...line,width,paragraph:i<3?0:1}));
    const total=(rhythm:'alternating'|'short-long'|'long-short',items=lines)=>items.reduce((sum,l,i)=>sum+scoreLine(l,items.slice(0,i),{...DEFAULTS,rhythm,zone:.2}),0);
    expect(total('alternating')).toBe(0);
    expect(total('short-long')).toBeGreaterThan(0);expect(total('long-short')).toBeGreaterThan(0);
    const mixed=[100,91,79,98].map(width=>({...line,width,paragraph:0}));
    expect(total('alternating',mixed)).toBeCloseTo(Math.min(total('short-long',mixed),total('long-short',mixed)));
    expect(total('alternating',[...mixed].map(l=>({...l,width:100})))).toBeGreaterThan(0);
  });
  it('reports complete interim layouts without changing the search result',()=>{
    const measure=(a:number,b:number)=>(b-a)*5;
    const previews:ReturnType<typeof optimize>[number][]=[];
    const options={...DEFAULTS,rhythm:'alternating' as const};
    const results=optimize(snapshot,options,measure,new Map(),undefined,c=>previews.push(c));
    expect(results).toEqual(optimize(snapshot,options,measure));expect(previews.length).toBeGreaterThan(0);
    for(let i=0;i<previews.length;i++){expect(previews[i].lines.at(-1)!.next).toBe(text.length);expect(previews[i].status).toBe('estimated');if(i)expect(previews[i].score).toBeLessThan(previews[i-1].score);}
  });
  it('reports real search progress before any complete layout exists',()=>{
    let time=0;const clock=vi.spyOn(Date,'now').mockImplementation(()=>time);
    const updates:import('../src/core/search').SearchProgress[]=[];
    try{
      const results=optimize(snapshot,DEFAULTS,(a,b)=>{time+=10;return(b-a)*5;},new Map(),undefined,undefined,p=>updates.push(p));
      expect(results.length).toBeGreaterThan(0);
      expect(updates[0]).toMatchObject({visited:0,comparisons:0,layouts:0});
      expect(updates.some(p=>p.comparisons>0&&p.layouts===0)).toBe(true);
      expect(updates.at(-1)!.visited).toBe(text.length);
      for(let i=1;i<updates.length;i++){expect(updates[i].visited).toBeGreaterThanOrEqual(updates[i-1].visited);expect(updates[i].comparisons).toBeGreaterThanOrEqual(updates[i-1].comparisons);}
    }finally{clock.mockRestore();}
  });
});
