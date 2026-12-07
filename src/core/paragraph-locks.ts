import type {Candidate, DocumentSnapshot, LineMeasurement} from '../shared/types';
import {reportCandidate} from './candidate-report';
import type {Measure} from './search';

export type ParagraphLocks = ReadonlyMap<number, LineMeasurement[]>;

function sameLine(a:LineMeasurement,b:LineMeasurement){
  return a.begin===b.begin&&a.end===b.end&&a.next===b.next&&a.hyphen===b.hyphen&&
    a.tracking===b.tracking&&a.widthScale===b.widthScale&&a.available===b.available&&a.x===b.x;
}

/** Reuse each locked paragraph's line composition and move later text by its change in height. */
export function withParagraphLocks(snapshot:DocumentSnapshot,candidate:Candidate,locks:ParagraphLocks,measure?:Measure):Candidate|undefined{
  if(!locks.size||candidate.partial)return candidate;
  const paragraphs=new Map<number,LineMeasurement[]>();
  for(const line of candidate.lines){
    const group=paragraphs.get(line.paragraph);
    if(group)group.push(line);
    else paragraphs.set(line.paragraph,[line]);
  }
  const frameAt=(line:LineMeasurement)=>snapshot.frames?.reduce((index,frame,i)=>line.y>=frame.top-.01?i:index,0)??0;
  const replacements=new Map<number,LineMeasurement[]>();
  for(const [paragraph,pinned] of locks){
    const original=paragraphs.get(paragraph);
    if(!original)return undefined;
    if(original.length!==pinned.length||original.some((line,index)=>
      !sameLine(line,pinned[index])||frameAt(line)!==frameAt(pinned[index])))replacements.set(paragraph,pinned);
  }
  if(!replacements.size)return candidate;
  function byFrame(lines:LineMeasurement[]){
    const groups=new Map<number,LineMeasurement[]>();
    for(const line of lines){
      const frame=frameAt(line);
      const group=groups.get(frame);
      if(group)group.push(line);
      else groups.set(frame,[line]);
    }
    return groups;
  }
  const shifts=new Map<number,number>();
  const lines:LineMeasurement[]=[];
  for(const [paragraph,base] of paragraphs){
    const pinned=replacements.get(paragraph);
    const originalFrames=byFrame(base);
    const replacement=pinned?byFrame(pinned):originalFrames;
    // A cross-frame change requires new line measurements at the destination width.
    if(originalFrames.size!==replacement.size)return undefined;
    for(const [frameIndex,original] of originalFrames){
      const source=replacement.get(frameIndex);
      if(!source)return undefined;
      const frame=snapshot.frames?.[frameIndex]??{top:0,height:snapshot.frame.height};
      const shift=shifts.get(frameIndex)??0;
      const offset=original[0].y-source[0].y+shift;
      for(const line of source){
        const y=line.y+offset;
        if(y<frame.top-.01||y+line.height>frame.top+frame.height+.01)return undefined;
        lines.push(offset===0?line:{...line,y});
      }
      shifts.set(frameIndex,shift+(source.at(-1)!.y-source[0].y+source.at(-1)!.height)
        -(original.at(-1)!.y-original[0].y+original.at(-1)!.height));
    }
  }
  const changes=lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end&&
    (line.hyphen||line.tracking!==0||line.widthScale!==1)).length;
  const refinement=candidate.refinement&&{...candidate.refinement,trackingFit:undefined};
  return reportCandidate(snapshot,{...candidate,lines,changes,refinement,status:'estimated',pdf:undefined,reason:undefined},undefined,measure);
}
