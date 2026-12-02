import {useCallback,useEffect,useRef,useState,type RefObject} from 'react';

export function Flatterzone({paper,zone,onChange,bounds}:{
  paper:RefObject<HTMLDivElement|null>;
  zone:number;
  onChange?:(zone:number)=>void;
  bounds?:{top:number;width:number;height:number};
}){
  const [visible,setVisible]=useState(true);
  const timer=useRef<number|undefined>(undefined);
  const drag=useRef<{x:number;zone:number;width:number}|null>(null);
  const focused=useRef(false);
  const show=useCallback(()=>{
    window.clearTimeout(timer.current);
    setVisible(true);
    if(!drag.current&&!focused.current)timer.current=window.setTimeout(()=>setVisible(false),1500);
  },[]);
  useEffect(()=>{
    const element=paper.current;
    element?.addEventListener('pointerenter',show);
    element?.addEventListener('pointermove',show);
    return ()=>{
      element?.removeEventListener('pointerenter',show);
      element?.removeEventListener('pointermove',show);
      window.clearTimeout(timer.current);
    };
  },[paper,show]);
  useEffect(()=>{show();},[zone,show]);
  function finishDrag(){
    if(!drag.current)return;
    drag.current=null;
    show();
  }
  const percent=Number((zone*100).toFixed(1));
  return <div className="zone-overlay" data-visible={visible} style={bounds?{top:bounds.top,width:bounds.width,height:bounds.height,right:'auto',bottom:'auto'}:undefined}>
    <div className="zone" style={{width:percent+'%'}}>
      <div className="zone-handle" role="slider" tabIndex={onChange?0:-1}
        aria-label="Flatterzone in preview" aria-valuemin={1} aria-valuemax={50} aria-valuenow={percent}
        aria-valuetext={percent+' percent'} aria-disabled={!onChange}
        onFocus={event=>{focused.current=event.currentTarget.matches(':focus-visible');show();}} onBlur={()=>{focused.current=false;show();}}
        onPointerDown={event=>{
          if(!onChange||event.button!==0||!event.isPrimary)return;
          const width=bounds?.width??paper.current?.clientWidth;
          if(!width)return;
          event.preventDefault();
          drag.current={x:event.clientX,zone,width};
          event.currentTarget.setPointerCapture(event.pointerId);
          show();
        }}
        onPointerMove={event=>{
          if(drag.current&&event.currentTarget.hasPointerCapture(event.pointerId)){
            onChange?.(drag.current.zone+(drag.current.x-event.clientX)/drag.current.width);
          }
        }}
        onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}
        onKeyDown={event=>{
          const positions:Record<string,number|undefined>={ArrowLeft:zone+.01,ArrowUp:zone+.01,ArrowRight:zone-.01,ArrowDown:zone-.01,Home:.01,End:.5};
          const next=positions[event.key];
          if(!onChange||next===undefined)return;
          event.preventDefault();
          onChange(next);
        }}>
        <span aria-hidden="true"/>
      </div>
    </div>
  </div>;
}
