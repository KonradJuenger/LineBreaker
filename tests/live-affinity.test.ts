import { expect, it } from 'vitest';
import { AffinityService } from '../src/desktop/affinity-service';
import { makeMeasure } from '../src/desktop/shaping';
import { optimize,prepareSearch } from '../src/core/search';
import { withParagraphLocks } from '../src/core/paragraph-locks';
import { analyzeLayout } from '../src/core/layout-analysis';
import { DEFAULTS } from '../src/shared/options';
import type { Candidate } from '../src/shared/types';
import { join } from 'node:path';

import { fixtureSource } from './affinity-fixture';
import { readPdfLines } from '../src/desktop/pdf';

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('applies a narrower measure through paragraph indents without resizing the frame',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{})).id;
    const snapshot=await service.capture();
    const engine=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    const inset=5;
    let candidates:Candidate[];
    try{
      candidates=prepareSearch(snapshot,{...DEFAULTS,hyphenate:false,rhythm:'alternating'},engine.measure,
        new Map(),undefined,undefined,inset)();
    }finally{engine.dispose();}
    let verified:Candidate|undefined;
    for(const candidate of candidates.slice(0,6)){
      const result=await service.verify(snapshot,candidate);
      if(result.status==='verified'){verified=result;break;}
    }
    expect(verified?.measureInset).toBe(inset);
    await service.apply(snapshot,verified!);
    const updated=await service.capture(snapshot.target);
    expect(updated.frame.width).toBe(snapshot.frame.width);
    expect(updated.paragraphs[0].right).toBeCloseTo(snapshot.paragraphs[0].right+inset,2);
    await service.client.execute(fixtureSource,{undo:id});
    expect((await service.capture(snapshot.target)).fingerprint).toBe(snapshot.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('verifies and applies paragraphs with trailing spaces without removing them',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{text:'Typography gives language a visible rhythm. Short and long lines bring structure to a paragraph.  \nThe best setting depends on the words, the typeface, and the space available.  '})).id;
    const snapshot=await service.capture();
    const engine=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    const candidates=optimize(snapshot,{...DEFAULTS,hyphenate:false,rhythm:'alternating'},engine.measure);engine.dispose();
    let verified;
    for(const c of candidates.slice(0,5)){const result=await service.verify(snapshot,c);if(result.status==='verified'){verified=result;break;}}
    expect(verified).toBeDefined();
    expect(verified!.lines.filter(l=>l.final)).toHaveLength(2);
    await service.apply(snapshot,verified!);
    const current=await service.capture(snapshot.target);expect(current.text).toBe(snapshot.text);
    await service.client.execute(fixtureSource,{undo:id});
    expect((await service.capture(snapshot.target)).fingerprint).toBe(snapshot.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);


