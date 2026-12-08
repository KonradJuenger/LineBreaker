import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent} from 'react';
import type {Candidate,DocumentSnapshot,RefinementStage} from '../shared/types';
import {candidateGroup,implicitGroup,uniqueGraphLayouts,ZONE_FREEDOM} from '../core/implicit-search';
import {graphFrontier,plotKey} from '../core/diversity';
import {fitGraphLabels,graphMarkerHeight,spreadGraphPoints} from './graph-placement';

const shapes=['Square','Triangle','Diamond','Octagon'] as const;
const labels=['Breaks only','Hyphens','Tracking','Glyph width'];
const outlines=['4,4 20,4 20,20 4,20','12,2 23,21 1,21','12,1 23,12 12,23 1,12','7,2 17,2 22,7 22,17 17,22 7,22 2,17 2,7'];
const tones=['#008eae','#0064ef','#7820f0','#e00072'];
const zoomLevels=[1,1.25,1.5,2,3,4,6,8,10,12];
const focusZoom=4;
const detailZoom=2.9;
const labelZoom=1.5;
const glyphSize=15;
const fullView={zoom:1,x:50,y:50};
type View=typeof fullView;
type Position={x:number;y:number};
function clampCenter(position:number,zoom:number){
  // Keep the outside ticks centerable at full zoom without introducing a jump on the first drag.
  const padding=3.5*Math.min(1,(zoom-1)/(focusZoom-1));
  const margin=Math.min(42,50/zoom-padding);
  return Math.max(margin,Math.min(100-margin,position));
}

function zoomAt(view:View,wanted:number,from:Position,to=from):View{
  const zoom=Math.max(1,Math.min(zoomLevels[zoomLevels.length-1],wanted));
  return {zoom,
    x:clampCenter(view.x+(from.x-50)/view.zoom-(to.x-50)/zoom,zoom),
    y:clampCenter(view.y+(from.y-50)/view.zoom-(to.y-50)/zoom,zoom),
  };
}

function plotPosition(element:HTMLElement,x:number,y:number):Position{
  const bounds=element.getBoundingClientRect();
  return {x:(x-bounds.left)*100/bounds.width,y:(y-bounds.top)*100/bounds.height};
}

function Glyph({shape,hyphen=false,freedom=false}:{shape:number;hyphen?:boolean;freedom?:boolean}){
  return <svg className="graph-glyph" viewBox="0 0 24 24" aria-hidden="true">
    <polygon points={outlines[shape]} style={{'--graph-tone':tones[shape]} as CSSProperties}/>
    {hyphen&&<path d={freedom?'M10 7H14':'M8 12H16'}/>}
    {freedom&&<path className="graph-freedom-symbol" d="M8 11H16M8 14.5H12.5M8 18H16"/>}
  </svg>;
}

export type GraphEntry={candidate:Candidate;base:Candidate;index:number};
type Axis='reading'|'changes';

