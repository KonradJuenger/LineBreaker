import type {LineMeasurement} from '../shared/types';

/** The actual ragged edge, expressed as a fraction of each line's usable width. */
export function LineProfile({lines,zone}:{lines:LineMeasurement[];zone:number}){
  if(!lines.length)return null;
  const ratios=lines.map(l=>l.available>0?l.width/l.available:0);
  // A fixed axis keeps consecutive search samples visually comparable.
  const min=0;
  const x=(ratio:number)=>26+(ratio-min)/(1-min)*148;
  const y=(index:number)=>30+index/Math.max(1,lines.length-1)*142;
  const ticks=[min,(min+1)/2,1];
  return <svg className="line-profile" viewBox="0 0 188 192" role="img" aria-label="Line lengths as a percentage of available width">
    <title>Line lengths. Shaded area: Flatterzone. Violet points: hyphenated lines.</title>
    <rect className="profile-zone" x={x(1-zone)} y="27" width={x(1)-x(1-zone)} height="148"/>
    {ticks.map(t=><g key={t}><line className="profile-axis" x1={x(t)} x2={x(t)} y1="24" y2="177"/><text x={x(t)} y="14" textAnchor="middle">{Math.round(t*100)}%</text></g>)}
    <polyline className="profile-edge" points={ratios.map((r,i)=>`${x(r)},${y(i)}`).join(' ')}/>
    {lines.map((l,i)=><g key={i}>
      {(i===0||i===lines.length-1||(i+1)%5===0)&&<text x="3" y={y(i)+3}>{i+1}</text>}
      <circle data-line={i+1} className={l.hyphen?'profile-hyphen':'profile-point'} cx={x(ratios[i])} cy={y(i)} r="2.5"><title>Line {i+1}: {l.width.toFixed(1)} / {l.available.toFixed(1)} pt ({Math.round(ratios[i]*100)}%){l.hyphen?' · hyphenated':''}</title></circle>
    </g>)}
    <text x="26" y="189">Available width</text>
  </svg>;
}
