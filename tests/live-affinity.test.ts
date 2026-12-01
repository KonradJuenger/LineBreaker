import { expect, it } from 'vitest';
import { AffinityService } from '../src/desktop/affinity-service';
import { makeMeasure } from '../src/desktop/shaping';
import { optimize } from '../src/core/search';
import { DEFAULTS } from '../src/shared/options';
import { join } from 'node:path';

import { fixtureSource } from './affinity-fixture';
import { readPdfLines } from '../src/desktop/pdf';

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
      const tampered={...verified!,lines:verified!.lines.map((l,i)=>i===0?{...l,width:l.width-1}:l)};
      await expect(service.apply(snapshot,tampered)).rejects.toThrow('rolled back');
      expect((await service.verify(snapshot,verified!)).status).toBe('verified');
    }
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
