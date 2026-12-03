import {expect,test} from 'vitest';
import {withParagraphLocks} from '../src/core/paragraph-locks';
import {DEFAULTS} from '../src/shared/options';
import type {Candidate,DocumentSnapshot,LineMeasurement} from '../src/shared/types';

const text='One two three four\nFive six seven eight';
const second=text.indexOf('\n')+1;
const snapshot:DocumentSnapshot={
  version:1,id:'test',fingerprint:'test',name:'',text,positions:[],glyphs:[],dpi:72,warnings:[],
  selection:{begin:0,end:text.length},frame:{width:110,height:80},
  paragraphs:[{begin:0,end:second},{begin:second,end:text.length}].map(range=>
    ({...range,left:0,right:0,first:0,leading:12,before:0,after:2})),
};
function line(begin:number,end:number,next:number,y:number,final=false):LineMeasurement{
  return {begin,end,next,y,final,paragraph:Number(begin>=second),x:0,available:110,height:12,
    text:text.slice(begin,end),width:(end-begin)*4,tracking:0,widthScale:1,hyphen:false};
}
const first=[line(0,7,8,0),line(8,second-1,second,12,true)];
const locked=[{...line(0,13,14,0),tracking:5,widthScale:.99},line(14,second-1,second,12,true)];
const last=[line(second,second+8,second+9,26),line(second+9,text.length,text.length,38,true)];
const base:Candidate={id:'a',options:DEFAULTS,lines:[...first,...last],status:'verified',pdf:'native.pdf',score:0,changes:0};

test('a different locked composition preserves its typography, reports actual cost and needs verification',()=>{
  const result=withParagraphLocks(snapshot,base,new Map([[0,locked]]))!;
  expect(result.lines).toEqual([...locked,...last]);
  expect(result.changes).toBe(1);
  expect(result.report?.lines).toHaveLength(4);
  expect(result.status).toBe('estimated');
  expect(result.pdf).toBeUndefined();
  expect(withParagraphLocks(snapshot,base,new Map([[0,first]]))).toBe(base);
  expect(withParagraphLocks(snapshot,base,new Map())).toBe(base);
});

test('a shorter locked paragraph moves following text and can make a tight layout fit',()=>{
  const single=line(0,second-1,second,0,true);
  const result=withParagraphLocks(snapshot,base,new Map([[0,[single]]]))!;
  expect(result.lines.map(line=>line.y)).toEqual([0,14,26]);
  const tight={...snapshot,frame:{...snapshot.frame,height:40}};
  const overflow=withParagraphLocks(tight,result,new Map([[0,locked]]));
  expect(overflow).toBeUndefined();
});

test('a locked paragraph keeps its linked frames and only shifts text within each box',()=>{
  const linked={...snapshot,frames:[
    {nodeId:'first',begin:0,top:0,height:30,width:110},
    {nodeId:'second',begin:second,top:40,height:40,width:110},
  ]};
  const linkedBase={...base,lines:[...first,...last.map((line,index)=>({...line,y:40+index*12}))]};
  const single=line(0,second-1,second,0,true);
  expect(withParagraphLocks(linked,linkedBase,new Map([[0,[single]]]))?.lines.map(line=>line.y)).toEqual([0,40,52]);
  const shiftedAcrossFrames=locked.map((line,index)=>index?{...line,y:40}:line);
  expect(withParagraphLocks(linked,linkedBase,new Map([[0,shiftedAcrossFrames]]))).toBeUndefined();
});
