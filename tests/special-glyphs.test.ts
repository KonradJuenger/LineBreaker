import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {expect,it} from 'vitest';

const source=readFileSync('affinity/operations.js','utf8');
function capture(glyph:unknown){
  let writes=0;
  const identity={rotation:0,shear:0,scaleX:1,scaleY:1};
  const transform={decompose:()=>identity};
  const frame={isFrameTextNode:true,textFrameInterface:{isMultiFrameTextFlow:false,hasScaledText:false},baseToSpreadTransform:transform,localToSpreadTransform:transform,story:{length:1,getGlyph:()=>glyph}};
  const doc={dpi:300,selection:{nodes:{toArray:()=>[frame]}},executeCommand:()=>writes++};
  return {run:()=>runInNewContext(source+"\nflatterwerkOperation({kind:'capture'});",{require:(name:string)=>name==='/document.js'?{Document:{current:doc}}:name==='affinity:story'?{HardBreakType:{Line:{value:1}}}:{}}),writes:()=>writes};
}
it('explains how to expand dynamic filler text without modifying the document',()=>{
  const probe=capture({isFillerTextGlyph:true});
  expect(probe.run).toThrow('Expand filler text in Affinity');expect(probe.run).toThrow('Expand Field');expect(probe.writes()).toBe(0);
});
it('continues to reject other unsupported fields instead of treating them as editable text',()=>{
  const probe=capture({isPageNumberGlyph:true});expect(probe.run).toThrow('Unsupported text field');expect(probe.writes()).toBe(0);
});
