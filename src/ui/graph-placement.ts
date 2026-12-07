export type GraphPosition={x:number;y:number};
export const graphMarkerHeight=34;

export function fitGraphLabels(positions:GraphPosition[],width:number,height:number,labelWidth:number,glyphSize:number){
  const radius=glyphSize/2;
  const labelHeight=10;
  const occupied=positions.map(({x,y})=>({left:x-radius,right:x+radius,top:y-radius,bottom:y+radius}));
  function reserve(x:number,top:number){
    const box={left:x-labelWidth/2,right:x+labelWidth/2,top,bottom:top+labelHeight};
    if(box.left<0||box.right>width||box.top<0||box.bottom>height)return false;
    if(occupied.some(other=>box.left<other.right&&box.right>other.left&&box.top<other.bottom&&box.bottom>other.top))return false;
    occupied.push(box);
    return true;
  }
  const scores=new Set(positions.filter(({x,y})=>reserve(x,y-radius-labelHeight)));
  const refinements=new Set(positions.filter(position=>scores.has(position)&&reserve(position.x,position.y+radius)));
  return {scores,refinements};
}

export function spreadGraphPoints<T extends GraphPosition>(points:T[],width:number,height:number,markerWidth:number,spread:number,centered?:T){
  const columns=Math.max(1,Math.floor(width/markerWidth));
  const rows=Math.max(1,Math.floor(height/graphMarkerHeight));
  const slots=Array.from({length:columns*rows},(_,i)=>({
    x:(i%columns+.5)*width/columns,
    y:(Math.floor(i/columns)+.5)*height/rows,
  }));
  const anchors=new Map<string,T[]>();
  for(const point of centered?[centered,...points.filter(point=>point!==centered)]:points){
    const key=Math.round(point.x)+':'+Math.round(point.y);
    const group=anchors.get(key)??[];
    group.push(point);
    anchors.set(key,group);
  }
  const groups=[...anchors.values()];
  const occupied=new Set<number>();
  const overlaps=(a:GraphPosition,b:GraphPosition)=>Math.abs(a.x-b.x)<markerWidth&&Math.abs(a.y-b.y)<graphMarkerHeight;
  if(centered)slots.forEach((slot,index)=>{if(overlaps(centered,slot))occupied.add(index);});
  const place=(point:T,anchor:GraphPosition)=>{
    if(point===centered)return {point,anchor,position:anchor};
    let slot=0,best=Infinity;
    for(let i=0;i<slots.length;i++){
      if(occupied.has(i))continue;
      const {x,y}=slots[i];
      const distance=(x-anchor.x)**2+(y-anchor.y)**2;
      if(distance<best){best=distance;slot=i;}
    }
    occupied.add(slot);
    return {point,anchor,position:slots[slot]};
  };
  // Give distinct positions a nearby marker before distributing the rest of each tie.
  const placed=[...groups.map(group=>place(group[0],group[0])),
    ...groups.flatMap(group=>group.slice(1).map(point=>place(point,group[0])))];
  for(let i=0;i<placed.length;i++){
    const mark=placed[i],{x,y}=mark.anchor;
    if(x<markerWidth/2||x>width-markerWidth/2||y<graphMarkerHeight/2||y>height-graphMarkerHeight/2)continue;
    if(placed.some((other,index)=>index!==i&&overlaps(other.position,mark.anchor)))continue;
    mark.position=mark.anchor;
  }
  for(const mark of placed){
    // Keep the grid arrangement for coincident points while drawing the group closer to its anchor.
    const {x,y}=mark.anchor;
    mark.position={x:x+(mark.position.x-x)*spread,y:y+(mark.position.y-y)*spread};
  }
  return placed;
}
