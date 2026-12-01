import { expect,it } from 'vitest';
import { AffinityService } from '../src/desktop/affinity-service';
import { fixtureSource } from './affinity-fixture';
import { makeMeasure } from '../src/desktop/shaping';
import { optimize } from '../src/core/search';
import { DEFAULTS } from '../src/shared/options';
import { join } from 'node:path';
it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('captures and verifies a normally resized frame using spread geometry',async()=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();
    const fixture=await service.client.execute<{id:string;base:{scaleX:number;scaleY:number};scaledText:boolean}>(fixtureSource,{resize:true});id=fixture.id;
    expect(fixture.scaledText).toBe(false);expect(fixture.base.scaleX).toBeCloseTo(2);expect(fixture.base.scaleY).toBeCloseTo(1300/600);
    const snapshot=await service.capture();expect(snapshot.frame.width).toBeCloseTo(240);expect(snapshot.frame.height).toBeCloseTo(312);
    expect(snapshot.glyphs[0].size).toBe(12);
    const measure=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    const candidates=optimize(snapshot,{...DEFAULTS,hyphenate:false},measure.measure);measure.dispose();
    let verified;for(const c of candidates.slice(0,5)){const r=await service.verify(snapshot,c);if(r.status==='verified'){verified=r;break;}}
    expect(verified).toBeDefined();
    await service.apply(snapshot,verified!);await service.client.execute(fixtureSource,{undo:id});
    expect((await service.verify(snapshot,verified!)).status).toBe('verified');
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);
