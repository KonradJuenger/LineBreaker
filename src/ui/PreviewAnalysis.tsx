import {useEffect,useState,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import type {LayoutReport, LayoutIssue, LineFinding, LineReport} from '../core/layout-analysis';
import {issueCategory} from '../core/layout-analysis';
import type {LineMeasurement} from '../shared/types';
import {previewScale} from './specimen';

export const proofLabels:Record<LayoutIssue,string>={
  short:'Early break',cut:'Deep cut',ending:'Short final line',singleWord:'Single-word ending',paragraph:'Unclear paragraph break',
  punctuation:'Stranded punctuation',tip:'Short word at edge',group:'Possible separated word group',missedBreak:'Missed preferred break',
  hyphen:'Hyphenated break',hyphens:'Consecutive hyphens',nearbyHyphens:'Nearby hyphens',fragment:'Short fragment',repeated:'Repeated hyphen ending',exposedDivision:'Short division at edge',
  staircase:'Stair-step edge',even:'Repeated line lengths',bulge:'Bulging edge',rhythm:'Rhythm miss',
  gap:'Wide word space',texture:'Uneven word spacing',river:'Space river',
};
const proofDescriptions:Record<LayoutIssue,string>={
  short:'The line ends before the inner edge of the Flatterzone.',
  cut:'This line recedes sharply between two longer neighbors.',
  ending:'The final line fills very little of the column.',
  singleWord:'One word sits alone on the last line of the paragraph.',
  paragraph:'The last line gives a weak visual cue for the next paragraph.',
  punctuation:'A punctuation mark is separated from the text it belongs with.',
  tip:'A very short word protrudes at the end of the line.',
  group:'The break may separate text that belongs together.',
  missedBreak:'A break at this position fits the two affected lines at their current typography.',
  hyphen:'A word or compound continues across this line break.',
  hyphens:'Hyphens end several consecutive lines.',
  nearbyHyphens:'Just one line separates these hyphens. A deeper setback between them makes the pair stand out more.',
  fragment:'The break leaves a short word fragment on one side.',
  repeated:'Two consecutive hyphenated lines end with the same letters.',
  exposedDivision:'A short hyphenated fragment protrudes at the edge.',
  staircase:'Several line endings step in the same direction.',
  even:'Several consecutive lines end at nearly the same position.',
  bulge:'The edge swells outward and then returns.',
  rhythm:'This line misses its target length for the chosen rhythm.',
  gap:'The space between these words exceeds the wide-gap threshold.',
  texture:'Word spacing varies within the line or against the preceding line.',
  river:'Word spaces align across several lines to form a channel.',
};
export type ProofSelection={side:string;id:string;ranges:LineFinding['ranges']};
export interface ProofOptions {
  selection:ProofSelection|null;
  select:(selection:ProofSelection)=>void;
}
export const proofCategories=[...new Set(Object.values(issueCategory))];
function selected(finding:LineFinding,side:string,proof:ProofOptions){
  const selection=proof.selection;
  return !!selection&&(selection.side===side?selection.id===finding.id:
    finding.ranges.some(a=>selection.ranges.some(b=>a.begin<b.end&&a.end>b.begin)));
}

export function AnalysisMarks({analysis,lines,side,proof,baselineOffset=0,xOffset=0}:{analysis:LayoutReport;lines:LineMeasurement[];side:string;proof:ProofOptions;baselineOffset?:number;xOffset?:number}){
  const [hover,setHover]=useState<{id:string;side:string;x:number;y:number}|null>(null);
  const baseline=(index:number)=>baselineOffset+lines[index].y;
  const right=(index:number)=>xOffset+lines[index].x+lines[index].width;
  const entries=analysis.findings;
  const hovered=hover?.side===side?entries.find(finding=>finding.id===hover.id):undefined;
  const hoverVisible=Boolean(hovered);
  useEffect(()=>{
    if(!hoverVisible)return;
    const dismiss=()=>setHover(null);
    window.addEventListener('scroll',dismiss,true);
    window.addEventListener('resize',dismiss);
    return ()=>{
      window.removeEventListener('scroll',dismiss,true);
      window.removeEventListener('resize',dismiss);
    };
  },[hoverVisible]);
  const rivers=analysis.findings.filter(f=>f.issue==='river');
  const contour=analysis.lines.filter(l=>l.fit.available>0);
  const paragraphs=new Map<number,LineReport[]>();
  for(const row of contour)if(!row.final){
    const group=paragraphs.get(row.paragraph)??[];
    group.push(row);
    paragraphs.set(row.paragraph,group);
  }
  const lanes=new Map<number,number>();
  const top=(index:number)=>baseline(index)-Math.min(lines[index].height*.72,12);
  const boxHeight=(index:number)=>baseline(index)-top(index)+2.5;
  function project(index:number,point:number){
    const fit=analysis.lines[index].fit,rendered=lines[index];
    return xOffset+rendered.x+(point-fit.start)*(fit.width?rendered.width/fit.width:1);
  }
  return <><svg className="analysis-marks" aria-hidden="true">
    <g transform={'scale('+previewScale+')'}>
      {[...paragraphs].map(([paragraph,rows])=>{
        const points=rows.flatMap(({line})=>{
          const x=right(line),bottom=baseline(line);
          const top=bottom-lines[line].height*.55;
          return [x+','+top,x+','+bottom];
        });
        return <polyline key={paragraph} className="proof-contour" points={points.join(' ')}/>;
      })}
      {entries.map(finding=>{
        const {id,issue,line,from,to}=finding;
        const y=baseline(line),x=project(line,from),end=project(line,to);
        const highlighted=selected(finding,side,proof);
        const common={className:highlighted?'proof-selected':undefined,'data-issue':issue,'data-level':finding.severity,
          onPointerEnter:(event:PointerEvent<SVGGElement>)=>{
            if(event.pointerType!=='touch')setHover({id,side,x:event.clientX,y:event.clientY});
          },
          onPointerLeave:()=>setHover(null),
          onClick:()=>{setHover(null);proof.select({side,id,ranges:finding.ranges});}};
        if(issue==='river'){
          const path=analysis.rivers[rivers.indexOf(finding)];
          if(!path)return null;
          return <g key={id} {...common}>
            <polyline className="proof-river" points={path.map(g=>project(g.line,(g.left+g.right)/2)+','+(baseline(g.line)-lines[g.line].height*.3)).join(' ')}/>
            {path.map(g=><rect className="proof-window" key={g.line} x={project(g.line,g.left)} y={top(g.line)} width={project(g.line,g.right)-project(g.line,g.left)} height={boxHeight(g.line)}/>)}
          </g>;
        }
        if(issue==='singleWord'){
          const labelWidth=57,labelHeight=12;
          const measureEnd=project(line,analysis.lines[line].fit.start+analysis.lines[line].fit.available);
          const fits=end+labelWidth+7<=measureEnd;
          const labelX=fits?end+7:Math.max(x,end-labelWidth);
          const labelY=fits?top(line)+1:y+6;
          return <g key={id} {...common}>
            <rect className="proof-window proof-single" x={x-2} y={top(line)-1} width={end-x+4} height={boxHeight(line)+2}/>
            {fits?<line className="proof-wire" x1={end+2} x2={labelX} y1={labelY+labelHeight/2} y2={labelY+labelHeight/2}/>:
              <line className="proof-wire" x1={end-1} x2={end-1} y1={y+2.5} y2={labelY}/>}
            <rect className="proof-tag" x={labelX} y={labelY} width={labelWidth} height={labelHeight}/>
            <text className="proof-tag-label" x={labelX+5} y={labelY+8.5}>ONE WORD</text>
          </g>;
        }
        const range=['short','cut','rhythm','paragraph','gap','texture'].includes(issue);
        const edge=['even','staircase','bulge','nearbyHyphens'].includes(issue);
        return <g key={id} {...common}>
          {range ? <rect className="proof-window" x={Math.min(x,end)} y={top(line)} width={Math.max(2,Math.abs(end-x))} height={boxHeight(line)}/>
          : edge ? <>
            <polyline className="proof-wire" points={finding.lines.map(i=>(right(i)+5)+','+(baseline(i)-3)).join(' ')}/>
            {finding.lines.map(i=><rect key={i} className="proof-window" x={right(i)+2} y={baseline(i)-6} width={6} height={6}/>)}
          </> : finding.lines.map(i=>{
            const lane=lanes.get(i)??0;
            lanes.set(i,lane+1);
            const start=i===line?x:right(i)-7;
            const width=i===line?end-start:7;
            const offset=Math.min(lane,3)*1.25;
            return <rect key={i} className="proof-window" x={start-1} y={top(i)+offset} width={Math.max(3,width+2)} height={boxHeight(i)}/>;
          })}
        </g>;
      })}
      {proof.selection&&contour.filter(l=>proof.selection?.ranges.some(r=>r.begin<l.end&&r.end>l.begin))
        .map(l=><rect key={l.line} data-proof-line={l.line} className="proof-selection" x={right(l.line)+8} y={baseline(l.line)-5} width="6" height="6"/>)}
    </g>
  </svg>
  {hover&&hovered&&createPortal(
    <div role="tooltip" className="proof-tooltip" data-issue={hovered.issue}
      style={{left:Math.max(8,Math.min(hover.x+12,window.innerWidth-272)),
        ...(hover.y>window.innerHeight-112?{bottom:window.innerHeight-hover.y+12}:{top:hover.y+12})}}>
      <strong>{proofLabels[hovered.issue]}</strong>
      <small>Line {hovered.line+1} · {hovered.severity}</small>
      <p>{proofDescriptions[hovered.issue]}</p>
    </div>,document.body)}
  </>;
}

const readable=(key:string)=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/Pt$/,' (pt)').replace(/Em$/,' (em)');
type MetricValue=string|number|boolean|null;
type MetricRow=[string,MetricValue];
const renderValue=(value:MetricValue)=>typeof value==='number'?Number(value.toFixed(3)):typeof value==='boolean'?value?'Yes':'No':value??'—';
function Measurements({items}:{items:MetricRow[]}){
  return <dl>{items.map(([name,value])=><div key={name}><dt>{readable(name)}</dt><dd>{renderValue(value)}</dd></div>)}</dl>;
}

