import {expect,it} from 'vitest';
import {refineTracking} from '../src/core/tracking-refinement';
import {DEFAULTS} from '../src/shared/options';
import type {DocumentSnapshot,LineMeasurement,OptimizerOptions} from '../src/shared/types';

const rows=(widths:number[]):LineMeasurement[]=>widths.map((width,i)=>({
  width,available:100,x:0,y:14*i,height:14,paragraph:0,begin:10*i,end:10*i+9,next:10*i+10,text:'Some text',
  final:false,hyphen:false,tracking:0,widthScale:1,
}));
const snapshot={selection:{begin:0,end:100}} as DocumentSnapshot;
const fit=(lines:LineMeasurement[],rhythm:OptimizerOptions['rhythm'],slope=1)=>
  refineTracking(lines,{...DEFAULTS,rhythm},snapshot,(begin,_,_hyphen,style)=>lines[begin/10].width+style.tracking*slope);

it('reaches exact pattern targets with the required tracking and keeps the original breaks',()=>{
  const lines=rows([86,98,87,97,35]);
  lines[4].final=true;
  lines[1].hyphen=true;
  const refined=fit(lines,'short-long')!;
  expect(refined.lines.map(line=>Math.round(line.width))).toEqual([85,100,85,100,35]);
  expect(refined.lines.map(line=>Math.round(line.tracking))).toEqual([-1,2,-2,3,0]);
  expect(refined.refinement).toMatchObject({after:expect.closeTo(0),evenFallback:false});
  expect(refined.lines[4]).toBe(lines[4]);
  expect(refined.lines.map(line=>[line.end,line.next,line.hyphen,line.widthScale]))
    .toEqual(lines.map(line=>[line.end,line.next,line.hyphen,line.widthScale]));
});

it('keeps scaled lines at their tracking limit during the fixed-break pass',()=>{
  const lines=rows([86,98,87,97]);
  lines[2]={...lines[2],tracking:6,widthScale:1.01};
  const refined=fit(lines,'short-long')!;
  expect(refined.lines[2]).toBe(lines[2]);
  expect(refined.lines.some((line,i)=>line.tracking!==lines[i].tracking)).toBe(true);
});

it('uses the least total tracking for reachable even endings',()=>{
  const refined=fit(rows([86,89,90]),'natural')!;
  expect(refined.lines.map(line=>line.width)).toEqual([89,89,89]);
  expect(refined.lines.map(line=>line.tracking)).toEqual([3,0,-1]);
});

it('prefers a regular edge when the specified pattern is out of reach',()=>{
  const refined=fit(rows([90,91,92]),'short-long',.25)!;
  expect(refined.refinement).toMatchObject({after:0,evenFallback:true});
  expect(refined.lines.map(line=>line.tracking)).toEqual([4,0,-4]);
  expect(fit(rows([90,90]),'short-long',.25)).toBeUndefined();
});

it('limits the adjustment and leaves unselected lines alone',()=>{
  const lines=rows([64,90,98]);
  const measure=(begin:number,_end:number,_hyphen:boolean,style:{tracking:number})=>lines[begin/10].width+style.tracking*.1;
  const result=refineTracking(lines,DEFAULTS,{...snapshot,selection:{begin:10,end:30}},measure)!;
  expect(result.lines[0]).toBe(lines[0]);
  expect(result.lines[1].tracking).toBeCloseTo(6);
  expect(result.lines[2].tracking).toBeCloseTo(-6);
});

it('honors tighter tracking limits on the original variant',()=>{
  const lines=rows([87,93]);
  const options={...DEFAULTS,tracking:{enabled:true,min:0,max:1}};
  const result=refineTracking(lines,options,snapshot,(begin,_,_hyphen,style)=>lines[begin/10].width+style.tracking)!;
  expect(result.lines.map(line=>line.tracking)).toEqual([1,0]);
});
