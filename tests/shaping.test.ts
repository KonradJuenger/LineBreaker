import {expect,it} from 'vitest';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {makeMeasure} from '../src/desktop/shaping';
import type {DocumentSnapshot} from '../src/shared/types';

const font=join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf');
it.skipIf(!existsSync(font))('measures a paragraph after Apply creates a separate soft-hyphen run',async()=>{
  const text='Typo\u00adgraphy';
  const style={family:'Georgia',postscript:'Georgia',style:'Regular',size:12,tracking:0,scaleX:1,scaleY:1};
  const snapshot:DocumentSnapshot={version:1,id:'measure',fingerprint:'measure',name:'test',text,positions:Array.from({length:text.length+1},(_,i)=>i),glyphs:[{...style,begin:0,end:4},{...style,begin:4,end:5},{...style,begin:5,end:text.length}],paragraphs:[{begin:0,end:text.length,left:0,right:0,first:0,leading:16,before:0,after:0}],selection:{begin:0,end:text.length},frame:{width:200,height:200},dpi:72,warnings:[]};
  const engine=await makeMeasure(snapshot,[{postscript:'Georgia',path:font,index:0}]);
  const adjustment={tracking:0,widthScale:1,fontScale:1};
  try{
    expect(engine.measure(0,text.length,false,adjustment)).toBeGreaterThan(20);
    expect(engine.measure(4,5,false,adjustment)).toBe(0);
    expect(engine.measure(0,4,true,adjustment)).toBeGreaterThan(engine.measure(0,4,false,adjustment));
    const styles=[adjustment,{tracking:-10,widthScale:.94,fontScale:.97},{tracking:10,widthScale:1.04,fontScale:1.06}];
    const widths=engine.measure.widths!(0,text.length,false,styles);
    expect(widths).toEqual(styles.map(style=>engine.measure(0,text.length,false,style)));
    expect(widths[1]).toBeLessThan(widths[0]);
    expect(widths[2]).toBeGreaterThan(widths[0]);
  }finally{engine.dispose();}
});
