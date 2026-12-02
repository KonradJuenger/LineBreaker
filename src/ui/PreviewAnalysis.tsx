import type {Category, LayoutReport, LayoutIssue, LineFinding, LineReport} from '../core/layout-analysis';
import {issueCategory} from '../core/layout-analysis';
import type {LineMeasurement} from '../shared/types';

export const previewScale=1.25;
export const proofLabels:Record<LayoutIssue,string>={
  short:'Early break',cut:'Deep cut',ending:'Short final line',paragraph:'Unclear paragraph break',
  punctuation:'Stranded punctuation',tip:'Short word at edge',group:'Possible separated word group',
  hyphens:'Consecutive hyphens',fragment:'Short fragment',repeated:'Repeated hyphen ending',exposedDivision:'Short division at edge',
  staircase:'Stair-step edge',even:'Repeated line lengths',bulge:'Bulging edge',rhythm:'Rhythm miss',
  gap:'Wide word space',texture:'Uneven word spacing',river:'Space river',
};
export type ProofSelection={side:string;id:string;ranges:LineFinding['ranges']};
export interface ProofOptions {
  categories:Category[];
  severity:'all'|LineFinding['severity'];
  selection:ProofSelection|null;
  select:(selection:ProofSelection)=>void;
}
export const proofCategories=[...new Set(Object.values(issueCategory))];
const severityRank={note:0,warning:1,severe:2};
function shown(finding:LineFinding,proof:ProofOptions){
  return proof.categories.includes(issueCategory[finding.issue])&&
    (proof.severity==='all'||severityRank[finding.severity]>=severityRank[proof.severity]);
}
function selected(finding:LineFinding,side:string,proof:ProofOptions){
  const selection=proof.selection;
  return !!selection&&(selection.side===side?selection.id===finding.id:
    finding.ranges.some(a=>selection.ranges.some(b=>a.begin<b.end&&a.end>b.begin)));
}

export function AnalysisMarks({analysis,lines,side,proof,baselineOffset=0,xOffset=0}:{analysis:LayoutReport;lines:LineMeasurement[];side:string;proof:ProofOptions;baselineOffset?:number;xOffset?:number}){
  const baseline=(index:number)=>baselineOffset+lines[index].y;
  const right=(index:number)=>xOffset+lines[index].x+lines[index].width;
  const marker=(finding:LineFinding)=>proof.select({side,id:finding.id,ranges:finding.ranges});
  const entries=analysis.findings.filter(f=>shown(f,proof));
  const rivers=analysis.findings.filter(f=>f.issue==='river');
  const contour=analysis.lines.filter(l=>l.fit.available>0);
  const paragraphs=new Map<number,LineReport[]>();
  for(const row of contour)if(!row.final){
    const group=paragraphs.get(row.paragraph)??[];
    group.push(row);
    paragraphs.set(row.paragraph,group);
  }
  const lanes=new Map<number,number>();
  const rangeLanes=new Map<number,number>();
  function project(index:number,point:number){
    const fit=analysis.lines[index].fit,rendered=lines[index];
    return xOffset+rendered.x+(point-fit.start)*(fit.width?rendered.width/fit.width:1);
  }
  return <svg className="analysis-marks" aria-hidden="true">
    <g transform={'scale('+previewScale+')'}>
      {proof.categories.includes('Contour')&&[...paragraphs].map(([paragraph,rows])=>
        <polyline key={paragraph} className="proof-contour" points={rows.map(l=>right(l.line)+','+baseline(l.line)).join(' ')}/>)}
      {entries.map(finding=>{
        const {id,issue,line,from,to}=finding;
        const y=baseline(line),x=project(line,from),end=project(line,to);
        const highlighted=selected(finding,side,proof);
        const common={className:highlighted?'proof-selected':undefined,'data-issue':issue,onClick:()=>marker(finding)};
        if(issue==='river'){
          const path=analysis.rivers[rivers.indexOf(finding)];
          if(!path)return null;
          return <g key={id} {...common}><title>{proofLabels[issue]}</title>
            <polyline className="proof-river" points={path.map(g=>project(g.line,(g.left+g.right)/2)+','+(baseline(g.line)-lines[g.line].height*.3)).join(' ')}/>
            {path.map(g=><rect className="proof-gap" key={g.line} x={project(g.line,g.left)} y={baseline(g.line)-lines[g.line].height*.78} width={project(g.line,g.right)-project(g.line,g.left)} height={lines[g.line].height}/>)}
          </g>;
        }
        const range=['short','cut','rhythm','paragraph','gap'].includes(issue);
        const edge=['even','staircase','bulge'].includes(issue);
        const title=proofLabels[issue]+' · line '+(line+1);
        const rangeLane=rangeLanes.get(line)??0;
        if(range)rangeLanes.set(line,rangeLane+1);
        return <g key={id} {...common}>
          <title>{title}</title>
          {range ? <>
            {rangeLane===0&&<rect className="proof-shortfall" x={Math.min(x,end)} y={y-lines[line].height*.78} width={Math.max(1,Math.abs(end-x))} height={lines[line].height*.82}/>}
            <path className="proof-range" d={'M'+x+' '+(y-3+Math.min(rangeLane,3)*1.6)+'v4h'+(end-x)+'v-4'}/>
          </> : edge ? <>
            <polyline className="proof-range" points={finding.lines.map(i=>(right(i)+4)+','+baseline(i)).join(' ')}/>
            {finding.lines.map(i=><circle key={i} className="proof-edge" cx={right(i)+4} cy={baseline(i)} r="1.8"/>)}
          </> : finding.lines.map(i=>{
            const lane=lanes.get(i)??0;
            lanes.set(i,lane+1);
            const markY=baseline(i)+1.7+Math.min(lane,3)*1.3;
            return <line key={i} className={issue==='hyphens'||issue==='repeated'?'proof-hyphen':'proof-underline'}
              x1={i===line?x:right(i)-6} x2={i===line?Math.max(end,x+1):right(i)} y1={markY} y2={markY}/>;
          })}
        </g>;
      })}
      {proof.selection&&contour.filter(l=>proof.selection?.ranges.some(r=>r.begin<l.end&&r.end>l.begin))
        .map(l=><circle key={l.line} data-proof-line={l.line} className="proof-selection" cx={right(l.line)+8} cy={baseline(l.line)} r="3"/>)}
    </g>
  </svg>;
}

