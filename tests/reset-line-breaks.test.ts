import {expect,it} from 'vitest';
import {AffinityService} from '../src/desktop/affinity-service';
import {fixtureSource} from './affinity-fixture';

it.skipIf(process.env.FLATTERWERK_LIVE!=='1')('resets breaks without session metadata, preserves paragraphs and typography, and undoes in one step',async()=>{
  let service=new AffinityService(process.cwd());let id='';
  const text='Typo\u00adgraphy\u2028gives language a visible rhythm.\nSecond paragraph has a well-made\u2028example.';
  try{
    await service.connect();id=(await service.client.execute<{id:string}>(fixtureSource,{text})).id;
    const original=await service.capture();
    await service.client.execute(`function flatterwerkOperation(input){
      const {Document}=require('/document.js');const {Selection,TextSelection}=require('/selections.js');const {StoryDelta}=require('/storydelta.js');
      const doc=Document.all.find(d=>d.sessionUuid===input.id);
      function find(n){if(n.isFrameTextNode)return n;for(const c of n.children){const f=find(c);if(f)return f;}}
      const frame=find(doc.rootNode);
      const selection=Selection.create(doc,frame);selection.addSubSelectionForNode(frame,TextSelection.create([{begin:0,end:4}]));
      doc.formatText(StoryDelta.createIsNoBreak(true),selection);return true;
    }`,{id});
    service.close();service=new AffinityService(process.cwd());
    const captured=await service.capture(original.target);
    expect(captured.reflowBreaks).toBeUndefined();
    const result=await service.resetLineBreaks(captured);
    expect(result.breaks).toBe(2);expect(result.hyphens).toBe(1);
    const reset=await service.capture(result.target,result.paragraphRange);
    expect(reset.text).toBe('Typography gives language a visible rhythm.\nSecond paragraph has a well-made example.');
    expect(reset.paragraphs).toHaveLength(2);
    expect(reset.glyphs.every(g=>g.family==='Georgia'&&g.size===12&&g.tracking===0&&g.scaleX===1)).toBe(true);
    const noBreak=await service.client.execute<boolean>(`function flatterwerkOperation(input){const {Document}=require('/document.js');const d=Document.all.find(d=>d.sessionUuid===input.id);function find(n){if(n.isFrameTextNode)return n;for(const c of n.children){const f=find(c);if(f)return f;}}return find(d.rootNode).story.getGlyphAttRunsFrom(0).some(r=>r.glyphAtts.isNoBreak);}`,{id});
    expect(noBreak).toBe(false);
    await expect(service.resetLineBreaks(captured)).rejects.toThrow('changed');
    await service.client.execute(fixtureSource,{undo:id});
    const undone=await service.capture(captured.target);
    expect(undone.fingerprint).toBe(captured.fingerprint);
  }finally{if(id)await service.client.execute(fixtureSource,{close:id});service.close();}
},90000);
