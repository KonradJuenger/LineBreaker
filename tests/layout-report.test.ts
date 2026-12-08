import {expect,it} from 'vitest';
import {analyzeLayout} from '../src/core/layout-analysis';
import {DEFAULTS} from '../src/shared/options';
import {reportCandidate} from '../src/core/candidate-report';
import {METRIC_PROFILE,refinementDiscounts,refinementProfile,refinementSearchOptions} from '../src/core/metric-profile';
import {scoreLayout} from '../src/core/search';
import type {DocumentSnapshot,LineMeasurement,ParagraphStyle} from '../src/shared/types';

const selection={begin:0,end:500};
const row=(i:number,fields:Partial<LineMeasurement>={}):LineMeasurement=>({
  begin:i*20,end:i*20+19,next:(i+1)*20,text:'ordinary line here',width:90,available:100,
  x:0,y:i*14,height:14,hyphen:false,paragraph:0,final:false,tracking:0,widthScale:1,...fields,
});
const style:ParagraphStyle={begin:0,end:100,left:0,right:0,first:0,leading:14,before:0,after:0};

it('separates a coherent placement shift from a centered shape error and scores alternate geometry at the same reference',()=>{
  const snapshot={selection} as DocumentSnapshot;
  const options={...DEFAULTS,rhythm:'long-short' as const};
  const score=(widths:number[],zone=.15,measureInset=0)=>reportCandidate(snapshot,{
    id:'geometry',options:{...options,zone},referenceZone:.15,measureInset,status:'estimated',score:0,changes:0,
    lines:widths.map((width,i)=>row(i,{width,available:100-measureInset,measureInset})),
  }).comparison!;
  const shifted=score([98,83,98,83]);
  const centered=score([99,86,99,86]);
  expect(shifted.rag).toEqual({placement:4,shape:0,defects:0,rivers:0});
  expect(centered.rag).toEqual({placement:0,shape:2,defects:0,rivers:0});
  expect(score([98,83,98,83],.2,2)).toEqual(shifted);
});

it('reports the measured Flatterzone depth and the applied measure reduction for each line',()=>{
  const analysis=analyzeLayout([row(0,{available:95,width:80,measureInset:5})],{...DEFAULTS,zone:.2},selection);
  expect(analysis.lines[0].fit).toMatchObject({available:95,measureInset:5,zonePercent:20,zoneDepth:19});
});

it('discounts the permitted moves at each stage and keeps the second-stage costs for the tracking pass',()=>{
  const options={...DEFAULTS,tracking:{enabled:true,min:-6,max:6},widthScale:{enabled:true,min:.99,max:1.01}};
  const discounts=refinementDiscounts(options);
  const first=refinementProfile(1,discounts),second=refinementProfile(2,discounts),third=refinementProfile(3,discounts);
  expect(first.weights.hyphen).toBeCloseTo(METRIC_PROFILE.weights.hyphen/2);
  expect(second.weights.hyphen).toBe(0);
  expect(second.weights.approvedHyphen).toBe(0);
  for(const key of ['tracking','glyphWidth'] as const){
    expect(first.weights[key]).toBeCloseTo(METRIC_PROFILE.weights[key]/2);
    expect(second.weights[key]).toBeCloseTo(METRIC_PROFILE.weights[key]/6);
  }
  expect(third).toEqual(second);
  expect(third.weights.hyphenRun).toBe(METRIC_PROFILE.weights.hyphenRun);
  expect(refinementSearchOptions(options,1).maxHyphens).toBeNull();
  expect(refinementSearchOptions(options,2).maxHyphens).toBe(1);
  expect(refinementSearchOptions({...options,maxHyphens:0},2).maxHyphens).toBe(0);
  expect(refinementProfile(2,refinementDiscounts({...DEFAULTS,hyphenate:false})).weights.lineCount)
    .toBeCloseTo(METRIC_PROFILE.weights.lineCount/6);
});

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
  const withoutBulges={...METRIC_PROFILE,weights:{...METRIC_PROFILE.weights,bulge:0}};
  expect(scoreLayout(bulge,DEFAULTS,selection)-scoreLayout(bulge,DEFAULTS,selection,undefined,withoutBulges))
    .toBeCloseTo(METRIC_PROFILE.weights.bulge);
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

it('gives editorial word breaks and longer fragments lower costs',()=>{
  const text='Typografie';
  const source={text};
  const split=(end:number)=>[row(0,{begin:0,end,next:end,text:text.slice(0,end)+'-',hyphen:true,breakKind:'pattern'})];
  const score=(end:number,options=DEFAULTS)=>scoreLayout(split(end),options,selection,source);
  expect(score(3)).toBeGreaterThan(score(4));
  expect(score(2)).toBeGreaterThan(score(3));
  expect(score(1)).toBeGreaterThan(score(2));
  const options={...DEFAULTS,exceptions:{Typografie:'Typo|grafie'}};
  expect(score(4,options)).toBeLessThan(score(4));
  expect(analyzeLayout(split(4),options,selection,source).findings).toContainEqual(expect.objectContaining({
    issue:'hyphen',values:{kind:'approved',word:text},cost:METRIC_PROFILE.weights.approvedHyphen,
  }));
});

