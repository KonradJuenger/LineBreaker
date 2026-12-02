import type {DocumentSnapshot, GeometrySource, LineMeasurement, OptimizerOptions} from '../shared/types';
import {METRIC_PROFILE, type MetricProfile} from './metric-profile';
import {analyzeRivers, strandedAtEnd, strandedAtStart, type RiverPoint} from './typography';
import {advanceRhythm,initialRhythmCosts,rhythmReading,rhythmResidual} from './rhythm';

export const issueCategory = {
  short:'Contour', cut:'Contour', staircase:'Contour', even:'Contour', bulge:'Contour', rhythm:'Contour',
  ending:'Paragraphs', singleWord:'Paragraphs', paragraph:'Paragraphs', punctuation:'Word groups', tip:'Word groups', group:'Word groups',
  hyphen:'Hyphenation', hyphens:'Hyphenation', fragment:'Hyphenation', repeated:'Hyphenation', exposedDivision:'Hyphenation',
  gap:'Spacing', texture:'Spacing', river:'Spacing',
} as const;
export type LayoutIssue = keyof typeof issueCategory;
export type Category = typeof issueCategory[LayoutIssue];
type Range = {begin:number;end:number};
export interface LineFinding {
  id:string;
  issue:LayoutIssue;
  line:number;
  lines:number[];
  ranges:Range[];
  from:number;
  to:number;
  severity:'note'|'warning'|'severe';
  values:Record<string,number|string>;
  source:GeometrySource|'source text';
  cost:number;
}
type Evidence<T> = {status:'measured';value:T;source:GeometrySource} | {status:'unavailable'|'not applicable'};
export interface LineReport extends Range {
  line:number; paragraph:number; final:boolean;
  fit:{width:number; available:number; fill:number; start:number; end:number; unused:number; zoneShortfall:number; source:GeometrySource};
  edge:{previous:number|null; next:number|null; cut:number; projection:number; flatRun:number; monotonicRun:number; turningPoint:boolean};
  lastToken:{text:string; letters:number; width:Evidence<number>; gapBefore:Evidence<number>};
  division:{kind:NonNullable<LineMeasurement['breakKind']>; word:string|null; offset:number|null; before:number|null; after:number|null; streak:number; repeated:boolean};
  spacing:Evidence<{medianEm:number; spreadEm:number; deltaEm:number|null; longestRiver:number}>;
  paragraphSignal:{distanceFromRag:number; nextIndent:number|null; nextGap:number|null}|null;
  adjustment:{tracking:number; widthScale:number};
  findings:string[];
}
export interface LayoutReport {
  profile:string;
  lines:LineReport[];
  findings:LineFinding[];
  rivers:RiverPoint[][];
  summary:Record<Category,{count:number;severe:number;cost:number}>;
  paragraphs:{paragraph:number;lines:number;minFill:number;maxFill:number;findings:number}[];
  cost:number;
}
type Context = Partial<Pick<DocumentSnapshot,'text'|'paragraphs'|'glyphs'|'frame'>>;
const letters=(text:string)=>[...text.normalize('NFC').matchAll(/\p{L}/gu)].length;
const edge=(line:LineMeasurement)=>line.x+line.width;
const median=(values:number[])=>{
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
};

export function edgeRelation(previous:LineMeasurement,middle:LineMeasurement,next:LineMeasurement,measure:number,profile=METRIC_PROFILE){
  const first=(edge(middle)-edge(previous))/measure, second=(edge(next)-edge(middle))/measure;
  return {first,second,cut:Math.max(0,Math.min(-first,second)),projection:Math.max(0,Math.min(first,-second)),
    flat:Math.max(Math.abs(first),Math.abs(second),Math.abs(first+second))<profile.nearEdge,
    step:Math.abs(first)>=profile.nearEdge&&Math.abs(second)>=profile.nearEdge&&first*second>0,
    turn:first*second<0};
}

