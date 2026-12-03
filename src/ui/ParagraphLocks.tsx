import {useState} from 'react';
import type {DocumentSnapshot,LineMeasurement} from '../shared/types';
import {previewScale} from './specimen';

export type ParagraphLockControls={
  locked:ReadonlySet<number>;
  busy:boolean;
  toggle:(paragraph:number)=>void;
};

export function ParagraphLocks({snapshot,lines,controls,baseline}:{
  snapshot:DocumentSnapshot;
  lines:LineMeasurement[];
  controls:ParagraphLockControls;
  baseline?:number;
}){
  const [hover,setHover]=useState<number>();
  const sections=new Map<string,{paragraph:number;top:number;bottom:number;width:number;first:boolean}>();
  const seen=new Set<number>();
  for(const line of lines){
    const section=snapshot.paragraphs[line.paragraph];
    if(!section||section.begin<snapshot.selection.begin||section.end>snapshot.selection.end)continue;
    const frame=snapshot.frames?.filter(frame=>line.y>=frame.top-.01).at(-1);
    const key=line.paragraph+'/'+(frame?.nodeId??'');
    const top=baseline===undefined?line.y:line.y+baseline-line.height*.78;
    const bottom=top+line.height;
    const group=sections.get(key);
    if(group)group.bottom=Math.max(bottom,group.bottom);
    else sections.set(key,{paragraph:line.paragraph,top,bottom,width:frame?.width??snapshot.frame.width,first:!seen.has(line.paragraph)});
    seen.add(line.paragraph);
  }
  return [...sections].map(([key,{paragraph,top,bottom,width,first}])=>{
    const locked=controls.locked.has(paragraph);
    const label='Lock paragraph '+(paragraph+1);
    return <button key={key} type="button" className="paragraph-target" data-hover={hover===paragraph}
      style={{top:top*previewScale,height:(bottom-top)*previewScale,width:width*previewScale}}
      aria-pressed={locked} aria-label={label} aria-hidden={!first||undefined} tabIndex={first?0:-1}
      title={(locked?'Unlock':'Lock')+' paragraph '+(paragraph+1)}
      aria-disabled={controls.busy||undefined} onClick={()=>{if(!controls.busy)controls.toggle(paragraph);}}
      onPointerEnter={()=>setHover(paragraph)} onPointerLeave={()=>setHover(undefined)}>
      <span className="paragraph-lock-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor">
          <rect x="3.5" y="7" width="9" height="7"/>
          {locked?<path d="M5.5 7V4a2.5 2.5 0 0 1 5 0v3"/>:<path d="M5.5 7V4a2.5 2.5 0 0 1 5 0"/>}
          <path d="M8 9.5v2"/>
        </svg>
      </span>
    </button>;
  });
}
