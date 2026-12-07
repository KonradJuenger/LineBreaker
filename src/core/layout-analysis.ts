import type {GeometrySource, LineMeasurement, OptimizerOptions} from '../shared/types';
import {METRIC_PROFILE, type MetricProfile} from './metric-profile';
import {analyzeRivers, bulgeProjection, describeDivision, divisionCost, divisionEnding, edge, edgeRelation, fragmentCost, isSingleWord, letters, nearbyHyphenCost, paragraphCue, riverStepCost, shortEndingRatio, strandedAtEnd, strandedAtStart, wordGroupCost, type RiverPoint, type TypographyContext} from './typography';
import {advanceRhythm,initialRhythmCosts,rhythmReading,rhythmResidual,target,type RhythmReading} from './rhythm';
import {breakHints,missedBreaks} from './break-awareness';
import type {Measure} from './search';

export const issueCategory = {
  short:'Contour', cut:'Contour', staircase:'Contour', even:'Contour', bulge:'Contour', rhythm:'Contour',
  ending:'Paragraphs', singleWord:'Paragraphs', paragraph:'Paragraphs', punctuation:'Word groups', tip:'Word groups', group:'Word groups', missedBreak:'Word groups',
  hyphen:'Hyphenation', hyphens:'Hyphenation', nearbyHyphens:'Hyphenation', fragment:'Hyphenation', repeated:'Hyphenation', exposedDivision:'Hyphenation',
  gap:'Spacing', texture:'Spacing', river:'Spacing',
} as const;
export type LayoutIssue = keyof typeof issueCategory;
export type Category = typeof issueCategory[LayoutIssue];
type Range = {begin:number;end:number};
type ValueRange = [min:number,max:number];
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
  typography:{tracking:ValueRange; widthScale:ValueRange};
  findings:string[];
}
export interface LayoutReport {
  profile:string;
  lines:LineReport[];
  findings:LineFinding[];
  rivers:RiverPoint[][];
  summary:Record<Category,{count:number;severe:number;cost:number}>;
  paragraphs:{paragraph:number;lines:number;minFill:number;maxFill:number;findings:number;rhythm?:RhythmReading}[];
  cost:number;
}
const median=(values:number[])=>{
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
};

/** Use the same additive tracking and multiplicative width scale as Affinity's Apply. */
function lineTypography(line:LineMeasurement,context:TypographyContext):LineReport['typography']{
  let minTracking=Infinity,maxTracking=-Infinity,minScale=Infinity,maxScale=-Infinity;
  for(const glyph of context.glyphs??[]){
    if(glyph.begin>=line.end)break;
    if(glyph.end<=line.begin)continue;
    const text=context.text?.slice(Math.max(line.begin,glyph.begin),Math.min(line.end,glyph.end));
    if(text&&!text.replaceAll('\u00ad',''))continue;
    const tracking=(glyph.tracking??0)+line.tracking;
    const scale=(glyph.scaleX??1)*line.widthScale;
    minTracking=Math.min(minTracking,tracking);
    maxTracking=Math.max(maxTracking,tracking);
    minScale=Math.min(minScale,scale);
    maxScale=Math.max(maxScale,scale);
  }
  return minTracking===Infinity
    ?{tracking:[line.tracking,line.tracking],widthScale:[line.widthScale,line.widthScale]}
    :{tracking:[minTracking,maxTracking],widthScale:[minScale,maxScale]};
}