function measured(label:string,unit:string,evidence:LineReport['lastToken']['width']):MetricRow[]{
  return evidence.status==='measured'?[[label+' ('+unit+')',evidence.value],[label+' source',evidence.source]]:[[label,evidence.status]];
}

function typographyValue([min,max]:[number,number],factor=1){
  const low=Math.round(min*factor*100)/100,high=Math.round(max*factor*100)/100;
  return low===high?low:`${low} to ${high}`;
}

export function LineFacts({row,side}:{row:LineReport;side:string}){
  const {fit,edge,lastToken,division,spacing,paragraphSignal,typography}=row;
  const sections:{title:string;items:MetricRow[]}[]=[
    {title:'Fit',items:[
      ['fill %',fit.fill*100],['widthPt',fit.width],['availablePt',fit.available],['startPt',fit.start],
      ['endPt',fit.end],['unusedPt',fit.unused],['zone shortfallPt',fit.zoneShortfall],
      ['captured available measurePt',fit.available+fit.measureInset],['measure reductionPt',fit.measureInset],
      ['Flatterzone %',fit.zonePercent],['Flatterzone depthPt',fit.zoneDepth],
    ]},
    {title:'Contour',items:[
      ['previous changePt',edge.previous],['next changePt',edge.next],['cutPt',edge.cut],
      ['projectionPt',edge.projection],['flat run',edge.flatRun],['monotonic run',edge.monotonicRun],['turning point',edge.turningPoint],
    ]},
    {title:'Last token',items:[
      ['text',lastToken.text],['letters',lastToken.letters],
      ...measured('token width','pt',lastToken.width),...measured('gap before token','em',lastToken.gapBefore),
    ]},
    {title:'Break',items:[
      ['break kind',division.kind],['split word',division.word],['split offset',division.offset],
      ['letters before',division.before],['letters after',division.after],['hyphen streak',division.streak],['repeated ending',division.repeated],
    ]},
    {title:'Spacing',items:spacing.status==='measured'?[
      ['source',spacing.source],['median gapEm',spacing.value.medianEm],['gap spreadEm',spacing.value.spreadEm],
      ['change from previous lineEm',spacing.value.deltaEm],['longest river',spacing.value.longestRiver],
    ]:[['status',spacing.status]]},
    {title:'Paragraph',items:[
      ['paragraph',row.paragraph+1],['final line',row.final],
      ['distance from ragPt',paragraphSignal?.distanceFromRag??null],
      ['next indentPt',paragraphSignal?.nextIndent??null],['next baseline gapPt',paragraphSignal?.nextGap??null],
    ]},
    {title:'Typography',items:[
      ['tracking (‰)',typographyValue(typography.tracking)],['width scale (%)',typographyValue(typography.widthScale,100)],
    ]},
  ];
  return <div className="proof-detail">
    <strong>{side} · Line {row.line+1}</strong> <span>{fit.source} · {row.findings.length} findings</span>
    {sections.map(({title,items})=><section className="metric-group" key={title}>
      <h4>{title}</h4>
      <Measurements items={items}/>
    </section>)}
  </div>;
}