it.skipIf(process.env.FLATTERWERK_LIVE!=='1').each([false,true])('captures, verifies, applies and undoes through local MCP (explicit breaks: %s)',async(explicitBreaks)=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{})).id;
    const snapshot=await service.capture();
    expect(snapshot.text).toContain('Typography');expect(snapshot.frame.width).toBe(240);
    expect(snapshot.originalLines!.length).toBeGreaterThan(1);
    const measure=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    const candidates=optimize(snapshot,{...DEFAULTS,hyphenate:false,explicitBreaks},measure.measure);measure.dispose();
    expect(candidates.length).toBeGreaterThan(0);
    let verified;
    for(const candidate of candidates.slice(0,5)){const result=await service.verify(snapshot,candidate);if(result.status==='verified'){verified=result;break;}console.log('Native rejected:',result.reason);}
    expect(verified,'At least one candidate must pass native composition verification').toBeDefined();
    await service.apply(snapshot,verified!);
    await expect(service.verify(snapshot,verified!)).rejects.toThrow('changed');
    const current=await service.capture(snapshot.target);
    expect(current.fingerprint).not.toBe(snapshot.fingerprint);
    if(explicitBreaks){
      expect(current.reflowBreaks!.length).toBeGreaterThan(0);expect(current.text.includes('\u2028')).toBe(false);
      const engine=await makeMeasure(current,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
      const next=optimize(current,{...DEFAULTS,hyphenate:false,explicitBreaks:true,zone:.3,rhythm:'long-short'},engine.measure);engine.dispose();
      let second;
      for(const candidate of next.slice(0,5)){const result=await service.verify(current,candidate);if(result.status==='verified'){second=result;break;}}
      expect(second,'The applied paragraph must support a new search').toBeDefined();
      await service.apply(current,second!);
      const refreshed=await service.capture(current.target);
      expect(refreshed.text.replaceAll('\u00ad','')).toBe(snapshot.text.replaceAll('\u00ad',''));
      await service.client.execute(fixtureSource,{undo:id});
    }
    await service.client.execute(fixtureSource,{undo:id});
    expect((await service.verify(snapshot,verified!)).status).toBe('verified');
    if(!explicitBreaks){
      const differentWidths={...verified!,lines:verified!.lines.map(l=>({...l,width:l.width-3}))};
      await service.apply(snapshot,differentWidths);
      await service.client.execute(fixtureSource,{undo:id});
      expect((await service.verify(snapshot,verified!)).status).toBe('verified');
    }
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('rejects native ink outside the frame even when every line break matches',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();
    id=(await service.client.execute<{id:string}>(fixtureSource,{width:360,text:'Typography gives language a visible rhythm.'})).id;
    const snapshot=await service.capture();
    const original=snapshot.originalLines!;
    const lines=original.map((line,i)=>i===0?{...line,widthScale:1.55}:line);
    const candidate={id:'overlong',status:'estimated' as const,score:0,changes:1,options:DEFAULTS,lines};
    const checked=await service.verify(snapshot,candidate);
    expect(checked).toMatchObject({status:'rejected',reason:'Text extends past the right edge of its frame.'});
    const actual=await readPdfLines(checked.pdf!,snapshot);
    expect(actual.map(line=>line.end)).toEqual(original.map(line=>line.end));
    expect(actual[0].width).toBeGreaterThan(snapshot.frame.width+10);
    await expect(service.apply(snapshot,{...candidate,status:'verified'})).rejects.toThrow('Application was rolled back: Text extends past the right edge of its frame.');
    expect((await service.capture(snapshot.target)).fingerprint).toBe(snapshot.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('verifies mixed paragraph locks with existing discretionary hyphens',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  const first='Typography gives language sur\u00adveillance-style imagery.';
  const second='Our cameras record ambi\u00adguity and visible rhythms.';
  const text=[first,second,first].join('\n');
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{width:750,text})).id;
    const snapshot=await service.capture(undefined,{first:0,last:1});
    const original=snapshot.originalLines!;
    expect(original[0]).toMatchObject({end:first.indexOf('\u00ad'),hyphen:true});
    const wordEnd=first.indexOf(' sur');
    const chosenHyphen=text.indexOf('\u00ad',snapshot.paragraphs[1].begin);
    const locks=new Map([
      [0,[{...original[0],end:wordEnd,next:wordEnd+1,hyphen:false,tracking:-10,widthScale:.95},
        {...original[1],begin:wordEnd+1,tracking:6}]],
      [1,[{...original[2],end:chosenHyphen,next:chosenHyphen+1,hyphen:true,tracking:4},
        {...original[3],begin:chosenHyphen+1,tracking:-4}]],
    ]);
    const base:Candidate={id:'mixed-locks',lines:original,score:0,changes:0,status:'estimated',options:DEFAULTS};
    const candidate=withParagraphLocks(snapshot,base,locks)!;
    const checked=await service.verify(snapshot,candidate);
    expect(checked).toMatchObject({status:'verified'});
    expect(checked.lines.slice(0,4).map(line=>line.tracking)).toEqual([-10,6,4,-4]);
    const typography={tracking:[-10,-10],widthScale:[.95,.95]};
    expect(checked.report?.lines[0].typography).toEqual(typography);
    await service.apply(snapshot,checked);
    const current=await service.capture(snapshot.target);
    expect(current.text).toBe([first.replace('\u00ad',''),second,first].join('\n'));
    const report=analyzeLayout(current.originalLines!,DEFAULTS,current.selection,current);
    expect(report.lines[0].typography).toEqual(typography);
    await service.client.execute(fixtureSource,{undo:id});
    expect((await service.capture(snapshot.target)).fingerprint).toBe(snapshot.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('verifies a discretionary German hyphen through the SDK',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{width:600,text:'Donaudampfschifffahrtsgesellschaft is a long German word. Typography controls how the lines fit together.'})).id;
    const snapshot=await service.capture();
    const measure=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    const candidates=optimize(snapshot,{...DEFAULTS,hyphenate:true},measure.measure,new Map([[17,true]]));measure.dispose();
    expect(candidates.length).toBeGreaterThan(0);expect(candidates[0].lines.some(l=>l.hyphen)).toBe(true);
    let checked;for(const c of candidates.slice(0,5)){const r=await service.verify(snapshot,c);if(r.status==='verified'){checked=r;break;}const actual=await readPdfLines(r.pdf!,snapshot);console.log('Hyphen rejected:',r.reason,'predicted',c.lines[0].width,'native',actual[0].width);}
    expect(checked).toBeDefined();
    await service.apply(snapshot,checked!);
    await service.client.execute(fixtureSource,{undo:id});
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);