it('charges a repeated suffix and a river once in the ranked layout',()=>{
  const lines=[row(0,{text:'one version ver-',hyphen:true}),row(1,{text:'one also überver-',hyphen:true}),row(2),row(3)]
    .map(line=>({...line,wordGaps:[{left:31,right:34}]}));
  const source={selection} as DocumentSnapshot;
  const candidate=reportCandidate(source,{id:'comparison',lines,options:DEFAULTS,score:0,changes:0,status:'estimated'});
  const report=candidate.report!;
  expect(report.findings).toContainEqual(expect.objectContaining({issue:'repeated',values:{ending:'ver'},cost:METRIC_PROFILE.weights.repeated}));
  expect(report.findings).toContainEqual(expect.objectContaining({issue:'hyphens',cost:METRIC_PROFILE.weights.hyphenRun}));
  const noRiver=scoreLayout(lines,{...DEFAULTS,avoidRivers:false},selection);
  const river=report.findings.find(finding=>finding.issue==='river')!;
  expect(candidate.score-noRiver).toBeCloseTo(river.cost);
});

it('finds and scores nearby hyphens once, with extra cost for the short intervening line',()=>{
  const profile=refinementProfile(2,['hyphenation']);
  const ends=[row(0,{text:'one version ver-',hyphen:true}),row(2,{text:'a nearby exam-',breakKind:'literal hyphen'})];
  const sample=(width:number)=>[ends[0],row(1,{width}),ends[1]];
  const find=(lines:LineMeasurement[])=>analyzeLayout(lines,DEFAULTS,selection,{},profile).findings.filter(f=>f.issue==='nearbyHyphens');
  expect(find([ends[0],row(1),row(2)])).toHaveLength(0);
  expect(find([ends[0],row(1),{...ends[1],paragraph:1}])).toHaveLength(0);
  expect(find(sample(90))).toEqual([expect.objectContaining({lines:[0,1,2],cost:.18})]);
  const lines=sample(80);
  const [finding]=find(lines);
  expect(finding.cost).toBeCloseTo(.48);
  expect(finding.values.middleSetbackPt).toBeCloseTo(10);
  const withoutPair={...profile,weights:{...profile.weights,nearbyHyphen:0,hyphenSetback:0}};
  expect(scoreLayout(lines,DEFAULTS,selection,undefined,profile)-scoreLayout(lines,DEFAULTS,selection,undefined,withoutPair))
    .toBeCloseTo(finding.cost);
});

it.each([['am 2.','Oktober 2001'],['zum Preis von 200','000 Euro'],['in einem z.','B. markierten Fall'],['Georg von','Müggenburg kam']])
('keeps together %s / %s when word-group scoring is enabled',(left,right)=>{
  const lines=[row(0,{text:left}),row(1,{text:right,final:true})];
  const report=analyzeLayout(lines,DEFAULTS,selection);
  const group=report.findings.find(finding=>finding.issue==='group');
  expect(group?.lines).toEqual([0,1]);
  const disabled={...DEFAULTS,preferPunctuation:false};
  expect(scoreLayout(lines,DEFAULTS,selection)-scoreLayout(lines,disabled,selection)).toBeCloseTo(group!.cost);
  expect(analyzeLayout([{...lines[0],breakKind:'forced'},lines[1]],DEFAULTS,selection).findings.some(f=>f.issue==='group')).toBe(false);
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
  expect(result.scoreBreakdown?.breaks).toBeCloseTo(METRIC_PROFILE.weights.hyphen);
  expect(Object.values(result.scoreBreakdown!).reduce((sum,cost)=>sum+cost,0)).toBeCloseTo(result.score);
  expect(result.comparison?.reading).toBe(1);
});

it('scores the actual typography changes independently of language findings and refinement discounts',()=>{
  const lines=[row(0,{text:'am 2.'}),row(1,{text:'Oktober 2001',final:true})];
  const score=(lines:LineMeasurement[],discounted=false)=>reportCandidate({selection} as DocumentSnapshot,
    {id:'comparison',lines,options:DEFAULTS,score:0,changes:0,status:'estimated'},
    discounted?refinementProfile(2,['tracking','glyph width']):METRIC_PROFILE);
  const bare=score(lines);
  expect(bare.report?.findings.some(f=>f.issue==='group')).toBe(true);
  expect(bare.comparison?.reading).toBe(0);
  const tracked=[{...lines[0],tracking:6},lines[1]];
  const scaled=[{...tracked[0],widthScale:1.01},lines[1]];
  expect(score(tracked).comparison?.reading).toBeCloseTo(.052);
  expect(score(scaled).comparison?.reading).toBeCloseTo(.128);
  expect(score(scaled,true).comparison).toEqual(score(scaled).comparison);
  expect(score([{...tracked[0],begin:selection.end},lines[1]]).comparison?.reading).toBe(0);
});