function ReportMetrics({report}:{report:LayoutReport}){
  const first=report.lines[0]?.fit;
  const inset=Math.max(0,...report.lines.map(line=>line.fit.measureInset));
  return <details className="report-metrics">
    <summary>Report metrics</summary>
    <p>{report.lines.length} lines · {report.rivers.length} recorded rivers · {renderValue(report.cost)} finding cost</p>
    {first&&<p>Flatterzone {renderValue(first.zonePercent)}% · {inset?('Measure reduction up to '+renderValue(inset)+' pt'):'Captured measure'}</p>}
    <table aria-label="Findings by category"><thead><tr><th>Category</th><th>Findings</th><th>Severe</th><th>Cost</th></tr></thead>
      <tbody>{proofCategories.map(category=>{
        const {count,severe,cost}=report.summary[category];
        return <tr key={category}><th scope="row">{category}</th><td>{count}</td><td>{severe}</td><td>{renderValue(cost)}</td></tr>;
      })}</tbody>
    </table>
    <table aria-label="Paragraph measurements"><thead><tr><th>Paragraph</th><th>Lines</th><th>Min fill %</th><th>Max fill %</th><th>Findings</th></tr></thead>
      <tbody>{report.paragraphs.map(p=><tr key={p.paragraph}>
        <th scope="row">{p.paragraph+1}</th><td>{p.lines}</td><td>{renderValue(p.minFill*100)}</td><td>{renderValue(p.maxFill*100)}</td><td>{p.findings}</td>
      </tr>)}</tbody>
    </table>
  </details>;
}