function division(line:LineMeasurement, text:string|undefined, options:OptimizerOptions):LineReport['division']{
  const literal=/[-‐‑]$/u.test(line.text);
  const kind=line.breakKind??(line.hyphen?'native division':line.final?'paragraph':literal?'literal hyphen':'space');
  const fragment=/[\p{L}\p{M}\u00ad]/u;
  let start=line.end,end=line.next;
  if(line.hyphen&&text){
    while(start>0&&fragment.test(text[start-1]))start--;
    while(end<text.length&&fragment.test(text[end]))end++;
  }
  const beforePart=text?.slice(start,line.end).replaceAll('\u00ad','');
  const afterPart=text?.slice(line.next,end).replaceAll('\u00ad','');
  const word=beforePart&&afterPart?beforePart+afterPart:null;
  const offset=beforePart&&word?letters(beforePart):null;
  const approved=word&&options.exceptions[word]?.split('|').slice(0,-1).some((_,i,arr)=>letters(arr.slice(0,i+1).join(''))===offset);
  return {kind:approved?'approved':kind,word,offset,before:offset,after:afterPart&&word?letters(afterPart):null,streak:0,repeated:false};
}

export function analyzeLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:Range,context:Context={},profile:MetricProfile=METRIC_PROFILE):LayoutReport{
  const findings:LineFinding[]=[],rivers:RiverPoint[][]=[];
  analyzeRivers(lines,selection,rivers);
  const riverDepth=new Map<number,number>();
  for(const path of rivers)for(const item of path)riverDepth.set(item.line,Math.max(riverDepth.get(item.line)??0,path.length));
  const inside=(i:number)=>lines[i].begin>=selection.begin&&lines[i].begin<selection.end;
  const summaries=Object.fromEntries([...new Set(Object.values(issueCategory))].map(key=>[key,{count:0,severe:0,cost:0}])) as LayoutReport['summary'];
  const reports:LineReport[]=[];
  const paragraphs:LayoutReport['paragraphs']=[];
  function add(issue:LayoutIssue,index:number,from:number,to:number,values:LineFinding['values'],cost:number,severity:LineFinding['severity']='warning',rows=[index],source:LineFinding['source']=lines[index].geometrySource??'shaped estimate'){
    const active=rows.filter(inside);
    if(!active.length)return;
    const id=issue+'-'+lines[index].begin+'-'+findings.length;
    const ranges=active.map(i=>({begin:lines[i].begin,end:lines[i].end}));
    const entry={id,issue,line:active.includes(index)?index:active[0],lines:active,ranges,from,to,severity,values,cost,source};
    findings.push(entry);
    const summary=summaries[issueCategory[issue]];
    summary.count++;summary.cost+=cost;if(severity==='severe')summary.severe++;
  }

  for(let start=0;start<lines.length;){
    let end=start+1;
    while(end<lines.length&&lines[end].paragraph===lines[start].paragraph)end++;
    const style=context.paragraphs?.[lines[start].paragraph];
    const measure=Math.max(1,style&&context.frame?context.frame.width-style.left-style.right:Math.max(...lines.slice(start,end).map(l=>l.available)));
    const paragraph=lines.slice(start,end);
    const finalAt=(i:number)=>lines[i].breakKind==='forced'?false:lines[i].final;
    const eligible=(i:number)=>i>=start&&i<end&&(options.includeFinal||!finalAt(i));
    const rhythm=options.rhythm!=='natural'||options.anchorRhythm
      ?rhythmReading(paragraph.reduce((costs,line,index)=>advanceRhythm(costs,line,paragraph[index-1],index,options),initialRhythmCosts),options)
      :undefined;
    let streak=0,flatStart=start,stepStart=start,stepDirection=0,lastEnding='',hyphenStart=-1;
    const run=(issue:'even'|'staircase',first:number,last:number)=>{
      if(last-first<2)return;
      const rows=Array.from({length:last-first+1},(_,i)=>first+i);
      const positions=rows.map(i=>edge(lines[i]));
      const span=Math.max(...positions)-Math.min(...positions);
      for(const row of rows)if(reports[row])reports[row].edge[issue==='even'?'flatRun':'monotonicRun']=rows.length;
      const shortEven=issue==='even'&&rows.every(i=>lines[i].width/lines[i].available<=.96);
      const cost=options.rhythm==='natural'&&!shortEven?(issue==='even'?profile.weights.flat:profile.weights.stair)*(rows.length-2):0;
      add(issue,first,edge(lines[first]),edge(lines[first]),{lines:rows.length,spanPt:span},cost,'note',rows);
    };
    const countBefore=findings.length;
    for(let i=start;i<end;i++){
      const line=lines[i],prev=lines[i-1],next=lines[i+1];
      const width=line.width,fill=line.available>0?width/line.available:0,right=edge(line);
      const token=line.text.match(/\S+$/u)?.[0]??'', tokenLetters=letters(token);
      const geometrySource=line.geometrySource??'shaped estimate',gapSource=line.gapSource??geometrySource;
      const kind=division(line,context.text,options);
      const actualHyphen=line.hyphen||kind.kind==='literal hyphen';
      streak=actualHyphen?streak+1:0;
      const visibleEnding=actualHyphen?(token.match(/[\p{L}\p{M}]+(?=[-‐‑]?$)/u)?.[0]??'').normalize('NFC').toLowerCase():'';
      const repeated=Boolean(visibleEnding&&lastEnding===visibleEnding);
      lastEnding=visibleEnding;
      const em=context.glyphs?.find(g=>g.begin<=Math.max(line.begin,line.end-1)&&g.end>Math.max(line.begin,line.end-1))?.size??0;
      const gaps=line.wordGaps;
      const gapValues=gaps?.map(g=>(g.right-g.left)/em);
      const lastGap=gaps?.at(-1);
      const tokenGap=lastGap&&em>0?{status:'measured' as const,value:(lastGap.right-lastGap.left)/em,source:gapSource}: {status:'unavailable' as const};
      const hasPrev=eligible(i-1),hasNext=eligible(i+1);
      const relation=hasPrev&&hasNext&&eligible(i)?edgeRelation(prev,line,next,measure,profile):null;
      const band=measure*options.zone;
      const measureEnd=line.x+line.available;
      const rg=measureEnd-band;
      const previousReport=i>start?reports[i-1]:undefined;
      const final=finalAt(i);
      const nextStyle=next&&next.paragraph!==line.paragraph?context.paragraphs?.[next.paragraph]:undefined;
      const spacing:LineReport['spacing']=!gaps||!em?{status:'unavailable'}:!gapValues?.length?{status:'not applicable'}:{
        status:'measured',source:gapSource,value:{
          medianEm:median(gapValues),spreadEm:Math.max(...gapValues)-Math.min(...gapValues),
          deltaEm:previousReport?.spacing.status==='measured'?median(gapValues)-previousReport.spacing.value.medianEm:null,
          longestRiver:riverDepth.get(i)??0,
        },
      };
      const report:LineReport={
        line:i,begin:line.begin,end:line.end,paragraph:line.paragraph,final,
        fit:{width,available:line.available,fill,start:line.x,end:right,unused:line.available-width,zoneShortfall:Math.max(0,rg-right),source:geometrySource},
        edge:{previous:hasPrev?right-edge(prev):null,next:hasNext?edge(next)-right:null,cut:(relation?.cut??0)*measure,projection:(relation?.projection??0)*measure,flatRun:0,monotonicRun:0,turningPoint:relation?.turn??false},
        lastToken:{text:token,letters:tokenLetters,width:token&&token===line.text.trim()?{status:'measured',value:width,source:geometrySource}
          :lastGap?{status:'measured',value:width-lastGap.right,source:gapSource}:{status:'unavailable'},gapBefore:tokenGap},
        division:{...kind,streak,repeated},spacing,
        paragraphSignal:final?{distanceFromRag:rg-right,nextIndent:nextStyle?.first??null,nextGap:next&&next.paragraph!==line.paragraph?next.y-line.y:null}:null,
        adjustment:{tracking:line.tracking,widthScale:line.widthScale},findings:[],
      };
      reports.push(report);
      if(actualHyphen)add('hyphen',i,right-5,right,{kind:kind.kind,word:kind.word??token},profile.weights.hyphen,'note',[i],'source text');
      if(streak===1)hyphenStart=i;
      if(hyphenStart>=0&&(!streak||i===end-1)){
        const last=streak?i:i-1;
        if(last>hyphenStart)add('hyphens',hyphenStart,edge(lines[hyphenStart])-6,edge(lines[hyphenStart]),{lines:last-hyphenStart+1},0,'warning',Array.from({length:last-hyphenStart+1},(_,j)=>hyphenStart+j),'source text');
        hyphenStart=-1;
      }
      if(repeated)add('repeated',i,right-6,right,{ending:visibleEnding},profile.weights.repeated,'warning',[i-1,i],'source text');
      if(kind.before!==null&&kind.after!==null){
        const minimum=Math.min(kind.before,kind.after);
        if(minimum<profile.preferredFragment&&kind.kind!=='approved')add('fragment',i,right-6,right,{before:kind.before,after:kind.after,word:kind.word??''},minimum===1?profile.weights.singleLetter:profile.weights.shortFragment*(profile.preferredFragment-minimum),minimum===1?'severe':'note',[i],'source text');
        if(minimum<profile.preferredFragment&&(relation?.projection??0)>=profile.exposedEdge)
          add('exposedDivision',i,right-6,right,{before:kind.before,after:kind.after,projectionPt:report.edge.projection,thresholdPt:measure*profile.exposedEdge},profile.weights.tip);
      }
      if(i>start&&strandedAtStart.test(line.text))add('punctuation',i,line.x,line.x+6,{text:line.text[0]},0,'warning',[i],'source text');
      if(!final&&strandedAtEnd.test(line.text))add('punctuation',i,right-6,right,{text:line.text.at(-1)??''},0,'warning',[i],'source text');
      if(next&&next.paragraph===line.paragraph&&!final&&(/(?:\b(?:Dr|Prof|Mr|Mrs|Ms|St|[A-Z])\.|\b(?:von|van|de))$/u.test(line.text)&&/^\p{Lu}/u.test(next.text)||/^(?:Ph\.D\.|M\.\s*A\.)/u.test(next.text))){
        add('group',i,right-6,right,{left:token,right:next.text.split(/\s/u)[0]},0,'note',[i,i+1],'source text');
      }
      if(next&&next.paragraph===line.paragraph&&!final&&/[A-Z]{1,4}[-‐]$/u.test(token)&&/^\d/u.test(next.text)){
        add('group',i,right-6,right,{identifier:token+next.text.split(/\s/u)[0]},3,'warning',[i,i+1],'source text');
      }
      if(!final&&tokenLetters>0&&tokenLetters<=2&&(relation?.projection??0)>=profile.exposedEdge){
        const tokenWidth=report.lastToken.width.status==='measured'?report.lastToken.width.value:6;
        add('tip',i,right-tokenWidth,right,{letters:tokenLetters,projectionPt:report.edge.projection,thresholdPt:profile.exposedEdge*measure,gapEm:tokenGap.status==='measured'?tokenGap.value:'unavailable',token},
          profile.weights.tip*(1+(relation?.projection??0)+(tokenGap.status==='measured'?Math.max(0,tokenGap.value-profile.wideGapEm):0)));
      }
      if(spacing.status==='measured'&&gapValues){
        for(const [j,gap] of (gaps??[]).entries())if(gapValues[j]>profile.wideGapEm)
          add('gap',i,line.x+gap.left,line.x+gap.right,{widthEm:gapValues[j],thresholdEm:profile.wideGapEm},profile.weights.gap*(gapValues[j]-profile.wideGapEm),'warning',[i],gapSource);
        if(spacing.value.spreadEm>profile.gapSpreadEm||Math.abs(spacing.value.deltaEm??0)>profile.gapSpreadEm)
          add('texture',i,line.x,right,{spreadEm:spacing.value.spreadEm,deltaEm:spacing.value.deltaEm??'unavailable'},profile.weights.gap*Math.max(0,Math.max(spacing.value.spreadEm,Math.abs(spacing.value.deltaEm??0))-profile.gapSpreadEm),'note',[i],gapSource);
      }
      if(final&&i>start&&tokenLetters>0&&token===line.text.trim())
        add('singleWord',i,line.x,right,{word:token,fill},0);
      if(final&&nextStyle&&Math.abs(nextStyle.first)<.1&&(style?.after??0)+nextStyle.before<.1&&rg-right<measure*profile.paragraphCue){
        add('paragraph',i,right,Math.max(right,rg),{clearancePt:rg-right,targetPt:measure*profile.paragraphCue},options.avoidShortEndings?profile.weights.paragraph:0);
      }else if(final&&!context.paragraphs&&i>start&&fill<.35) add('ending',i,line.x,right,{fill},0,'note');
      if(eligible(i)){
        const allowance=options.rhythm==='natural'?Math.min(options.zone,.12):options.zone;
        const cut=Math.max(0,(relation?.cut??0)-allowance-options.tolerance);
        if(cut>0)add('cut',i,right,right+cut*measure,{depthPt:report.edge.cut,excessPt:cut*measure},0);
        if(report.fit.zoneShortfall>measure*Math.max(profile.nearEdge,options.tolerance))
          add('short',i,right,rg,{shortfallPt:report.fit.zoneShortfall},0);
        if(rhythm&&options.strength>0){
          const residual=rhythmResidual(line,i>start?prev:undefined,i-start,options,rhythm);
          const threshold=options.anchorRhythm ? .005 : rhythm==='even'?Math.min(options.tolerance,.005):Math.max(profile.nearEdge,options.tolerance);
          if(residual&&Math.abs(residual.error)/residual.measure>threshold){
            add('rhythm',i,right,line.x+residual.target,{targetPt:residual.target,errorPt:residual.error,
              reference:options.anchorRhythm?'column edge':rhythm==='even'?'even rhythm':'previous line'},0,'note');
          }
        }
      }
      if(!eligible(i)){run('even',flatStart,i-1);run('staircase',stepStart,i-1);flatStart=stepStart=i+1;stepDirection=0;continue;}
      if(i>start){
        const delta=(right-edge(prev))/measure;
        if(Math.abs(delta)>=profile.nearEdge||Math.abs(right-edge(lines[flatStart]))>=measure*profile.nearEdge){run('even',flatStart,i-1);flatStart=i;}
        const direction=Math.abs(delta)>=profile.nearEdge?Math.sign(delta):0;
        if(!direction||direction!==stepDirection){
          run('staircase',stepStart,i-1);
          stepStart=direction?i-1:i;
          stepDirection=direction;
        }
      }
    }
    run('even',flatStart,end-1);run('staircase',stepStart,end-1);
    const body=paragraph.filter((_,i)=>eligible(start+i));
    for(let i=2;i<body.length-2;i++){
      const local=body.slice(i-2,i+3).map(edge);
      if(local[0]<local[1]&&local[1]<local[2]&&local[2]>local[3]&&local[3]>local[4]&&
        local[2]-Math.max(local[0],local[4])>=measure*profile.exposedEdge)
        add('bulge',start+i,local[2],local[2],{projectionPt:local[2]-Math.max(local[0],local[4])},profile.weights.bulge,'warning',[start+i-2,start+i-1,start+i,start+i+1,start+i+2]);
    }
    const fills=reports.slice(start,end).filter(r=>inside(r.line)).map(r=>r.fit.fill);
    if(fills.length)paragraphs.push({paragraph:lines[start].paragraph,lines:fills.length,minFill:Math.min(...fills),maxFill:Math.max(...fills),findings:findings.length-countBefore});
    start=end;
  }
  for(const path of rivers){
    const first=path[0],last=path.at(-1)!;
    add('river',first.line,first.left,first.right,{lines:path.length,driftPt:(last.left+last.right-first.left-first.right)/2,overlapPt:Math.max(0,Math.min(...path.map(p=>p.right))-Math.max(...path.map(p=>p.left)))},options.avoidRivers?path.length*.35:0,'warning',path.map(p=>p.line),lines[first.line].gapSource??lines[first.line].geometrySource);
    const summary=paragraphs.find(p=>p.paragraph===lines[first.line].paragraph);
    if(summary)summary.findings++;
  }
  for(const finding of findings)for(const i of finding.lines)reports[i].findings.push(finding.id);
  return {profile:profile.id,lines:reports,findings,rivers,summary:summaries,paragraphs,cost:findings.reduce((sum,f)=>sum+f.cost,0)};
}
