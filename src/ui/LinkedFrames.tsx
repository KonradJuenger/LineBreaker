import type {DocumentSnapshot} from '../shared/types';
import {previewScale} from './specimen';

/** Keep the source frame geometry visible in both estimated and native proofs. */
export function LinkedFrames({snapshot}:{snapshot:DocumentSnapshot}){
  if(!snapshot.frames)return null;
  return <div className="linked-frames" aria-label={`${snapshot.frames.length} linked text frames`}>
    {snapshot.frames.map((frame,index)=>{
      const previous=snapshot.frames![index-1];
      const gapTop=previous?previous.top+previous.height:0;
      return <div key={frame.nodeId}>
        {frame.top>gapTop&&<div className="linked-frame-gap" style={{top:gapTop*previewScale,height:(frame.top-gapTop)*previewScale}}/>}
        <div className="linked-frame-side" style={{top:frame.top*previewScale,height:frame.height*previewScale,left:frame.width*previewScale}}/>
        <div className="linked-frame-outline" aria-label={`Text frame ${index+1}`} style={{top:frame.top*previewScale,height:frame.height*previewScale,width:frame.width*previewScale}}/>
      </div>;
    })}
  </div>;
}
