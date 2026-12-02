import {expect,it} from 'vitest';
import {analyzeLayout} from '../src/core/layout-analysis';
import {DEFAULTS} from '../src/shared/options';
import {reportCandidate} from '../src/core/candidate-report';
import {METRIC_PROFILE} from '../src/core/metric-profile';
import type {DocumentSnapshot,LineMeasurement,ParagraphStyle} from '../src/shared/types';

const selection={begin:0,end:500};
const row=(i:number,fields:Partial<LineMeasurement>={}):LineMeasurement=>({
  begin:i*20,end:i*20+19,next:(i+1)*20,text:'ordinary line here',width:90,available:100,
  x:0,y:i*14,height:14,hyphen:false,paragraph:0,final:false,tracking:0,widthScale:1,...fields,
});
const style:ParagraphStyle={begin:0,end:100,left:0,right:0,first:0,leading:14,before:0,after:0};

it('measures visible edges independently of fit and reports a flat run once',()=>{
  const rows=[row(0,{x:10,width:80,available:90}),row(1),row(2)];
  const report=analyzeLayout(rows,DEFAULTS,selection);
  expect(report.lines[0].fit.fill).toBeCloseTo(80/90);
  expect(report.lines[1].edge.previous).toBe(0);
  expect(report.lines[1].edge.cut).toBe(0);
  expect(report.findings.filter(f=>f.issue==='even').map(f=>f.lines)).toEqual([[0,1,2]]);
  expect(analyzeLayout(rows.slice(0,2),DEFAULTS,selection).findings.some(f=>f.issue==='even')).toBe(false);
});

it('distinguishes the bulging contour on p. 156 from an alternating outline',()=>{
  const bulge=[83,85,94,99,97,93,70].map((width,i)=>row(i,{width,final:i===6}));
  const balanced=[96,92,98,94,98,95,55].map((width,i)=>row(i,{width,final:i===6}));
  expect(analyzeLayout(bulge,DEFAULTS,selection).findings).toContainEqual(expect.objectContaining({issue:'bulge',line:3}));
  expect(analyzeLayout(balanced,DEFAULTS,selection).findings.some(f=>f.issue==='bulge')).toBe(false);
});

it('finds an exposed tiny word but leaves the same word alone on a supported line',()=>{
  const rows=[row(0,{width:85}),row(1,{width:98,text:'the end of a'}),row(2,{width:89})];
  const tip=(lines:LineMeasurement[])=>analyzeLayout(lines,DEFAULTS,selection).findings.find(f=>f.issue==='tip');
  expect(tip(rows)).toMatchObject({line:1,values:{letters:1,projectionPt:expect.closeTo(9)}});
  expect(tip([rows[0],{...rows[1],width:90},rows[2]])).toBeUndefined();
});

it('records a repeated division, split lengths, and rule severity',()=>{
  const text='Aperçu und Apfel';
  const first=row(0,{begin:0,end:1,next:1,text:'A-',hyphen:true,breakKind:'pattern'});
  const second=row(1,{begin:1,end:12,next:12,text:'perçu und A-',hyphen:true,breakKind:'pattern'});
  const report=analyzeLayout([first,second],DEFAULTS,selection,{text});
  expect(report.lines[0].division).toMatchObject({word:'Aperçu',before:1,after:5,streak:1});
  expect(report.lines[1].division).toMatchObject({word:'Apfel',streak:2,repeated:true});
  expect(report.findings).toContainEqual(expect.objectContaining({issue:'fragment',line:0,severity:'severe'}));
  expect(report.findings).toContainEqual(expect.objectContaining({issue:'repeated',lines:[0,1]}));
});

it('marks and charges a single well-formed hyphenated break once',()=>{
  const source={text:'Flattersatz',selection,paragraphs:[style],frame:{width:100,height:300}} as DocumentSnapshot;
  const plain=row(0,{begin:0,end:7,next:7,text:'Flatter'});
  const divided={...plain,text:'Flatter-',hyphen:true,breakKind:'pattern' as const};
  const score=(line:LineMeasurement)=>reportCandidate(source,{id:'comparison',lines:[line],
    options:DEFAULTS,score:0,changes:0,status:'estimated'});
  const result=score(divided);
  expect(result.report?.findings).toEqual([expect.objectContaining({issue:'hyphen',line:0,
    values:{kind:'pattern',word:'Flattersatz'},cost:METRIC_PROFILE.weights.hyphen})]);
  expect(result.score-score(plain).score).toBeCloseTo(METRIC_PROFILE.weights.hyphen);
});

it('labels spacing provenance and distinguishes a missing measurement from zero rivers',()=>{
  const glyphs=[{begin:0,end:500,size:12,family:'Test',postscript:'Test',style:'',tracking:0,scaleX:1,scaleY:1}];
  const aligned=[0,1,2].map(i=>row(i,{wordGaps:[{left:31,right:34}],gapSource:'fitted estimate'}));
  const report=analyzeLayout(aligned,DEFAULTS,selection,{glyphs});
  expect(report.lines[1].spacing).toMatchObject({status:'measured',source:'fitted estimate',value:{longestRiver:3}});
  expect(report.findings).toContainEqual(expect.objectContaining({issue:'river',lines:[0,1,2]}));
  const staggered=[aligned[0],{...aligned[1],wordGaps:[{left:43,right:46}]},row(2)];
  const corrected=analyzeLayout(staggered,DEFAULTS,selection,{glyphs});
  expect(corrected.lines[1].spacing).toMatchObject({status:'measured',value:{longestRiver:0}});
  expect(corrected.lines[2].spacing).toEqual({status:'unavailable'});
});

it('uses paragraph cues rather than penalizing a short last word',()=>{
  const paragraphs=[style,{...style,begin:100,end:160}];
  const source={paragraphs,frame:{width:100,height:300}};
  const ambiguous=[row(0),row(1,{final:true}),row(2,{paragraph:1})];
  expect(analyzeLayout(ambiguous,DEFAULTS,selection,source).findings.some(f=>f.issue==='paragraph')).toBe(true);
  const short=[ambiguous[0],{...ambiguous[1],width:24,text:'Gewitter.'},ambiguous[2]];
  const shortReport=analyzeLayout(short,DEFAULTS,selection,source);
  expect(shortReport.findings.some(f=>f.issue==='ending'||f.issue==='paragraph')).toBe(false);
  expect(shortReport.findings).toContainEqual(expect.objectContaining({issue:'singleWord',line:1,severity:'warning',cost:0}));
  expect(analyzeLayout([short[1]],DEFAULTS,selection,source).findings.some(f=>f.issue==='singleWord')).toBe(false);
  const indented={...source,paragraphs:[style,{...paragraphs[1],first:10}]};
  expect(analyzeLayout(ambiguous,DEFAULTS,selection,indented).findings.some(f=>f.issue==='paragraph')).toBe(false);
});