export function AnalysisNotes({analysis,side,proof}:{analysis:LayoutReport;side:string;proof:ProofOptions}){
  const findings=analysis.findings;
  const active=findings.find(f=>selected(f,side,proof));
  const unavailable=analysis.lines.filter(l=>l.spacing.status==='unavailable').length;
  return <section className="analysis-notes" aria-label="Typography findings">
    <div className="proof-list-heading"><h4>{side==='Original'?'Original':'Result'}</h4>
      <span>{findings.length} findings</span>
    </div>
    {unavailable>0&&<p>Spacing evidence unavailable on {unavailable} {unavailable===1?'line':'lines'}.</p>}
    {findings.length===0 ? <p>No issues flagged.</p> : <ul>
      {findings.map(finding=><li key={finding.id} data-issue={finding.issue} data-level={finding.severity}>
        <button type="button" aria-pressed={selected(finding,side,proof)} onClick={()=>{
          proof.select({side,id:finding.id,ranges:finding.ranges});
        }}><span className="proof-key" aria-hidden="true"/>{proofLabels[finding.issue]} <span className="proof-lines">L{finding.lines.map(i=>i+1).join(', ')}</span></button>
      </li>)}
    </ul>}
    {active&&<div className="proof-detail" aria-live="polite" data-issue={active.issue}>
      <strong>{proofLabels[active.issue]}</strong> <span>{active.severity} · {active.source}</span>
      <Measurements items={[...Object.entries(active.values),['Finding cost',active.cost]]}/>
    </div>}
    <ReportMetrics report={analysis}/>
  </section>;
}
