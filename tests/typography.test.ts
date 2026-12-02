import {expect,it} from 'vitest';
import {analyzeRivers,measureWordGaps} from '../src/core/typography';
import {analyzeLayout} from '../src/core/layout-analysis';
import {scoreLayout,scoreLine,target} from '../src/core/search';
import {DEFAULTS} from '../src/shared/options';
import type {LineMeasurement} from '../src/shared/types';

const line=(overrides:Partial<LineMeasurement>={}):LineMeasurement=>({
  begin:0,end:10,next:11,text:'some words',width:180,available:200,x:0,y:0,height:12,
  final:false,hyphen:false,paragraph:0,tracking:0,widthScale:1,...overrides,
});
const selection={begin:0,end:100};

it('measures internal spaces with the line adjustment and excludes margins',()=>{
  const text='  one two\u00a0three  ';
  const measured=measureWordGaps(line({end:text.length,width:text.length*2,tracking:2}),text,(a,b,_,style)=>(b-a)*style.tracking);
  expect(measured).toEqual([{left:10,right:12},{left:18,right:20}]);
});
it('penalizes connected gaps on three or more lines and counts each continuous river once',()=>{
  const aligned=[0,.4,.7,1].map((x,i)=>line({x,begin:i*11,wordGaps:[{left:60,right:63}]}));
  expect(analyzeRivers(aligned.slice(0,2),selection)).toEqual({count:0,cost:0});
  expect(analyzeRivers(aligned,selection)).toMatchObject({count:1});
  expect(analyzeRivers(aligned,selection).cost).toBeGreaterThan(analyzeRivers(aligned.slice(0,3),selection).cost);
  const staggered=aligned.map((entry,i)=>i===1?{...entry,wordGaps:[{left:66,right:69}]}:entry);
  expect(scoreLayout(aligned,DEFAULTS,selection)).toBeGreaterThan(scoreLayout(staggered,DEFAULTS,selection));
  expect(scoreLayout(aligned,{...DEFAULTS,avoidRivers:false},selection)).toBe(scoreLayout(staggered,{...DEFAULTS,avoidRivers:false},selection));
  expect(analyzeRivers(aligned.map((entry,i)=>({...entry,paragraph:i<2?0:1})),selection).count).toBe(0);
  expect(analyzeRivers(aligned,{begin:22,end:100}).count).toBe(0);
  expect(analyzeLayout(aligned,{...DEFAULTS,avoidRivers:false},selection).rivers[0].map(gap=>gap.line)).toEqual([0,1,2,3]);
});
it('marks a deep inward cut and charges more for it than a fuller line',()=>{
  const lines=[194,132,190,85].map((width,i)=>line({width,begin:i*11,final:i===3,hyphen:i===0||i===1}));
  const options={...DEFAULTS,zone:.35};
  const findings=analyzeLayout(lines,options,selection).findings;
  expect(findings).toContainEqual(expect.objectContaining({issue:'cut',line:1,from:132}));
  expect(findings.filter(f=>f.issue==='hyphens').map(f=>f.lines)).toEqual([[0,1]]);
  const fuller=lines.map((l,i)=>i===1?{...l,width:166}:l);
  expect(scoreLayout(fuller,options,selection)).toBeLessThan(scoreLayout(lines,options,selection));
  expect(analyzeLayout(lines,{...options,rhythm:'long-short'},selection).findings.some(f=>f.issue==='cut')).toBe(false);
  expect(analyzeLayout([line(),line({begin:11,width:52,final:true})],DEFAULTS,selection).findings)
    .toContainEqual(expect.objectContaining({issue:'ending',line:1}));
});
it('prefers coherent punctuation and rules out a single-word tail independently of paragraph cues',()=>{
  const previous=[line()];
  expect(scoreLine(line({text:'a phrase,'}),previous,DEFAULTS)).toBeLessThan(scoreLine(line({text:'a phrase'}),previous,DEFAULTS));
  expect(scoreLine(line({text:') misplaced'}),previous,DEFAULTS)).toBeGreaterThan(scoreLine(line(),previous,DEFAULTS)+2);
  expect(scoreLine(line({text:'a phrase ('}),previous,DEFAULTS)).toBeGreaterThan(scoreLine(line(),previous,DEFAULTS)+2);
  const tail=line({text:'alone',width:40,final:true});
  expect(scoreLine(tail,previous,DEFAULTS)).toBe(Infinity);
  expect(scoreLine({...tail,text:'two words'},previous,DEFAULTS)).toBe(0);
  expect(scoreLine(tail,[],DEFAULTS)).toBe(0);
  expect(scoreLine(tail,previous,{...DEFAULTS,avoidShortEndings:false})).toBe(Infinity);
  expect(scoreLine(line({text:'a phrase,'}),previous,{...DEFAULTS,preferPunctuation:false})).toBe(scoreLine(line({text:'a phrase'}),previous,{...DEFAULTS,preferPunctuation:false}));
  expect(target({...DEFAULTS,rhythm:'custom',zone:.2,pattern:['short','long','medium']},2,100)).toBe(90);
});