const readable=(key:string)=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/Pt$/,' (pt)').replace(/Em$/,' (em)');
const renderValue=(value:string|number|null)=>typeof value==='number'?Number(value.toFixed(3)):value??'—';
function Measurements({items}:{items:[string,string|number|null][]}){
  return <dl>{items.map(([name,value])=><div key={name}><dt>{readable(name)}</dt><dd>{renderValue(value)}</dd></div>)}</dl>;
}
export function LineFacts({row}:{row:LineReport}){
  const spacing=row.spacing;
  return <div className="proof-detail">
    <strong>Line {row.line+1}</strong> <span>{row.fit.source}</span>
    <Measurements items={[
      ['fill %',row.fit.fill*100],['endPt',row.fit.end],['unusedPt',row.fit.unused],['zone shortfallPt',row.fit.zoneShortfall],
      ['previous changePt',row.edge.previous],['next changePt',row.edge.next],['cutPt',row.edge.cut],['projectionPt',row.edge.projection],
      ['flat run',row.edge.flatRun],['monotonic run',row.edge.monotonicRun],['last token',row.lastToken.text],
      ['break kind',row.division.kind],['split word',row.division.word],['letters before',row.division.before],['letters after',row.division.after],
      ['hyphen streak',row.division.streak],['tracking',row.adjustment.tracking],['width scale %',row.adjustment.widthScale*100],
      ['font size scale %',row.adjustment.fontScale*100],['spacing',spacing.status==='measured'?spacing.source:spacing.status],
      ...(spacing.status==='measured'?[['median gapEm',spacing.value.medianEm],['gap spreadEm',spacing.value.spreadEm],['longest river',spacing.value.longestRiver]] as [string,number][]:[]),
    ]}/>
  </div>;
}
export function AnalysisNotes({analysis,side,proof}:{analysis:LayoutReport;side:string;proof:ProofOptions}){
  const findings=analysis.findings.filter(f=>shown(f,proof));
  const active=findings.find(f=>selected(f,side,proof));
  const unavailable=analysis.lines.filter(l=>l.spacing.status==='unavailable').length;
  return <section className="analysis-notes" aria-label="Typography findings">
    <div className="proof-counts">{proofCategories.map(category=><span key={category}>{category} <b>{analysis.summary[category].count}</b></span>)}</div>
    {unavailable>0&&<p>Spacing evidence unavailable on {unavailable} {unavailable===1?'line':'lines'}.</p>}
    {findings.length===0 ? <p>{analysis.findings.length?'No findings match the filters.':'No issues flagged.'}</p> : <ul>
      {findings.map(finding=><li key={finding.id} data-issue={finding.issue}>
        <button type="button" aria-pressed={selected(finding,side,proof)} onClick={()=>{
          proof.select({side,id:finding.id,ranges:finding.ranges});
        }}><span className="proof-key" aria-hidden="true"/>{proofLabels[finding.issue]} <span className="proof-lines">L{finding.lines.map(i=>i+1).join(', ')}</span></button>
      </li>)}
    </ul>}
    {active&&<div className="proof-detail" aria-live="polite">
      <strong>{proofLabels[active.issue]}</strong> <span>{active.severity} · {active.source}</span>
      <Measurements items={Object.entries(active.values)}/>
    </div>}
  </section>;
}