it('prefers a coherent shift to a closer but erratic fit and still rewards exact targets',()=>{
  const score=(widths:number[],rhythm=DEFAULTS.rhythm)=>reportCandidate({selection} as DocumentSnapshot,{
    id:'comparison',lines:widths.map((width,i)=>row(i,{width,final:i===widths.length-1})),
    options:{...DEFAULTS,rhythm,zone:.15},score:0,changes:0,status:'estimated',
  });
  const perfect=score([100,85,100,85,35],'long-short');
  const shifted=score([98,83,98,83,35],'long-short');
  const erratic=score([100,87,98,83,35],'long-short');
  expect(perfect.comparison?.visual).toBeCloseTo(0);
  expect(shifted.comparison?.visual).toBeCloseTo(4);
  expect(erratic.comparison?.visual).toBeGreaterThan(shifted.comparison!.visual);
  expect(score([100,85,100,35],'alternating').comparison?.visual).toBeCloseTo(0);
  expect(score([100,85,100,35],'short-long').comparison?.visual).toBeGreaterThan(0);
});

it('charges consistent tracking equally across wraps and gives additional weight to changes between lines',()=>{
  const score=(texts:string[],tracking:number[])=>reportCandidate({selection} as DocumentSnapshot,{
    id:'tracking',lines:texts.map((text,index)=>row(index,{text,tracking:tracking[index]})),
    options:DEFAULTS,score:0,changes:0,status:'estimated'
  }).comparison!.reading;
  expect(score(['abcdef'],[6])).toBeCloseTo(score(['abc','def'],[6,6]));
  expect(score(['abc','def'],[6,-6])).toBeGreaterThan(score(['abc','def'],[6,6]));
});

it('penalizes an aligned river in an otherwise exact pattern',()=>{
  const score=(offsets:number[])=>reportCandidate({selection} as DocumentSnapshot,{
    id:'river',lines:offsets.map((left,index)=>row(index,{width:index===1?85:100,
      wordGaps:[{left,right:left+4}],gapSource:'shaped estimate'})),
    options:{...DEFAULTS,rhythm:'long-short'},score:0,changes:0,status:'estimated'
  }).comparison!.visual;
  expect(score([20,40,60])).toBeCloseTo(0);
  expect(score([20,20,20])).toBeGreaterThan(0);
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

it('reports a single-word ending independently of the paragraph cue',()=>{
  const paragraphs=[style,{...style,begin:100,end:160}];
  const source={paragraphs,frame:{width:100,height:300}};
  const ambiguous=[row(0),row(1,{final:true}),row(2,{paragraph:1})];
  expect(analyzeLayout(ambiguous,DEFAULTS,selection,source).findings.some(f=>f.issue==='paragraph')).toBe(true);
  const short=[ambiguous[0],{...ambiguous[1],width:24,text:'Gewitter.'},ambiguous[2]];
  const shortReport=analyzeLayout(short,DEFAULTS,selection,source);
  expect(shortReport.findings.some(f=>f.issue==='ending'||f.issue==='paragraph')).toBe(false);
  expect(shortReport.findings).toContainEqual(expect.objectContaining({issue:'singleWord',line:1,severity:'severe'}));
  expect(analyzeLayout([short[1]],DEFAULTS,selection,source).findings.some(f=>f.issue==='singleWord')).toBe(false);
  const indented={...source,paragraphs:[style,{...paragraphs[1],first:10}]};
  expect(analyzeLayout(ambiguous,DEFAULTS,selection,indented).findings.some(f=>f.issue==='paragraph')).toBe(false);
});

it('scores the last line against the next paragraph style even outside rhythm',()=>{
  const lines=[row(0),row(1,{final:true,width:86}),row(2,{paragraph:1})];
  const next={...style,begin:100,end:160};
  const plain={paragraphs:[style,next],glyphs:[{begin:0,end:160,size:10} as DocumentSnapshot['glyphs'][number]]};
  const on=DEFAULTS,off={...on,avoidShortEndings:false};
  const penalty=(rows:LineMeasurement[],source:typeof plain)=>scoreLayout(rows,on,selection,source)-scoreLayout(rows,off,selection,source);
  const score=penalty(lines,plain);
  expect(score).toBeGreaterThan(0);
  expect(analyzeLayout(lines,on,selection,plain).findings.find(f=>f.issue==='paragraph')?.cost).toBeCloseTo(score);
  expect(penalty(lines,{...plain,paragraphs:[style,{...next,before:6}]})).toBe(0);
  expect(penalty(lines,{...plain,paragraphs:[style,{...next,first:12}]})).toBe(0);
  const short=[lines[0],{...lines[1],width:11},lines[2]];
  expect(penalty(short,{...plain,paragraphs:[style,{...next,first:12}]})).toBeGreaterThan(0);
});