export function analyzeLayout(lines:LineMeasurement[],options:OptimizerOptions,selection:Range,context:TypographyContext={},profile:MetricProfile=METRIC_PROFILE,measureWidth?:Measure):LayoutReport{
  const hints=breakHints(context,options.language);
  const findings:LineFinding[]=[],rivers:RiverPoint[][]=[];
  analyzeRivers(lines,selection,rivers,profile);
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
      ?rhythmReading(paragraph.reduce((costs,line,index)=>advanceRhythm(costs,line,paragraph[index-1],index,options,profile),initialRhythmCosts),options)
      :undefined;
    let streak=0,flatStart=start,stepStart=start,stepDirection=0,lastEnding:string|null=null,hyphenStart=-1;
    const run=(issue:'even'|'staircase',first:number,last:number)=>{
      if(last-first<2)return;
      const rows=Array.from({length:last-first+1},(_,i)=>first+i);
      const positions=rows.map(i=>edge(lines[i]));
      const span=Math.max(...positions)-Math.min(...positions);
      for(const row of rows)if(reports[row])reports[row].edge[issue==='even'?'flatRun':'monotonicRun']=rows.length;
      let cost=0;
      if(options.rhythm==='natural'&&!options.anchorRhythm){
        for(let i=first+2;i<=last;i++){
          const a=lines[i-2],b=lines[i-1],c=lines[i];
          const relation=edgeRelation(a,b,c,profile);
          if(issue==='staircase'&&relation.step)cost+=profile.weights.stair;
          if(issue==='even'&&relation.flat&&[a,b,c].every(line=>line.width/line.available>profile.flatFill))cost+=profile.weights.flat;
        }
      }
      add(issue,first,edge(lines[first]),edge(lines[first]),{lines:rows.length,spanPt:span},cost,'note',rows);
    };
    const countBefore=findings.length;
    for(let i=start;i<end;i++){
      const line=lines[i],prev=lines[i-1],next=lines[i+1];
      const width=line.width,fill=line.available>0?width/line.available:0,right=edge(line);
      const token=line.text.match(/\S+$/u)?.[0]??'', tokenLetters=letters(token);
      const geometrySource=line.geometrySource??'shaped estimate',gapSource=line.gapSource??geometrySource;
      const kind=describeDivision(line,context.text,options);
      const visibleEnding=divisionEnding(line);
      const actualHyphen=visibleEnding!==null;
      streak=actualHyphen?streak+1:0;
      const repeated=!!visibleEnding&&lastEnding===visibleEnding;
      lastEnding=visibleEnding;
      const em=context.glyphs?.find(g=>g.begin<=Math.max(line.begin,line.end-1)&&g.end>Math.max(line.begin,line.end-1))?.size??0;
      const gaps=line.wordGaps;
      const gapValues=gaps?.map(g=>(g.right-g.left)/em);
      const lastGap=gaps?.at(-1);
      const tokenGap=lastGap&&em>0?{status:'measured' as const,value:(lastGap.right-lastGap.left)/em,source:gapSource}: {status:'unavailable' as const};
      const hasPrev=eligible(i-1),hasNext=eligible(i+1);
      const relation=hasPrev&&hasNext&&eligible(i)?edgeRelation(prev,line,next,profile):null;
      const comparisonMeasure=relation?.measure??measure;
      const band=line.available*options.zone;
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
        edge:{previous:hasPrev?right-edge(prev):null,next:hasNext?edge(next)-right:null,cut:(relation?.cut??0)*comparisonMeasure,projection:(relation?.projection??0)*comparisonMeasure,flatRun:0,monotonicRun:0,turningPoint:relation?.turn??false},
        lastToken:{text:token,letters:tokenLetters,width:token&&token===line.text.trim()?{status:'measured',value:width,source:geometrySource}
          :lastGap?{status:'measured',value:width-lastGap.right,source:gapSource}:{status:'unavailable'},gapBefore:tokenGap},
        division:{...kind,streak,repeated},spacing,
        paragraphSignal:final?{distanceFromRag:rg-right,nextIndent:nextStyle?.first??null,nextGap:next&&next.paragraph!==line.paragraph?next.y-line.y:null}:null,
        typography:lineTypography(line,context),findings:[],
      };
      reports.push(report);
      if(actualHyphen)add('hyphen',i,right-5,right,{kind:kind.kind,word:kind.word??token},divisionCost(kind.kind,profile),'note',[i],'source text');
      if(actualHyphen&&i>=start+2&&inside(i)){
        const cost=nearbyHyphenCost(lines[i-2],prev,line,profile);
        if(cost)add('nearbyHyphens',i,right-6,right,{middleSetbackPt:reports[i-1].edge.cut},cost,'warning',[i-2,i-1,i]);
      }
      if(streak===1)hyphenStart=i;
      if(hyphenStart>=0&&(!streak||i===end-1)){
        const last=streak?i:i-1;
        if(last>hyphenStart){
          const rows=Array.from({length:last-hyphenStart+1},(_,j)=>hyphenStart+j);
          const cost=rows.reduce((sum,row,index)=>sum+(inside(row)?profile.weights.hyphenRun*index**2:0),0);
          add('hyphens',hyphenStart,edge(lines[hyphenStart])-6,edge(lines[hyphenStart]),{lines:rows.length},cost,'warning',rows,'source text');
        }
        hyphenStart=-1;
      }
      if(repeated)add('repeated',i,right-6,right,{ending:visibleEnding},profile.weights.repeated,'warning',[i-1,i],'source text');
      if(kind.before!==null&&kind.after!==null){
        const minimum=Math.min(kind.before,kind.after);
        if(minimum<profile.preferredFragment&&kind.kind!=='approved')add('fragment',i,right-6,right,{before:kind.before,after:kind.after,word:kind.word??''},fragmentCost(minimum,profile),minimum===1?'severe':'note',[i],'source text');
        if(minimum<profile.preferredFragment&&(relation?.projection??0)>=profile.exposedEdge)
          add('exposedDivision',i,right-6,right,{before:kind.before,after:kind.after,projectionPt:report.edge.projection,thresholdPt:comparisonMeasure*profile.exposedEdge},profile.weights.tip);
      }
      if(i>start&&strandedAtStart.test(line.text))add('punctuation',i,line.x,line.x+6,{text:line.text[0]},0,'warning',[i],'source text');
      if(!final&&strandedAtEnd.test(line.text))add('punctuation',i,right-6,right,{text:line.text.at(-1)??''},0,'warning',[i],'source text');
      if(next?.paragraph===line.paragraph){
        const hint=hints.get(line.end);
        const cost=Math.max(wordGroupCost(line,next.text,profile),!line.final&&!line.hyphen&&line.breakKind!=='forced'?hint?.keep??0:0);
        if(cost>0)add('group',i,right-6,right,{left:token,right:next.text.split(/\s/u)[0],reason:hint?.keep?hint.reason:'word group'},cost,cost>=profile.weights.wordGroup?'warning':'note',[i,i+1],'source text');
      }
      if(!final&&!actualHyphen&&tokenLetters>0&&tokenLetters<=2&&(relation?.projection??0)>=profile.exposedEdge){
        const tokenWidth=report.lastToken.width.status==='measured'?report.lastToken.width.value:6;
        add('tip',i,right-tokenWidth,right,{letters:tokenLetters,projectionPt:report.edge.projection,thresholdPt:profile.exposedEdge*comparisonMeasure,gapEm:tokenGap.status==='measured'?tokenGap.value:'unavailable',token},
          profile.weights.tip*(1+(relation?.projection??0)));
      }
      if(spacing.status==='measured'&&gapValues){
        for(const [j,gap] of (gaps??[]).entries())if(gapValues[j]>profile.wideGapEm)
          add('gap',i,line.x+gap.left,line.x+gap.right,{widthEm:gapValues[j],thresholdEm:profile.wideGapEm},profile.weights.gap*(gapValues[j]-profile.wideGapEm),'warning',[i],gapSource);
        if(spacing.value.spreadEm>profile.gapSpreadEm||Math.abs(spacing.value.deltaEm??0)>profile.gapSpreadEm)
          add('texture',i,line.x,right,{spreadEm:spacing.value.spreadEm,deltaEm:spacing.value.deltaEm??'unavailable'},profile.weights.gap*Math.max(0,Math.max(spacing.value.spreadEm,Math.abs(spacing.value.deltaEm??0))-profile.gapSpreadEm),'note',[i],gapSource);
      }
      if(final&&i>start&&isSingleWord(line.text))
        add('singleWord',i,line.x,right,{word:line.text.trim(),fill},0,'severe');
      const cue=paragraphCue(line,options,context,profile);
      if(cue){
        add('paragraph',i,Math.min(right,cue.limit),Math.max(right,cue.limit),{clearancePt:cue.clearance,targetPt:cue.target,indent:cue.indent?'following indent':'none'},cue.cost);
      }else if(final&&!context.paragraphs&&i>start&&fill<shortEndingRatio) add('ending',i,line.x,right,{fill},0,'note');
      if(eligible(i)){
        const allowance=options.rhythm==='natural'?Math.min(options.zone,.12):options.zone;
        const cut=Math.max(0,(relation?.cut??0)-allowance-options.tolerance);
        if(cut>0)add('cut',i,right,right+cut*comparisonMeasure,{depthPt:report.edge.cut,excessPt:cut*comparisonMeasure},0);
        if(report.fit.zoneShortfall>measure*Math.max(profile.nearEdge,options.tolerance))
          add('short',i,right,rg,{shortfallPt:report.fit.zoneShortfall},0);
        if(rhythm&&options.strength>0){
          const wanted=target(options,i-start,line.available,rhythm);
          const residual=rhythm==='even'?rhythmResidual(line,i>start?prev:undefined,i-start,options,rhythm):
            {target:wanted,error:line.width-wanted,measure:line.available};
          const threshold=options.anchorRhythm ? .005 : rhythm==='even'?Math.min(options.tolerance,.005):Math.max(profile.nearEdge,options.tolerance);
          if(residual&&Math.abs(residual.error)/residual.measure>threshold){
            add('rhythm',i,right,line.x+residual.target,{targetPt:residual.target,errorPt:residual.error,
              reference:rhythm==='even'?'even rhythm':'Flatterzone target'},0,'note');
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
    for(let i=start+2;i<end-2;i++){
      const rows=[i-2,i-1,i,i+1,i+2];
      if(!rows.every(eligible))continue;
      const projection=bulgeProjection(lines[i-2],lines[i-1],lines[i],lines[i+1],lines[i+2],profile);
      if(projection){
        const cost=options.rhythm==='natural'&&!options.anchorRhythm?profile.weights.bulge:0;
        add('bulge',i,edge(lines[i]),edge(lines[i]),{projectionPt:projection},cost,'warning',rows);
      }
    }
    const fills=reports.slice(start,end).filter(r=>inside(r.line)).map(r=>r.fit.fill);
    if(fills.length)paragraphs.push({paragraph:lines[start].paragraph,lines:fills.length,minFill:Math.min(...fills),maxFill:Math.max(...fills),findings:findings.length-countBefore,rhythm});
    start=end;
  }
  for(const path of rivers){
    const first=path[0],last=path.at(-1)!;
    const cost=options.avoidRivers?path.reduce((sum,_,i)=>sum+riverStepCost(i+1,profile),0):0;
    add('river',first.line,first.left,first.right,{lines:path.length,driftPt:(last.left+last.right-first.left-first.right)/2,overlapPt:Math.max(0,Math.min(...path.map(p=>p.right))-Math.max(...path.map(p=>p.left)))},cost,'warning',path.map(p=>p.line),lines[first.line].gapSource??lines[first.line].geometrySource);
    const summary=paragraphs.find(p=>p.paragraph===lines[first.line].paragraph);
    if(summary)summary.findings++;
  }
  if(measureWidth)for(const [i,missed] of missedBreaks(lines,context,options,measureWidth)){
    if(!inside(i)||!inside(i+1))continue;
    add('missedBreak',missed.line,Math.max(lines[missed.line].x,missed.position-5),missed.position,
      {reason:missed.hint.reason,offset:missed.hint.offset},missed.hint.prefer,'note',[missed.line],'shaped estimate');
    findings.at(-1)!.ranges=[{begin:missed.hint.offset-1,end:missed.hint.offset}];
    const paragraph=paragraphs.find(entry=>entry.paragraph===lines[i].paragraph);
    if(paragraph)paragraph.findings++;
  }
  for(const finding of findings)for(const i of finding.lines)reports[i].findings.push(finding.id);
  return {profile:profile.id,lines:reports,findings,rivers,summary:summaries,paragraphs,cost:findings.reduce((sum,f)=>sum+f.cost,0)};
}
