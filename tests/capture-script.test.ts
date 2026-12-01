import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
it('runs the Script Editor entry point directly and reads formatting without mutation', () => {
  const output: string[] = [];
  const frame = { isFrameTextNode:true, textFrameInterface:{isMultiFrameTextFlow:false}, baseBox:{width:200,height:100},story:{text:'Test',getGlyphAttRunsFrom:()=>[{begin:0,end:4,glyphAtts:{font:{familyName:'Example',postscriptName:'Example-Regular'},height:50,characterSpacing:.005,scaleX:1}}]} };
  const nodes = { filter:()=>({first:frame}) };
  const doc = { dpi:300,selection:{nodes} };
  runInNewContext(readFileSync('affinity/capture.js','utf8'), { require:(name:string)=>{expect(name).toBe('/document.js');return { Document:{current:doc} };},console:{log:(text:string)=>output.push(text)},alert:()=>{} });
  const report=JSON.parse(output[0]); expect(report.fonts[0].sizePt).toBe(12);expect(report.fonts[0].trackingRaw).toBe(.005);expect(report.text).toBe('Test');
});
