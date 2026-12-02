import { expect, it } from 'vitest';
import { extractLines,verifyCandidate } from '../src/core/verification';
import {scoreLine} from '../src/core/search';
import {DEFAULTS} from '../src/shared/options';
import type { Candidate,DocumentSnapshot } from '../src/shared/types';
const snapshot = { text:'Office work', paragraphs:[{begin:0,end:11,left:0,right:0,first:0}],frame:{width:100,height:100} } as DocumentSnapshot;
it('maps ligature extraction back to source text and measures all text runs',()=>{
  const lines=extractLines([{str:'Oﬃce',width:30,height:12,transform:[12,0,0,12,10,90]},{str:'work',width:25,height:12,transform:[12,0,0,12,45,90]}],snapshot);
  expect(lines).toHaveLength(1);expect(lines[0].width).toBe(60);expect(lines[0].end).toBe(11);
});
it('rejects missing PDF text instead of silently accepting overflow',()=>{
  expect(()=>extractLines([{str:'Office',width:30,height:12,transform:[12,0,0,12,10,90]}],snapshot)).toThrow('missing source text');
});
it('still rejects a real change in which characters fit on a line',()=>{
  const lines=extractLines([{str:'Office work',width:60,height:12,transform:[12,0,0,12,10,90]}],snapshot);
  const candidate:Candidate={id:'test',lines:[{...lines[0],end:6}],score:0,changes:0,status:'estimated',options:DEFAULTS};
  expect(verifyCandidate(candidate,lines,snapshot)).toMatchObject({status:'rejected',reason:'Affinity wrapped line 1 differently.'});
});
it('allows a small PDF width discrepancy and still rejects real frame overflow',()=>{
  const [line]=extractLines([{str:'Office work',width:100,height:12,transform:[12,0,0,12,0,90]}],snapshot);
  const candidate:Candidate={id:'test',lines:[line],score:0,changes:0,status:'estimated',options:DEFAULTS};
  expect(verifyCandidate(candidate,[{...line,width:100.006}],snapshot)).toMatchObject({status:'verified'});
  const narrow={...line,width:80,available:80};
  const checked=verifyCandidate({...candidate,lines:[narrow]},[{...narrow,width:80.015}],snapshot);
  expect(checked.status).toBe('verified');
  expect(Number.isFinite(scoreLine(checked.lines[0],[],DEFAULTS))).toBe(true);
  expect(verifyCandidate(candidate,[{...line,width:100.1}],snapshot)).toMatchObject({status:'rejected',reason:'Candidate overflows its frame.'});
});
