import { expect, it } from 'vitest';
import { extractLines } from '../src/core/verification';
import type { DocumentSnapshot } from '../src/shared/types';
const snapshot = { text:'Office work', paragraphs:[{begin:0,end:11,left:0,right:0,first:0}],frame:{width:100,height:100} } as DocumentSnapshot;
it('maps ligature extraction back to source text and measures all text runs',()=>{
  const lines=extractLines([{str:'Oﬃce',width:30,height:12,transform:[12,0,0,12,10,90]},{str:'work',width:25,height:12,transform:[12,0,0,12,45,90]}],snapshot);
  expect(lines).toHaveLength(1);expect(lines[0].width).toBe(60);expect(lines[0].end).toBe(11);
});
it('rejects missing PDF text instead of silently accepting overflow',()=>{
  expect(()=>extractLines([{str:'Office',width:30,height:12,transform:[12,0,0,12,10,90]}],snapshot)).toThrow('missing source text');
});
