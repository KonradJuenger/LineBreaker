import {expect,it} from 'vitest';
import {AffinityService} from '../src/desktop/affinity-service';
import {fixtureSource} from './affinity-fixture';
import {makeMeasure} from '../src/desktop/shaping';
import {optimize} from '../src/core/search';
import {verifyCandidate} from '../src/core/verification';
import {DEFAULTS} from '../src/shared/options';
import type {DocumentSnapshot} from '../src/shared/types';
import {join} from 'node:path';

const text='Small lines and larger lines form a rhythm with words and spaces between them.';
const snapshot:DocumentSnapshot={version:1,id:'linked',fingerprint:'test',name:'test',text,
  positions:Array.from({length:text.length+1},(_,i)=>i),
  glyphs:[{begin:0,end:text.length,family:'test',postscript:'test',style:'',size:10,tracking:0,scaleX:1,scaleY:1}],
  paragraphs:[{begin:0,end:text.length,left:0,right:0,first:0,leading:12,before:0,after:0}],
  selection:{begin:0,end:text.length},frame:{width:100,height:170},dpi:72,warnings:[],
  frames:[{nodeId:'first',top:0,height:25,width:100,begin:0},{nodeId:'second',top:110,height:60,width:100,begin:36}]};

it('flows a paragraph into the next linked frame without placing lines in the gap',()=>{
  const candidates=optimize(snapshot,{...DEFAULTS,hyphenate:false,allowFrameReflow:true},(a,b)=>(b-a)*5);
  expect(candidates.length).toBeGreaterThan(0);
  for(const candidate of candidates){
    expect(candidate.lines.some(l=>l.y>=110)).toBe(true);
    expect(candidate.lines.every(l=>snapshot.frames!.some(f=>l.y>=f.top&&l.y+l.height<=f.top+f.height))).toBe(true);
    expect(verifyCandidate(candidate,candidate.lines,snapshot).status).toBe('verified');
    const gap=candidate.lines.map((l,i)=>i===0?{...l,y:50}:l);
    expect(verifyCandidate(candidate,gap,snapshot)).toMatchObject({status:'rejected',reason:'Candidate overflows a linked frame.'});
  }
});

it('preserves a native frame transition even if the estimated leading leaves an extra slot',()=>{
  const measure=(a:number,b:number)=>(b-a)*5;
  const source=optimize(snapshot,{...DEFAULTS,hyphenate:false,allowFrameReflow:true},measure)[0];
  const originalLines=source.lines.map(line=>({...line,frameIndex:line.y>=110?1:0}));
  const boundary=originalLines.find(line=>line.frameIndex===1)!.begin;
  const input={...snapshot,originalLines,frames:snapshot.frames!.map((f,i)=>i?{...f,begin:boundary}:{...f,height:37})};
  const results=optimize(input,{...DEFAULTS,hyphenate:false,allowFrameReflow:false},measure);
  expect(results.length).toBeGreaterThan(0);
  for(const candidate of results)
    expect(candidate.lines.find(line=>line.y>=110)?.begin).toBe(boundary);
});

it('rejects a story that fits the combined bounds but exceeds the linked boxes',()=>{
  expect(optimize({...snapshot,frames:snapshot.frames!.map(f=>({...f,height:12}))},{...DEFAULTS,hyphenate:false,allowFrameReflow:true},(a,b)=>(b-a)*5)).toEqual([]);
});

it('measures each linked box at its own width and preserves its source boundary when flow is disabled',()=>{
  const input={...snapshot,frames:snapshot.frames!.map((f,i)=>({...f,width:i?65:100,height:i?120:25})),frame:{width:100,height:230}};
  const reflow=optimize(input,{...DEFAULTS,hyphenate:false,allowFrameReflow:true},(a,b)=>(b-a)*5);
  expect(reflow.length).toBeGreaterThan(0);
  for(const candidate of reflow){
    expect(candidate.lines.every(l=>l.available===(l.y>=110?65:100))).toBe(true);
  }
  const boundary=reflow[0].lines.find(l=>l.y>=110)!.begin;
  input.frames[1].begin=boundary;
  const fixed=optimize(input,{...DEFAULTS,hyphenate:false,allowFrameReflow:false},(a,b)=>(b-a)*5);
  expect(fixed.length).toBeGreaterThan(0);
  expect(fixed.every(c=>c.lines.find(l=>l.y>=110)!.begin===boundary)).toBe(true);
  const changed={...input,frames:input.frames.map((f,i)=>({...f,begin:i?boundary+1:0}))};
  expect(verifyCandidate(fixed[0],fixed[0].lines,changed)).toMatchObject({status:'rejected',reason:'Text moved to another linked frame.'});
});

it.skipIf(process.env.FLATTERWERK_LIVE!=='1').each([false,true])('captures from the last linked box, verifies, applies and undoes the complete story (reflow: %s)',async(allowFrameReflow)=>{
  const service=new AffinityService(process.cwd());let id='';
  try{
    await service.connect();
    id=(await service.client.execute<{id:string}>(fixtureSource,{linked:true,selectLast:true,secondWidth:700,secondX:500,secondY:200})).id;
    const captured=await service.capture();
    expect(captured.frames).toHaveLength(2);
    expect(captured.frames!.map(f=>f.width)).toEqual([240,168]);
    expect(captured.target!.nodeId).toBe(captured.frames![0].nodeId);
    expect(captured.originalLines!.some(l=>l.y>=captured.frames![1].top)).toBe(true);
    const measure=await makeMeasure(captured,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
    let candidates;try{candidates=optimize(captured,{...DEFAULTS,hyphenate:false,allowFrameReflow},measure.measure);}finally{measure.dispose();}
    let verified;
    for(const c of candidates.slice(0,5)){const r=await service.verify(captured,c);if(r.status==='verified'){verified=r;break;}}
    expect(verified).toBeDefined();
    await service.apply(captured,verified!);
    await service.client.execute(fixtureSource,{undo:id});
    expect((await service.capture(captured.target)).fingerprint).toBe(captured.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);
