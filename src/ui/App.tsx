import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULTS,validateOptions } from '../shared/options';
import type { Candidate, DocumentSnapshot, LineMeasurement, OptimizationResult, OptimizerOptions, RefinementStage, SearchTelemetry } from '../shared/types';
import './style.css';
import { PdfPreview } from './PdfPreview';
import { EstimatedPreview } from './EstimatedPreview';
import { LineProfile } from './LineProfile';
import type {LineRailOptions} from './LineMetricsRail';
import { SearchReadout } from './SearchReadout';
import {AnalysisNotes,LineFacts,proofCategories,type ProofOptions,type ProofSelection} from './PreviewAnalysis';
import {analyzeLayout} from '../core/layout-analysis';
import {candidateGroup,IMPLICIT_HYPHEN_BUDGETS,implicitGroup,implicitReferenceOptions,implicitSettings,showsHyphenBudget,ZONE_FREEDOM,type ImplicitHyphenBudget} from '../core/implicit-search';
import {VariantSettings} from './VariantSettings';
import {ImplicitVariants,type VariantRow} from './ImplicitVariants';
import {VariantGraph} from './VariantGraph';
import {refinementProfile} from '../core/metric-profile';
import {needsDarkPaper,previewScale} from './specimen';
function App() {
  const [options, setOptions] = useState(()=>{try{return validateOptions(JSON.parse(localStorage.getItem('flatterwerk.options')??'null'));}catch{return structuredClone(DEFAULTS);}}); const [snapshot, setSnapshot] = useState<DocumentSnapshot | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]); const [selected, setSelected] = useState(0); const [busy, setBusy] = useState(false);
  const [refinements,setRefinements]=useState<Record<string,Candidate>>({});
  const [stage,setStage]=useState<RefinementStage>();
  const [hyphenBudget,setHyphenBudget]=useState<ImplicitHyphenBudget>();
  const [variantView,setVariantView]=useState<'grid'|'graph'>(()=>localStorage.getItem('linebreaker.variantView')==='graph'?'graph':'grid');
  const [locked,setLocked]=useState<ReadonlySet<number>>(()=>new Set());
  const [unavailable,setUnavailable]=useState<ReadonlySet<string>>(()=>new Set());
  const [searching,setSearching]=useState(false);
  const [live,setLive]=useState<{candidate?:Candidate;paused:boolean}>({paused:false});
  const [liveGraph,setLiveGraph]=useState<Candidate[]>([]);
  const acceptingGraph=useRef(false);
  const [stats,setStats]=useState<SearchTelemetry>();
  const [proofSelection,selectProof]=useState<ProofSelection|null>(null);
  const inspector=useRef<HTMLDetailsElement>(null);
  const previewPanel=useRef<HTMLElement>(null);
  const [previewSide,setPreviewSide]=useState<ProofSelection['side']>('Variant');
  const [previewZone,setPreviewZone]=useState<number>();
  const [showLineMetrics,setShowLineMetrics]=useState(()=>localStorage.getItem('linebreaker.showLineMetrics')!=='off');
  const [previewMode,setPreviewMode]=useState<'text'|'block'|'analysis'>(()=>{
    const saved=localStorage.getItem('linebreaker.previewMode');
    if(saved==='text'||saved==='block'||saved==='analysis')return saved;
    if(localStorage.getItem('linebreaker.analysis')==='on')return 'analysis';
    return localStorage.getItem('linebreaker.texture')==='block'?'block':'text';
  });
  useEffect(()=>{localStorage.setItem('linebreaker.previewMode',previewMode);},[previewMode]);
  useEffect(()=>{localStorage.setItem('linebreaker.showLineMetrics',showLineMetrics?'on':'off');},[showLineMetrics]);
  useEffect(()=>{localStorage.setItem('linebreaker.variantView',variantView);},[variantView]);
  const [status, setStatus] = useState<string|SearchTelemetry>(''); const [connected,setConnected]=useState(false);
  const update = <K extends keyof OptimizerOptions>(key: K, value: OptimizerOptions[K]) => {
    setOptions(current=>({...current,[key]:value}));
    if(candidates.length)setStatus('Optimize again to use the new settings.');
  };
  useEffect(() => { window.flatterwerk.state().then(s => { setSnapshot(current=>current??s.snapshot); setConnected(s.connected); }).catch(e => setStatus(String(e))); const stopProgress=window.flatterwerk.onProgress(p => {setStatus(p.stats??p.stage);if(p.stats)setStats(p.stats);});const stopConnection=window.flatterwerk.onConnection(setConnected);const stopCandidates=window.flatterwerk.onCandidates(([candidate])=>{
    setLive(current=>current.paused?current:{candidate,paused:false});
  });const stopGraph=window.flatterwerk.onSearchGraph(points=>{if(acceptingGraph.current)setLiveGraph(points);});
  return()=>{stopProgress();stopConnection();stopCandidates();stopGraph();}; }, []);
  useEffect(()=>{localStorage.setItem('flatterwerk.options',JSON.stringify(options));},[options]);
  async function action(run: () => Promise<unknown>) { setBusy(true); try { await run(); } catch (e) { setStatus((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')); } finally { setBusy(false); } }
  const originalVariant=candidates[selected];
  const refinedVariant=stage&&originalVariant?refinements[originalVariant.id+'+'.repeat(stage)]:undefined;
  const activeStage=refinedVariant?.refinement?.stage;
  const selectedCandidate=refinedVariant??originalVariant;
  const candidate=searching?live.candidate??selectedCandidate:selectedCandidate;
  const width=snapshot?.frame.width??270;
  const darkPaper=useMemo(()=>snapshot?needsDarkPaper(snapshot):false,[snapshot]);
  const variantGroups=useMemo(()=>{
    const groups=new Map<string,VariantRow>(implicitSettings(DEFAULTS).map(options=>{
      const group=implicitGroup(options);
      return [group.key,{...group,indices:[]}];
    }));
    const freedom=candidateGroup({options:DEFAULTS,freedomRow:true});
    groups.set(freedom.key,{...freedom,indices:[]});
    for(const [index,entry] of candidates.entries()){
      if(entry.partial||entry.graphOnly)continue;
      const group=candidateGroup(entry);
      const existing=groups.get(group.key);
      if(existing)existing.indices.push(index);
      else groups.set(group.key,{...group,indices:[index]});
    }
    for(const group of groups.values())group.indices.sort((a,b)=>Number(unavailable.has(candidates[a].id))-Number(unavailable.has(candidates[b].id))
      ||candidates[a].score-candidates[b].score||candidates[a].changes-candidates[b].changes);
    return [...groups.values()].sort((a,b)=>a.order-b.order);
  },[candidates,unavailable]);
  const activeKey=originalVariant&&candidateGroup(originalVariant).key;
  const activeGroup=variantGroups.find(group=>group.key===activeKey);
  const variantNumber=Math.max(0,activeGroup?.indices.indexOf(selected)??selected)+1;
  const visibleGroups=variantGroups.filter(group=>!group.hyphenate||group.hyphenBudget===hyphenBudget);
  const graphEntries=useMemo(()=>candidates.flatMap((base,index)=>{
    if(base.partial||unavailable.has(base.id)||!showsHyphenBudget(base.options,hyphenBudget))return [];
    return [base,...([1,2,3] as const).map(stage=>refinements[base.id+'+'.repeat(stage)])]
      .filter(entry=>entry&&!unavailable.has(entry.id)).map(candidate=>({base,index,candidate}));
  }),[candidates,refinements,hyphenBudget,unavailable]);
  const visibleSide=candidate&&previewSide==='Variant'?'Variant':'Original';
  const showingResult=visibleSide==='Variant';
  const displayedZone=showingResult?(previewZone??candidate?.options.zone??options.zone):options.zone;
  const livePreview=searching&&showingResult&&Boolean(live.candidate);
  const displayMode=livePreview?'analysis':previewMode;
  const proof:ProofOptions={selection:proofSelection,select:showProof};
  const readOriginal=previewMode==='analysis'||(!showingResult&&showLineMetrics)||proofSelection?.side==='Original';
  const originalReport=useMemo(()=>readOriginal&&snapshot?.originalLines?
    analyzeLayout(snapshot.originalLines,implicitReferenceOptions(options),snapshot.selection,snapshot):undefined,
    [snapshot,options,readOriginal]);
  const resultReport=useMemo(()=>{
    if((displayMode!=='analysis'&&!showLineMetrics&&!proofSelection)||!snapshot||candidate?.partial)return undefined;
    const lines=candidate?.lines??snapshot.originalLines;
    if(!lines)return undefined;
    const evaluation=candidate?.options??implicitReferenceOptions(options);
    if(candidate?.report&&candidate.options.zone===displayedZone)return candidate.report;
    const profile=refinementProfile(candidate?.refinement?.stage,candidate?.refinement?.discounts);
    return (!candidate&&originalReport)||analyzeLayout(lines,{...evaluation,zone:displayedZone},snapshot.selection,snapshot,profile);
  },[snapshot,candidate,originalReport,displayMode,showLineMetrics,proofSelection,options,displayedZone]);
  const inspectedReport=proofSelection?.side==='Original'?originalReport:resultReport;
  const inspectedLine=inspectedReport?.lines.find(line=>proofSelection?.ranges.some(range=>range.begin<line.end&&range.end>line.begin));
  const analysisMode=displayMode==='analysis';
  const visibleReport=showingResult?resultReport:originalReport;
  const visibleLines=showingResult?candidate?.lines:snapshot?.originalLines;
  const visibleCandidate=showingResult?candidate:undefined;
  const hasLineMetrics=Boolean(visibleLines?.length&&!visibleCandidate?.partial);
  const previewStatus=livePreview?(live.paused?'paused':'live'):visibleCandidate?.status??(snapshot?.demo?'estimated':'captured');
  const lockable=showingResult&&!searching&&!visibleCandidate?.partial&&snapshot?.paragraphs.some(paragraph=>
    paragraph.begin>=snapshot.selection.begin&&paragraph.end<=snapshot.selection.end&&snapshot.text.slice(paragraph.begin,paragraph.end).trim());
  const verifying=busy&&status==='Verifying in Affinity…';
  const activeStatus=searching||verifying;
  const statusMessage=typeof status==='string'?status||(!candidates.length&&snapshot?'Optimize to compare layouts with different permissions.':''):status.phase;
  const statusDetail=typeof status==='string'?null:`Line ${Math.max(1,status.line)} · ${status.visited}/${status.total} characters`;
  const canVerify=Boolean(snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status==='estimated'&&!busy&&!searching);
  const canApply=Boolean(snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status!=='rejected'&&!busy&&!searching);
  function loadSnapshot(next:DocumentSnapshot|null){
    setPreviewZone(undefined);
    setSnapshot(next);setCandidates([]);setRefinements({});setSelected(-1);setStage(undefined);
    setLocked(new Set());setUnavailable(new Set());setStats(undefined);selectProof(null);
  }
  function changeZone(value:number){
    if(!Number.isFinite(value))return;
    const zone=Math.max(.01,Math.min(.5,Math.round(value*1000)/1000));
    setPreviewZone(zone);
    if(zone===options.zone)return;
    setOptions(current=>({...current,zone}));
    selectProof(null);
  }
  function updateCandidate(checked:Candidate){
    if(checked.refinement)setRefinements(current=>({...current,[checked.id]:checked}));
    else setCandidates(current=>current.map(entry=>entry.id===checked.id?checked:entry));
  }
  function optimizeParagraph(level=options.languageAwareness??0,reuse=false){
    setPreviewZone(undefined);
    setPreviewSide('Variant');selectProof(null);
    setSearching(true);setLive({paused:false});setStats(undefined);
    setLiveGraph([]);acceptingGraph.current=true;
    void action(async()=>{
      const requested={...options,languageAwareness:level};
      const result=await window.flatterwerk.optimize(requested,reuse,hyphenBudget);
      setOptions(requested);
      loadResults(result);
    }).finally(()=>{acceptingGraph.current=false;setLiveGraph([]);setSearching(false);selectProof(null);});
  }
  function loadResults(result:OptimizationResult,keep?:Candidate){
    const blocked=new Set(result.unavailable);
    const index=result.candidates.findIndex(entry=>entry.id===(keep?.refinement?.originalId??keep?.id));
    const retained=keep&&index>=0&&!blocked.has(keep.id);
    const available=result.candidates.map((entry,index)=>({entry,index})).filter(({entry})=>!blocked.has(entry.id))
      .sort((a,b)=>Number(!!a.entry.graphOnly)-Number(!!b.entry.graphOnly)||a.entry.score-b.entry.score);
    setCandidates(result.candidates);
    setRefinements(Object.fromEntries(result.refinements.map(entry=>[entry.id,entry])));
    setUnavailable(blocked);
    const next=available.find(({entry})=>showsHyphenBudget(entry.options,hyphenBudget))??available[0];
    if(!retained&&next&&!showsHyphenBudget(next.entry.options,hyphenBudget))setHyphenBudget(next.entry.options.maxHyphensPerParagraph as ImplicitHyphenBudget);
    setLocked(new Set(result.lockedParagraphs));
    setSelected(retained?index:next?.index??-1);
    setStage(retained?keep?.refinement?.stage:undefined);
  }
  function toggleParagraph(paragraph:number){
    if(!selectedCandidate||busy)return;
    void action(async()=>{
      const results=await window.flatterwerk.toggleParagraphLock(selectedCandidate.id,paragraph);
      loadResults(results,selectedCandidate);
      selectProof(null);
      setStatus('');
    });
  }
  function applyCandidate(candidate:Candidate){
    void action(async()=>{
      const result=await window.flatterwerk.apply(candidate.id);
      if('candidate' in result)updateCandidate(result.candidate);
      else loadSnapshot(result.snapshot);
      setStatus(result.message);
    });
  }
  function inspectLine(line:LineMeasurement,side:'Original'|'Variant'){
    showProof({side,id:'line-'+line.begin,ranges:[{begin:line.begin,end:line.end}]});
  }
  function showProof(selection:ProofSelection|null){
    if(searching&&selection?.side==='Variant')setLive(current=>({...current,paused:true}));
    if(selection){setPreviewSide(selection.side);if(inspector.current)inspector.current.open=true;}
    selectProof(selection);
  }
  function chooseVariant(index:number,refined?:Candidate){
    setPreviewZone(undefined);
    setSelected(index);
    setStage(refined?.refinement?.stage);
    setPreviewSide('Variant');
    selectProof(null);
    const choice=refined??candidates[index];
    setStatus(choice.status==='rejected'?choice.reason??'Affinity could not reproduce this variant.':'');
  }
  function refineVariant(index:number,stage:RefinementStage){
    const refined=refinements[candidates[index].id+'+'.repeat(stage)];
    if(!refined||unavailable.has(refined.id))return;
    chooseVariant(index,refined);
    if(stage===3&&!locked.size&&!refined.refinement?.trackingFit)setStatus('No closer rhythm fit within the tracking limit.');
  }
  function chooseGraphVariant(index:number,stage?:RefinementStage){
    if(stage)refineVariant(index,stage);
    else chooseVariant(index);
    setPreviewMode('text');
    if(window.matchMedia('(max-width: 1000px)').matches)
      requestAnimationFrame(()=>previewPanel.current?.scrollIntoView({block:'start'}));
  }
  function chooseHyphenBudget(budget:ImplicitHyphenBudget){
    if(!candidates.length||originalVariant&&!originalVariant.options.hyphenate){setHyphenBudget(budget);return;}
    const row=variantGroups.find(group=>group.hyphenate&&group.hyphenBudget===budget&&group.permissionKey===activeGroup?.permissionKey);
    const rank=Math.max(0,activeGroup?.indices.indexOf(selected)??0);
    const rowIndices=row?.indices.filter(index=>!unavailable.has(candidates[index].id));
    const index=rowIndices?.[rank]??rowIndices?.[0]??candidates.findIndex(candidate=>!unavailable.has(candidate.id)&&showsHyphenBudget(candidate.options,budget));
    if(index>=0){
      setHyphenBudget(budget);
      const refined=activeStage?refinements[candidates[index].id+'+'.repeat(activeStage)]:undefined;
      chooseVariant(index,refined&&!unavailable.has(refined.id)?refined:undefined);
    }else{
      setStatus('No variants fit this hyphen limit with the locked paragraphs.');
    }
  }
  const stagesFor=(index:number)=>([1,2,3] as const).filter(stage=>{
    const id=candidates[index].id+'+'.repeat(stage);
    return refinements[id]&&!unavailable.has(id);
  });
  function renderPreview() {
    if(!snapshot)return <div className="empty"><p>Capture text in Affinity or open the example to get started.</p></div>;
    const pdf=showingResult?candidate?.pdf:snapshot.baselinePdf;
    const source:LineRailOptions['source']=showingResult?'Result':'Original';
    const zoneAdjusted=Boolean(visibleCandidate&&(visibleCandidate.zoneFreedom||visibleCandidate.options.zoneSlack||
      (visibleCandidate.referenceZone!==undefined&&visibleCandidate.options.zone!==visibleCandidate.referenceZone)));
    const preview={snapshot,darkPaper,lines:visibleLines,options:{...(visibleCandidate?.options??candidate?.options??options),zone:displayedZone},
      measureInset:visibleCandidate?.measureInset??0,showBlocks:displayMode==='block',
      showAnalysis:analysisMode&&!visibleCandidate?.partial,onZoneChange:busy?undefined:changeZone,
      proof,side:visibleSide,report:visibleReport,locks:lockable?{locked,busy,toggle:toggleParagraph}:undefined,
      rail:hasLineMetrics?{visible:showLineMetrics,source,zoneAdjusted,
        selectedLine:proofSelection?.side===visibleSide?inspectedLine?.line:undefined,
        inspect:(line:LineMeasurement)=>{
          inspectLine(line,visibleSide);
          requestAnimationFrame(()=>inspector.current?.scrollIntoView({block:'start'}));
        }}:undefined};
    return pdf?<PdfPreview key={pdf} file={pdf} {...preview}/>:<EstimatedPreview {...preview}/>;
  }
  return <>
    <header className="app-header">
      <div className="header-brand">
        <h1 className="brand">Line Breaker</h1>
        <span className="connection" data-connected={connected}>{connected?'Affinity connected':'Affinity disconnected'}</span>
      </div>
      <div className="header-actions" role="group" aria-label="Source actions">
        <button disabled={busy} onClick={()=>action(async()=>{
          loadSnapshot(await window.flatterwerk.capture());setConnected(true);
        })}>Capture selection</button>
        <button disabled={busy} onClick={()=>action(async()=>{
          loadSnapshot(await window.flatterwerk.demo());setStatus('');
        })}>Example text</button>
        <details className="source-menu">
          <summary aria-label="Source options" title="Source options">More</summary>
          <div className="source-menu-panel" onClick={event=>{
            if(event.target instanceof HTMLButtonElement)event.currentTarget.closest('details')?.removeAttribute('open');
          }}>
            <button disabled={busy} onClick={()=>action(async()=>{
              setConnected((await window.flatterwerk.connect()).connected);setStatus('Affinity connected');
            })}>Reconnect to Affinity</button>
            <button disabled={busy} onClick={()=>action(async()=>{
              const name=await window.flatterwerk.addFont();if(name)setStatus('Font added: '+name);
            })}>Add font file</button>
            <button disabled={!snapshot||snapshot.demo||busy} title="Remove forced breaks, discretionary hyphens and no-break restrictions" onClick={()=>action(async()=>{
              const result=await window.flatterwerk.resetLineBreaks();
              loadSnapshot(result.snapshot);setStatus(result.message);
            })}>Reset line breaks</button>
          </div>
        </details>
      </div>
    </header>
    <main className="workspace" data-variant-view={variantView}
      style={{'--graph-preview-width':width*previewScale+80+'px'} as CSSProperties}>
      <section className="variant-panel" aria-label="Variants">
        <div className="variant-heading">
          <div className="variant-view-controls">
            <h2>Variants</h2>
            <div className="variant-budget-options" role="group" aria-label="Variant view">
              <button type="button" aria-pressed={variantView==='grid'} onClick={()=>setVariantView('grid')}>Grid</button>
              <button type="button" aria-pressed={variantView==='graph'} onClick={()=>setVariantView('graph')}>Graph</button>
            </div>
          </div>
          <button className={searching?'optimize-action':'optimize-action primary'} disabled={!searching&&(!snapshot||busy)}
            onClick={()=>{if(searching)void window.flatterwerk.cancel();else optimizeParagraph();}}>
            {searching?'Cancel search':'Optimize paragraph'}
          </button>
        </div>
        <fieldset className="composition-controls" disabled={busy} aria-label="Search settings">
          <label>Rhythm<select aria-label="Rhythm" value={options.rhythm} onChange={event=>update('rhythm',event.target.value as OptimizerOptions['rhythm'])}>
            <option value="natural">Natural</option><option value="alternating">Alternating — auto</option>
            <option value="short-long">Short → long</option><option value="long-short">Long → short</option>
            <option value="custom">Custom pattern</option>
          </select></label>
          {options.rhythm==='custom'&&<label>Pattern<select aria-label="Pattern" value={options.pattern.join(',')}
            onChange={event=>update('pattern',event.target.value.split(',') as OptimizerOptions['pattern'])}>
            <option value="short,long,medium,long,short,medium">Short, long, medium, long, short, medium</option>
            <option value="short,long,long">Short, long, long</option><option value="long,short,short">Long, short, short</option>
            <option value="short,short,long,long">Short, short, long, long</option>
          </select></label>}
          <div className="zone-control" role="group" aria-label="Flatterzone settings">
            <label>Flatterzone<input aria-label="Flatterzone" type="range" min="1" max="50" step="0.1"
              value={options.zone*100} onChange={event=>changeZone(+event.target.value/100)}/></label>
            <label className="zone-value"><input aria-label="Flatterzone percent" type="number" min="1" max="50" step="0.1"
              value={+(options.zone*100).toFixed(1)} onChange={event=>changeZone(+event.target.value/100)}/><span>%</span></label>
            <label className="zone-value"><input aria-label="Flatterzone millimeters" type="number" min="0.1" step="0.1"
              value={+(width*options.zone*25.4/72).toFixed(1)} onChange={event=>changeZone(+event.target.value*72/25.4/width)}/><span>mm</span></label>
          </div>
          {snapshot?.frames&&<label className="check"><input type="checkbox" checked={options.allowFrameReflow}
            onChange={event=>update('allowFrameReflow',event.target.checked)}/>Allow text to move between linked frames</label>}
        </fieldset>
        <div className="variant-panel-body">
          <div className="variant-filters">
          <div className="variant-budget" role="group" aria-labelledby="variant-budget-label">
            <span id="variant-budget-label">Hyphens per paragraph</span>
            <div className="variant-budget-options">
              {IMPLICIT_HYPHEN_BUDGETS.map(budget=><button key={budget??'unlimited'} type="button" disabled={busy}
                aria-pressed={hyphenBudget===budget} onClick={()=>chooseHyphenBudget(budget)}>{budget??'Unlimited'}</button>)}
            </div>
          </div>
            <div className="variant-language" role="group" aria-labelledby="variant-language-label">
              <span id="variant-language-label">Language awareness</span>
              <div className="variant-budget-options">
                {([0,1,2] as const).map(level=><button type="button" key={level} disabled={busy}
                  aria-label={level+' '+['Off','Weak','Strong'][level]} title={['Off','Weak','Strong'][level]}
                  aria-pressed={(options.languageAwareness??0)===level}
                  onClick={()=>{
                    if(level===(options.languageAwareness??0))return;
                    if(snapshot&&candidates.length)optimizeParagraph(level,true);
                    else setOptions(current=>({...current,languageAwareness:level}));
                  }}>{level}</button>)}
              </div>
            </div>
          </div>
          {variantView==='grid'?<>
            {originalVariant?.graphOnly&&<p className="graph-only-selection">Current layout selected in Graph.</p>}
            <ImplicitVariants rows={visibleGroups} candidates={candidates} selected={selected} stage={activeStage}
              busy={busy} unavailable={unavailable} choose={chooseVariant} refine={refineVariant} stagesFor={stagesFor}/>
          </>:<VariantGraph entries={searching?liveGraph.map(candidate=>({base:candidate,candidate,index:-1})):graphEntries}
            frames={snapshot?.frames} selected={searching?undefined:selectedCandidate} busy={busy} searching={searching}
            choose={chooseGraphVariant}
            inspect={entry=>{
              setPreviewMode('analysis');setPreviewSide('Variant');
              const finding=entry.report?.findings.find(f=>f.issue==='missedBreak'||f.issue==='group');
              if(finding)showProof({side:'Variant',id:finding.id,ranges:finding.ranges});
              else if(inspector.current)inspector.current.open=true;
            }}/>}
        </div>
        <div className="variant-status" data-active={activeStatus}>
          {activeStatus&&<span className="search-activity" role="progressbar"
            aria-label={verifying?'Verification in progress':'Search in progress'}/>}
          <p className="app-status" role="status" title={activeStatus?[statusMessage,statusDetail].filter(Boolean).join('\n'):undefined}>
            {statusDetail?<><span>{statusMessage}</span><span>{statusDetail}</span></>:statusMessage}
          </p>
          {snapshot?.name&&<span className="document-name" title={snapshot.name}>{snapshot.name}</span>}
        </div>
        <div className="solution-actions" role="group" aria-label="Layout actions">
          <button disabled={!canVerify} title="Check this variant and show its Affinity preview" onClick={()=>{
            if(!candidate)return;
            setPreviewSide('Variant');selectProof(null);
            void action(async()=>updateCandidate(await window.flatterwerk.verify(candidate.id)));
          }}>Verify in Affinity</button>
          <button className={canApply?'primary':undefined} disabled={!canApply}
            title={canApply&&candidate?.status==='estimated'?'Verify the selected variant, then apply':undefined}
            onClick={()=>candidate&&applyCandidate(candidate)}>Apply in Affinity</button>
        </div>
        {snapshot&&<div className="solution-readouts">
          {candidate&&!candidate.partial&&!searching&&<details className="result-details">
            <summary>{originalVariant?.graphOnly?'Graph layout':'Variant '+variantNumber}{activeStage?' '+ '+'.repeat(activeStage):''} details</summary>
            <VariantSettings candidate={candidate} snapshot={snapshot} number={variantNumber} hasLocks={locked.size>0}/>
            {candidate.rivers!==undefined&&<p className="river-count" title="Estimated tracks of word spaces across three or more lines">Space rivers <b>{candidate.rivers}</b></p>}
            <details><summary>Result line profile</summary><LineProfile lines={candidate.lines} zone={displayedZone}/></details>
          </details>}
          <SearchReadout stats={stats} snapshot={snapshot} candidate={candidate}/>
        </div>}
      </section>
      <section className="preview-panel" aria-label="Text preview" ref={previewPanel}
        data-geometry-metrics={showingResult&&hasLineMetrics&&showLineMetrics}>
        <div className="preview-heading">
          <div className="view-controls" role="group" aria-label="View controls">
            <button type="button" className="source-toggle" aria-label="Show result" aria-pressed={showingResult}
              title={showingResult?'Show original':'Show result'} disabled={!candidate}
              onClick={()=>{setPreviewSide(showingResult?'Original':'Variant');selectProof(null);}}>
              <span>Original</span><span>Result</span>
            </button>
            <div className="preview-modes" role="group" aria-label="Preview mode">
              <button type="button" disabled={livePreview} aria-pressed={displayMode==='text'} onClick={()=>setPreviewMode('text')}>Text</button>
              <button type="button" disabled={livePreview} aria-pressed={displayMode==='block'} title="Show words as solid blocks"
                onClick={()=>setPreviewMode(mode=>mode==='block'?'text':'block')}>Block</button>
              <button type="button" disabled={livePreview} aria-pressed={analysisMode} title="Mark typography issues in the preview" onClick={()=>{
                if(previewMode!=='analysis')selectProof(null);
                setPreviewMode(mode=>mode==='analysis'?'text':'analysis');
              }}>Analysis</button>
            </div>
          </div>
          {snapshot&&<div className="preview-facts">
            {lockable&&<span className="lock-status" aria-live="polite">{locked.size
              ?locked.size+' '+(locked.size===1?'paragraph':'paragraphs')+' locked'
              :'Click a paragraph to lock it'}</span>}
            {visibleLines&&<small>{visibleLines.length} lines</small>}
            <span className="badge" data-state={previewStatus}>{previewStatus}</span>
            {livePreview&&<button type="button" className="line-metrics-toggle" onClick={()=>{
              if(live.paused)selectProof(null);
              setLive(current=>({...current,paused:!current.paused}));
            }}>{live.paused?'Resume preview':'Pause preview'}</button>}
            <button className="line-metrics-toggle" type="button" disabled={!hasLineMetrics} aria-pressed={hasLineMetrics&&showLineMetrics}
              onClick={()=>{setShowLineMetrics(visible=>!visible);selectProof(null);}}>Line metrics</button>
          </div>}
        </div>
        <div className="preview-scroll">
          <div className="preview-surface" tabIndex={0} role="region" aria-label="Specimen">
            <div className={snapshot?'specimen-frame':undefined}>{renderPreview()}</div>
          </div>
          {snapshot&&<div className="preview-readouts">
            {(analysisMode||proofSelection)&&visibleReport&&(!livePreview||live.paused)&&
              <details ref={inspector} className="proof-dock" open={analysisMode||Boolean(proofSelection)}>
                <summary>Analysis and line inspector</summary>
                {analysisMode&&<>
                  {showingResult&&visibleReport.lines[0]&&<p className="proof-layout-geometry">
                    Flatterzone {+visibleReport.lines[0].fit.zonePercent.toFixed(1)}% · {candidate?.measureInset?
                      'Measure −'+(+candidate.measureInset.toFixed(2))+' pt':'Captured measure'}
                    {candidate?.zoneFreedom&&<> · Freedom {'+'.repeat(candidate.zoneFreedom)} ({ZONE_FREEDOM[candidate.zoneFreedom]*100} pp{candidate.options.zoneSlack?' soft':''})</>}
                  </p>}
                  {showingResult&&candidate?.comparison?.rag&&<p className="proof-layout-geometry">
                    Rag fit at the requested Flatterzone and captured measure · Placement {candidate.comparison.rag.placement.toFixed(2)}
                    {' · '}Pattern shape {candidate.comparison.rag.shape.toFixed(2)} · Defects {candidate.comparison.rag.defects.toFixed(2)} · Rivers {candidate.comparison.rag.rivers.toFixed(2)}
                  </p>}
                  {originalReport&&resultReport&&candidate&&<div className="proof-deltas" aria-label="Change in findings">
                    {proofCategories.map(category=>{
                      const change=resultReport.summary[category].count-originalReport.summary[category].count;
                      const missing=category==='Spacing'&&[originalReport,resultReport].some(report=>report.lines.some(line=>line.spacing.status==='unavailable'));
                      return <span key={category}>{category} <b title={missing?'Spacing evidence is incomplete':undefined}>{missing?'—':change>0?'+'+change:change}</b></span>;
                    })}
                  </div>}
                  <AnalysisNotes analysis={visibleReport} side={visibleSide} proof={proof}/>
                </>}
                {inspectedLine&&<LineFacts row={inspectedLine} side={showingResult?'Result':'Original'}/>}
              </details>}
          </div>}
        </div>
      </section>
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);