export function VariantGraph({entries,frames,selected,busy,searching,choose,inspect}:{entries:GraphEntry[];frames?:DocumentSnapshot['frames'];selected?:Candidate;busy:boolean;searching:boolean;
  choose:(index:number,stage?:RefinementStage)=>void;inspect:(candidate:Candidate)=>void}){
  const [axis,setAxis]=useState<Axis>('reading');
  const [size,setSize]=useState({width:400,height:270,pixelWidth:0,pixelHeight:0});
  const [panning,setPanning]=useState(false);
  const [hovered,setHovered]=useState<string>();
  const [focused,setFocused]=useState<string>();
  const [dismissed,setDismissed]=useState<string>();
  const canvas=useRef<HTMLDivElement>(null);
  const grid=useRef<HTMLCanvasElement>(null);
  const drag=useRef<{id:number;left:number;top:number;x:number;y:number;moved:boolean}|undefined>(undefined);
  const fingers=useRef(new Map<number,Position>());
  const pinch=useRef<{position:Position;distance:number}|undefined>(undefined);
  const resultId=entries[0]?.base.id;
  const hasResults=Boolean(resultId);
  const previousResultId=useRef(resultId);
  const wasSearching=useRef(searching);
  const liveScale=useRef({x:1,y:1});
  useEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      const pixels=entry.devicePixelContentBoxSize[0];
      setSize({width,height,pixelWidth:pixels.inlineSize,pixelHeight:pixels.blockSize});
    });
    observer.observe(element,{box:'device-pixel-content-box'});
    return ()=>observer.disconnect();
  },[]);
  const layouts=useMemo(()=>uniqueGraphLayouts(entries,frames,plotKey),[entries,frames]);
  const activeId=selected&&selected.status!=='rejected'?layouts.get(plotKey(selected,frames))?.candidate.id:undefined;
  const ranked=useMemo(()=>[...layouts.values()].map(entry=>{
    const {options}=entry.candidate;
    const stats=entry.candidate.comparison!;
    const group=candidateGroup(entry.candidate);
    const typography=implicitGroup(options);
    const shape=typography.wider?3:options.widthScale.enabled?2:options.tracking.enabled?1:0;
    const changes=stats.scaling>.0001?3:stats.tracking>.0001?2:stats.hyphens?1:0;
    return {...entry,stats,group,shape,value:axis==='reading'?stats.reading:changes};
  }),[layouts,axis]);
  const maximum=(n:number)=>Math.max(1,Math.ceil(n*2)/2);
  if(searching&&!wasSearching.current)liveScale.current={x:1,y:1};
  const measuredY=maximum(Math.max(0,...ranked.map(point=>point.stats.visual)));
  const measuredX=maximum(Math.max(0,...ranked.map(point=>point.stats.reading)));
  if(searching){
    liveScale.current.x=Math.max(liveScale.current.x,measuredX);
    liveScale.current.y=Math.max(liveScale.current.y,measuredY);
  }
  const maxY=Math.max(measuredY,liveScale.current.y);
  const maxX=axis==='changes'?3:Math.max(measuredX,liveScale.current.x);
  const graphX=(x:number)=>9+x/maxX*82;
  const graphY=(y:number)=>9+y/maxY*80;
  const [view,setView]=useState<View>(()=>{
    const active=ranked.find(point=>point.candidate.id===activeId);
    return active?{zoom:focusZoom,x:graphX(active.value),y:graphY(active.stats.visual)}:fullView;
  });
  useEffect(()=>{
    if(searching&&!wasSearching.current)setView(fullView);
    else if(!searching&&!wasSearching.current&&previousResultId.current!==resultId)setView(fullView);
    wasSearching.current=searching;
    previousResultId.current=resultId;
  },[resultId,searching]);
  useEffect(()=>{
    const element=canvas.current;
    if(!element||!hasResults)return;
    const wheel=(event:WheelEvent)=>{
      if(!event.ctrlKey||!event.cancelable)return;
      event.preventDefault();
      const center=plotPosition(element,event.clientX,event.clientY);
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?element.clientHeight:1);
      setView(current=>zoomAt(current,current.zoom*Math.exp(-delta*.012),center));
    };
    element.addEventListener('wheel',wheel,{passive:false});
    return ()=>element.removeEventListener('wheel',wheel);
  },[hasResults]);
  const zoom=view.zoom;
  const detailed=zoom>=detailZoom;
  const detail=Math.min(1,(zoom-1)/(detailZoom-1));
  const spread=.16+.84*detail**2;
  const screenX=(x:number)=>50+(graphX(x)-view.x)*zoom;
  const screenY=(y:number)=>50+(graphY(y)-view.y)*zoom;
  const frontier=useMemo(()=>new Set(graphFrontier(ranked,point=>point.value,point=>point.stats.visual)),[ranked]);
  const markerWidth=Math.max(48,...ranked.map(point=>point.stats.visual.toFixed(2).length*6+6));
  // Keep the viewport size stable while pinching. The centered selection can block four slots.
  const minHeight=Math.ceil((ranked.length+3)/Math.max(1,Math.floor(size.width/markerWidth)))*graphMarkerHeight;
  const height=Math.max(size.height,minHeight);
  const points=ranked.map(point=>({...point,frontier:frontier.has(point),
    x:screenX(point.value)*size.width/100,y:screenY(point.stats.visual)*height/100}));
  const current=points.find(point=>point.candidate.id===activeId);
  const centered=zoom===focusZoom&&current&&Math.abs(current.x-size.width/2)<.01&&Math.abs(current.y-height/2)<.01?current:undefined;
  const positioned=spreadGraphPoints(points.filter(point=>point.x>=0&&point.x<=size.width&&point.y>=0&&point.y<=height),
    size.width,height,markerWidth,spread,centered);
  const labelsInView=zoom>=labelZoom&&!detailed?fitGraphLabels(
    positioned.map(({position})=>position),size.width,height,markerWidth,glyphSize):undefined;
  const buttonWidth=detailed?markerWidth:glyphSize;
  const buttonHeight=detailed?graphMarkerHeight:glyphSize;
  const popupPoint=positioned.find(({point})=>point.candidate.id===(hovered??focused))
    ??positioned.find(({point})=>point.candidate.id===activeId);
  const popup=!busy&&!panning&&popupPoint?.point.candidate.id!==dismissed?popupPoint:undefined;
  const separated=positioned.filter(mark=>Math.hypot(mark.position.x-mark.anchor.x,mark.position.y-mark.anchor.y)>.75);
  const anchors=[...new Map(separated.map(({anchor})=>[anchor.x+':'+anchor.y,anchor])).values()];
  const front=[...new Map(points.filter(point=>point.frontier).map(point=>[point.value,point])).values()].sort((a,b)=>a.x-b.x);
  const frontPath=front.length===1?`M${front[0].x-7},${front[0].y}h14`:
    front.length?`M${front.map(point=>point.x+','+point.y).join('L')}`:'';
  const readingTicks=(max:number)=>Array.from({length:Math.floor(3*zoom)+1},(_,i)=>i*max/(3*zoom));
  const formatTick=(value:number)=>value.toFixed(2);
  const gridX=(50-view.x*zoom)*size.width/100;
  const gridY=(50-view.y*zoom)*height/100;
  const {width,pixelWidth,pixelHeight}=size;
  useLayoutEffect(()=>{
    const context=grid.current?.getContext('2d');
    if(!context||!width||!pixelWidth||!pixelHeight)return;
    const ratio=pixelWidth/width;
    const spacing=36*zoom*ratio;
    const arm=Math.round(3*ratio);
    const startX=(gridX*ratio+spacing/2)%spacing-spacing;
    const startY=(gridY*ratio+spacing/2)%spacing-spacing;
    context.clearRect(0,0,pixelWidth,pixelHeight);
    // Draw on integer device pixels so display scaling cannot thicken a cross.
    for(let y=startY;y<pixelHeight+arm;y+=spacing){
      for(let x=startX;x<pixelWidth+arm;x+=spacing){
        const px=Math.round(x),py=Math.round(y);
        context.fillRect(px-arm,py,arm*2+1,1);
        context.fillRect(px,py-arm,1,arm*2+1);
      }
    }
  },[gridX,gridY,width,pixelWidth,pixelHeight,zoom]);
  function pinchPosition(element:HTMLElement){
    if(fingers.current.size!==2)return undefined;
    const [a,b]=fingers.current.values();
    return {position:plotPosition(element,(a.x+b.x)/2,(a.y+b.y)/2),distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  function startPointer(event:PointerEvent<HTMLDivElement>){
    const element=event.currentTarget;
    if(event.pointerType==='touch'&&hasResults){
      fingers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(fingers.current.size>=2){
        // Keep both streams on the field as markers move or leave the viewport.
        for(const id of fingers.current.keys())element.setPointerCapture(id);
        pinch.current=pinchPosition(element);
        drag.current=undefined;setHovered(undefined);setPanning(true);
        return;
      }
    }
    if(!hasResults||event.button!==0||drag.current)return;
    drag.current={id:event.pointerId,left:event.clientX,top:event.clientY,x:view.x,y:view.y,moved:false};
    // Keep a tap on its marker until movement turns it into a pan.
    const target=(event.target as Element).closest('button')??element;
    target.setPointerCapture(event.pointerId);
  }
  function movePointer(event:PointerEvent<HTMLDivElement>){
    if(fingers.current.has(event.pointerId)){
      fingers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(fingers.current.size>=2){
        const next=pinchPosition(event.currentTarget),previous=pinch.current;
        pinch.current=next;
        if(next&&previous)setView(current=>zoomAt(current,current.zoom*next.distance/previous.distance,previous.position,next.position));
        return;
      }
    }
    const start=drag.current;
    if(start?.id!==event.pointerId)return;
    const dx=event.clientX-start.left,dy=event.clientY-start.top;
    if(!start.moved){
      if(Math.hypot(dx,dy)<4)return;
      start.moved=true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setHovered(undefined);
      setPanning(true);
    }
    setView(current=>({...current,x:clampCenter(start.x-dx*100/(size.width*zoom),zoom),
      y:clampCenter(start.y-dy*100/(height*zoom),zoom)}));
  }
  function endPointer(event:PointerEvent<HTMLDivElement>){
    if(fingers.current.delete(event.pointerId)){
      pinch.current=pinchPosition(event.currentTarget);
      if(!pinch.current&&!drag.current)setPanning(false);
    }
    if(drag.current?.id===event.pointerId){drag.current=undefined;setPanning(false);}
  }
  function changeZoom(direction:number){
    const next=direction>0?zoomLevels.find(level=>level>zoom+.001):zoomLevels.filter(level=>level<zoom-.001).at(-1);
    if(next===undefined)return;
    const centered=direction>0&&current&&current.x>=0&&current.x<=size.width&&current.y>=0&&current.y<=height;
    setView({zoom:next,x:clampCenter(centered?graphX(current.value):view.x,next),
      y:clampCenter(centered?graphY(current.stats.visual):view.y,next)});
  }
  const groupName=(point:typeof points[number])=>point.group.name+(point.group.wider?' (wider limits)':'');
  const stageName=(point:typeof points[number])=>point.candidate.refinement?
    '+'.repeat(point.candidate.refinement.stage)+' refinement':'Base layout';
  const markerMetrics=(point:typeof points[number])=>`Rag fit ${point.stats.visual.toFixed(2)} · Intervention ${point.stats.reading.toFixed(2)}`;
  const geometry=(candidate:Candidate)=>{
    const inset=Math.max(candidate.measureInset??0,...candidate.lines.map(line=>line.measureInset??0));
    const freedom=candidate.zoneFreedom?` · Freedom ${'+'.repeat(candidate.zoneFreedom)} (${ZONE_FREEDOM[candidate.zoneFreedom]*100} pp${candidate.options.zoneSlack?' soft':''})`:'';
    return `Flatterzone ${+(candidate.options.zone*100).toFixed(1)}% · ${inset?`Measure −${+inset.toFixed(2)} pt`:'Captured measure'}${freedom}`;
  };
  const hyphenCount=(point:typeof points[number])=>`${point.stats.hyphens} discretionary ${point.stats.hyphens===1?'hyphen':'hyphens'}`;
  function navigate(event:KeyboardEvent<HTMLDivElement>){
    if(event.key==='Escape'&&popup){
      event.preventDefault();
      setDismissed(popup.point.candidate.id);
      return;
    }
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index=buttons.indexOf(event.target as HTMLButtonElement);
    if(index<0||!buttons.length)return;
    event.preventDefault();
    const direction=event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:1;
    buttons[(index+direction+buttons.length)%buttons.length].focus();
  }
  return <section className="variant-graph" aria-label="Variant graph">
    <div className="graph-toolbar">
      <span title="Scored against the requested Flatterzone and captured measure">Rag fit <span aria-label="lower costs at the top">↑</span></span>
      <div className="variant-budget-options" role="group" aria-label="Graph horizontal axis">
        <button type="button" aria-pressed={axis==='reading'} onClick={()=>{setAxis('reading');setView(fullView);}}>Typographic intervention</button>
        <button type="button" aria-pressed={axis==='changes'} onClick={()=>{setAxis('changes');setView(fullView);}}>Changes used</button>
      </div>
      <div className="variant-budget-options graph-zoom" role="group" aria-label="Graph zoom">
        <button type="button" aria-label="Zoom out" disabled={zoom<=1.001} onClick={()=>changeZoom(-1)}>−</button>
        <button type="button" aria-label="Reset graph zoom" aria-description={Math.round(zoom*100)+'% zoom'} title="Reset graph zoom" onClick={()=>setView(fullView)}>{Math.round(zoom*100)}%</button>
        <button type="button" aria-label="Zoom in" disabled={zoom>=zoomLevels[zoomLevels.length-1]-.001||!points.length} onClick={()=>changeZoom(1)}>+</button>
      </div>
    </div>
    <div className="graph-scale">
      <div ref={canvas} className="graph-field" style={{minHeight,'--graph-glyph-size':glyphSize+'px'} as CSSProperties}
        onKeyDown={navigate} data-detailed={detailed} data-zoomed={zoom>1} data-panning={panning}
        onPointerDown={startPointer} onPointerMove={movePointer} onPointerUp={endPointer} onPointerCancel={endPointer}
        onLostPointerCapture={event=>{if(event.target===event.currentTarget)endPointer(event);}}>
        <canvas ref={grid} className="graph-crosses" width={pixelWidth} height={pixelHeight} aria-hidden="true"/>
        <svg className="graph-connections" width="100%" height="100%" viewBox={`0 0 ${size.width} ${height}`} aria-hidden="true">
          {separated.map(({point,anchor,position})=><line key={point.candidate.id} className="graph-leader"
            x1={anchor.x} y1={anchor.y} x2={position.x} y2={position.y} data-selected={point.candidate.id===activeId}/>)}
          {anchors.map(({x,y})=><circle key={x+':'+y} className="graph-anchor" cx={x} cy={y} r={1+.7*detail}/>)}
          {frontPath&&<path className="graph-frontier" d={frontPath}/>}
        </svg>
        {readingTicks(maxY).filter(tick=>screenY(tick)>=0&&screenY(tick)<=100)
          .map(tick=><span key={tick} className="graph-y graph-number" style={{top:screenY(tick)+'%'}}>{formatTick(tick)}</span>)}
        {(axis==='changes'?[0,1,2,3]:readingTicks(maxX)).filter(tick=>screenX(tick)>=0&&screenX(tick)<=100)
          .map(tick=><span key={tick} className="graph-x" style={{left:screenX(tick)+'%'}}>{axis==='changes'?labels[tick]:<span className="graph-number">{formatTick(tick)}</span>}</span>)}
        {!points.length&&<p className="graph-empty">{busy?'Searching layouts…':'Optimize to plot available layouts.'}</p>}
        <div className="graph-marks">
        {positioned.map(({point,position})=>
          <button key={point.candidate.id} type="button" className="graph-marker" disabled={busy}
            data-narrowed={Boolean(point.candidate.measureInset)}
            data-zone-freedom={point.candidate.zoneFreedom??0}
            data-rag-cost={point.stats.visual} data-intervention={point.value} data-pareto={point.frontier}
            style={{left:position.x,top:position.y,width:buttonWidth,height:buttonHeight}}
            aria-label={`${groupName(point)}, ${stageName(point)}, ${markerMetrics(point)}, ${hyphenCount(point)}, ${geometry(point.candidate)}`}
            aria-pressed={point.candidate.id===activeId}
            onPointerEnter={event=>{if(event.pointerType!=='touch'){setHovered(point.candidate.id);setDismissed(undefined);}}}
            onPointerLeave={()=>setHovered(undefined)}
            onFocus={event=>{if(event.currentTarget.matches(':focus-visible')){setFocused(point.candidate.id);setDismissed(undefined);}}}
            onBlur={()=>setFocused(undefined)}
            onClick={()=>{setDismissed(undefined);choose(point.index,point.candidate.refinement?.stage);}}>
            {(detailed||labelsInView?.scores.has(position))&&<span className="graph-score">{point.stats.visual.toFixed(2)}</span>}
            <Glyph shape={point.shape} hyphen={point.group.hyphenate} freedom={Boolean(point.candidate.zoneFreedom)}/>
            {(detailed||labelsInView?.refinements.has(position))&&<span className="graph-marker-meta" aria-hidden="true">
              {point.candidate.refinement&&<span>{'+'.repeat(point.candidate.refinement.stage)}</span>}
              {point.stats.hyphens>3?point.stats.hyphens+'×':Array.from({length:point.stats.hyphens},(_,i)=><i key={i}/>)}
              {point.stats.tracking>.0001&&<b>T</b>}{point.stats.scaling>.0001&&<b>W</b>}
            </span>}
          </button>)}
        </div>
        {popup&&<div className="graph-popup" aria-hidden="true" data-above={popup.position.y>=height/2}
          style={{'--popup-x':popup.position.x+'px','--popup-y':popup.position.y+'px',
            '--popup-gap':buttonHeight/2+5+'px','--graph-tone':tones[popup.point.shape]} as CSSProperties}>
          <strong>{groupName(popup.point)}</strong>
          <span>{stageName(popup.point)} · {popup.point.stats.hyphens} {popup.point.stats.hyphens===1?'hyphen':'hyphens'} used</span>
          <span>{markerMetrics(popup.point)}</span>
          <span>{geometry(popup.point.candidate)}</span>
        </div>}
      </div>
    </div>
    <p className="graph-axis-caption">{axis==='reading'?<>Typographic intervention <span aria-hidden="true">→</span></>:'Changes used'}</p>
    <div className="graph-legend" aria-label="Graph marker legend">
      {shapes.map((_,i)=><span key={i}><Glyph shape={i}/>{['Breaks only','Tracking','Glyph width','Wider limits'][i]}</span>)}
      <span><Glyph shape={0} hyphen/>Hyphenation allowed</span><span className="graph-inset-key">Narrower measure</span>
      <span><Glyph shape={0} freedom/>Flatterzone freedom</span><span className="graph-frontier-key">Pareto frontier</span>
    </div>
    {current&&<div className="graph-details" aria-live="polite">
      <span>Intervention {current.stats.reading.toFixed(2)} · {current.stats.hyphens} discretionary hyphens · peak tracking {current.stats.tracking.toFixed(1)} · peak width change {current.stats.scaling.toFixed(2)}%</span>
      <span>{geometry(selected??current.candidate)}</span>
      {current.stats.rag&&<span>Placement {current.stats.rag.placement.toFixed(2)} · Pattern shape {current.stats.rag.shape.toFixed(2)} · Defects {current.stats.rag.defects.toFixed(2)} · Rivers {current.stats.rag.rivers.toFixed(2)}</span>}
      <button type="button" disabled={busy} onClick={()=>inspect(selected??current.candidate)}>Reading findings</button>
    </div>}
  </section>;
}
