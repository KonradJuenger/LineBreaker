import {LANGUAGE_LABELS,resolveLanguage} from '../core/language';
import type {Adjustment,Candidate,DocumentSnapshot,Limits} from '../shared/types';
import {refinementDivisor} from '../core/metric-profile';
import {ZONE_FREEDOM} from '../core/implicit-search';
import {paragraphHyphenCounts} from '../core/typography';

const adjustments:{key:keyof Adjustment;label:string;neutral:number;format:(value:number)=>string}[]=[
  {key:'tracking',label:'Tracking',neutral:0,format:value=>Math.round(value*100)/100+'‰ em'},
  {key:'widthScale',label:'Glyph width',neutral:1,format:value=>Math.round(value*10000)/100+'%'},
];
const costLabels={rhythm:'Rhythm',contour:'Contour',breaks:'Breaks',adjustments:'Tracking and width',spacing:'Spacing',length:'Line count'} as const;

function range(min:number,max:number,format:(value:number)=>string){
  return min===max?format(min):format(min)+' to '+format(max);
}

export function VariantSettings({candidate,snapshot,number,hasLocks}:{candidate:Candidate;snapshot:DocumentSnapshot;number:number;hasLocks:boolean}){
  const {options,refinement,scoreBreakdown}=candidate;
  const trackingFit=refinement?.trackingFit;
  const freeHyphens=refinement&&refinement.stage>=2&&refinement.discounts.includes('hyphenation');
  const discounts=refinement?.discounts.filter(discount=>!freeHyphens||discount!=='hyphenation');
  const lines=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
  const enabled=adjustments.filter(({key})=>options[key].enabled);
  const allowed=enabled.map(({key,label,format})=>{
    const {min,max}:Limits=options[key];
    return label+' '+range(min,max,format);
  });
  const applied=adjustments.flatMap(({key,label,neutral,format})=>{
    const values=lines.map(line=>line[key]).filter(value=>value!==neutral);
    return values.length?[label+' '+range(Math.min(...values),Math.max(...values),format)+' on '+values.length+(values.length===1?' line':' lines')]:[];
  });
  const hyphenated=lines.filter(line=>line.hyphen).length;
  const hyphensByParagraph=[...paragraphHyphenCounts(lines)];
  const hyphenRule=options.hyphenate
    ?LANGUAGE_LABELS[resolveLanguage(snapshot,options.language)]+', '+options.minPrefix+' letters before / '+options.minSuffix+' after'
      +(options.maxHyphensPerParagraph===undefined?'':', up to '+options.maxHyphensPerParagraph+' per paragraph')
      +(options.maxHyphens!==null?', up to '+options.maxHyphens+' in a row':options.maxHyphensPerParagraph===undefined?', no hard limit':'')
    :'Off';
  return <section className="variant-settings" aria-label="Variant settings">
    <h3>Variant {number}{refinement?' '+'+'.repeat(refinement.stage):''} settings</h3>
    {hasLocks&&<p>The permissions below apply to unlocked paragraphs.</p>}
    <dl>
      <div><dt>Hyphenation enabled</dt><dd>{hyphenRule}</dd></div>
      <div><dt>Typography allowed</dt><dd>{allowed.length?allowed.join(' · ')+' · '+(options.perLine?'per line':'per paragraph'):'Captured typography only'}</dd></div>
      <div><dt>Used in this result</dt><dd>{hyphenated?hyphenated+' hyphenated '+(hyphenated===1?'line':'lines'):'No hyphenated lines'} · {applied.length?applied.join(' · '):'No typography adjustments'}</dd></div>
      {hyphensByParagraph.length>0&&<div><dt>Hyphens by paragraph</dt><dd>
        {hyphensByParagraph.map(([paragraph,count])=>`Paragraph ${paragraph+1} (${count})`).join(' · ')}
      </dd></div>}
      {candidate.zoneFreedom&&<div><dt>Flatterzone freedom</dt><dd>
        {'+'.repeat(candidate.zoneFreedom)} · {ZONE_FREEDOM[candidate.zoneFreedom]*100} pp {options.zoneSlack?'soft allowance':'target adjustment'}
        {' · '}{+(options.zone*100).toFixed(1)}% effective / {+((candidate.referenceZone??options.zone)*100).toFixed(1)}% requested
      </dd></div>}
      {scoreBreakdown&&<div><dt>{refinement?'Refined cost':'Cost'} {candidate.score.toFixed(2)}</dt><dd>
        {(Object.keys(costLabels) as (keyof typeof costLabels)[]).map(key=>costLabels[key]+' '+scoreBreakdown[key].toFixed(2)).join(' · ')}
      </dd></div>}
      {refinement&&discounts?.length?<div><dt>Cost discounts</dt><dd>{discounts.join(', ')} · {Math.round(100*(1-1/refinementDivisor(refinement.stage)))}% lower</dd></div>:null}
      {freeHyphens&&<div><dt>Clean hyphen cost</dt><dd>0 · {options.maxHyphens===0?'Hyphenation blocked':'No consecutive hyphenation'}</dd></div>}
      {trackingFit&&<div><dt title="Estimated distance from the chosen line-end targets">Rhythm error</dt><dd>{trackingFit.before.toFixed(2)} → {trackingFit.after.toFixed(2)} pt
        {trackingFit.evenFallback?' · Even line endings where closer':''}</dd></div>}
    </dl>
    <details><summary>Search rules</summary>
      <dl>
        <div><dt>Rhythm reference</dt><dd>{options.anchorRhythm?'Column edges':options.rhythm==='natural'?'Neighboring lines':'Flatterzone targets and neighboring lines'}</dd></div>
        <div><dt>Fine-fit typography</dt><dd>{enabled.length&&options.fitTypography?(options.perLine?'Calculated per line':'Finer paragraph-wide samples'):'Off'}</dd></div>
        <div><dt>Rhythm tolerance</dt><dd>{Math.round(options.tolerance*1000)/10}%</dd></div>
        {options.rhythm!=='natural'&&<div><dt>Rhythm strength</dt><dd>{Math.round(options.strength*100)}%</dd></div>}
        <div><dt>Final line in rhythm</dt><dd>{options.includeFinal?'Yes':'No'}</dd></div>
        <div><dt>Preserve line count</dt><dd>{options.preserveLineCount?'Yes':'No'}</dd></div>
        <div><dt>Avoid rivers</dt><dd>{options.avoidRivers?'On':'Off'}</dd></div>
        <div><dt>Clarify paragraph breaks</dt><dd>{options.avoidShortEndings?'On':'Off'}</dd></div>
        <div><dt>Respect punctuation and word groups</dt><dd>{options.preferPunctuation?'On':'Off'}</dd></div>
      </dl>
    </details>
  </section>;
}
