import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULTS,validateOptions } from '../shared/options';
import { detectLanguage,LANGUAGE_LABELS } from '../core/language';
import type { Candidate, DocumentSnapshot, LineMeasurement, OptimizerOptions,RefinementStage,SearchMode,SearchTelemetry } from '../shared/types';
import './style.css';
import { PdfPreview } from './PdfPreview';
import { EstimatedPreview } from './EstimatedPreview';
import { LineProfile } from './LineProfile';
import type {LineRailOptions} from './LineMetricsRail';
import { SearchReadout } from './SearchReadout';
import {AnalysisNotes,LineFacts,proofCategories,type ProofOptions,type ProofSelection} from './PreviewAnalysis';
import {analyzeLayout,type Category} from '../core/layout-analysis';
import {IMPLICIT_HYPHEN_BUDGETS,implicitGroup,implicitReferenceOptions,implicitSettings,showsHyphenBudget,type ImplicitHyphenBudget} from '../core/implicit-search';
import {VariantSettings} from './VariantSettings';
import {ImplicitVariants,VariantStageButton,type VariantRow} from './ImplicitVariants';
import {refinementProfile} from '../core/metric-profile';
function App() {
  const [searchMode,setSearchMode]=useState<SearchMode>(()=>localStorage.getItem('linebreaker.searchMode')==='implicit'?'implicit':'explicit');
  const [options, setOptions] = useState(()=>{try{return validateOptions(JSON.parse(localStorage.getItem('flatterwerk.options')??'null'));}catch{return structuredClone(DEFAULTS);}}); const [snapshot, setSnapshot] = useState<DocumentSnapshot | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]); const [selected, setSelected] = useState(0); const [busy, setBusy] = useState(false);
  const [refinements,setRefinements]=useState<Record<string,Candidate>>({});
  const [stage,setStage]=useState<RefinementStage>();
  const [hyphenBudget,setHyphenBudget]=useState<ImplicitHyphenBudget>();
  const [visibleCount,setVisibleCount]=useState(3);
  const [searching,setSearching]=useState(false);
  const [live,setLive]=useState<{candidate?:Candidate;paused:boolean}>({paused:false});
  const [stats,setStats]=useState<SearchTelemetry>();
  const [proofSelection,selectProof]=useState<ProofSelection|null>(null);
  const [proofFilters,setProofFilters]=useState<Category[]>(proofCategories);
  const [proofSeverity,setProofSeverity]=useState<ProofOptions['severity']>('all');
  const [sidebarOpen,setSidebarOpen]=useState(false);
  const [previewSide,setPreviewSide]=useState<ProofSelection['side']>('Variant');
  const [showLineMetrics,setShowLineMetrics]=useState(()=>localStorage.getItem('linebreaker.showLineMetrics')!=='off');
  const [previewMode,setPreviewMode]=useState<'text'|'block'|'analysis'>(()=>{
    const saved=localStorage.getItem('linebreaker.previewMode');
    if(saved==='text'||saved==='block'||saved==='analysis')return saved;
    if(localStorage.getItem('linebreaker.analysis')==='on')return 'analysis';
    return localStorage.getItem('linebreaker.texture')==='block'?'block':'text';
  });
  useEffect(()=>{localStorage.setItem('linebreaker.previewMode',previewMode);},[previewMode]);
  useEffect(()=>{localStorage.setItem('linebreaker.searchMode',searchMode);},[searchMode]);
  useEffect(()=>{localStorage.setItem('linebreaker.showLineMetrics',showLineMetrics?'on':'off');},[showLineMetrics]);
  const [status, setStatus] = useState(''); const [connected,setConnected]=useState(false);
  const [presets, setPresets] = useState<Record<string, OptimizerOptions>>({}); const [presetName, setPresetName] = useState(''); const [exceptions, setExceptions] = useState(()=>localStorage.getItem('flatterwerk.exceptions')??'');
  const update = <K extends keyof OptimizerOptions>(key: K, value: OptimizerOptions[K]) => {
    setOptions(current=>{
      const next={...current,[key]:value};
      if(!next.tracking.enabled)next.widthScale={...next.widthScale,enabled:false};
      return next;
    });
    setCandidates([]);
  };
  useEffect(() => { window.flatterwerk.state().then(s => { setSnapshot(current=>current??s.snapshot); setConnected(s.connected); }).catch(e => setStatus(String(e))); window.flatterwerk.presets().then(setPresets).catch(e=>setStatus(String(e))); const stopProgress=window.flatterwerk.onProgress(p => {setStatus(p.stats?`${p.stats.phase} · line ${Math.max(1,p.stats.line)} · ${p.stats.visited}/${p.stats.total} characters`:p.stage);if(p.stats)setStats(p.stats);});const stopConnection=window.flatterwerk.onConnection(setConnected);const stopCandidates=window.flatterwerk.onCandidates(([candidate])=>{
    setLive(current=>current.paused?current:{candidate,paused:false});
  });return()=>{stopProgress();stopConnection();stopCandidates();}; }, []);
  useEffect(()=>{localStorage.setItem('flatterwerk.options',JSON.stringify(options));localStorage.setItem('flatterwerk.exceptions',exceptions);},[options,exceptions]);
  async function action(run: () => Promise<unknown>) { setBusy(true); try { await run(); } catch (e) { setStatus((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')); } finally { setBusy(false); } }
  const detected=snapshot?detectLanguage(snapshot):undefined;
  const originalVariant=candidates[selected];
  const refinedVariant=stage&&originalVariant?refinements[originalVariant.id+'+'.repeat(stage)]:undefined;
  const activeStage=refinedVariant?.refinement?.stage;
  const candidate = searching?live.candidate:refinedVariant??originalVariant; const width = snapshot?.frame.width ?? 270;
  const variantGroups=useMemo(()=>{
    const groups=new Map<string,VariantRow>(implicitSettings(DEFAULTS).map(options=>{
      const group=implicitGroup(options);
      return [group.key,{...group,indices:[]}];
    }));
    for(const [index,entry] of candidates.entries()){
      if(entry.searchMode!=='implicit'||entry.partial)continue;
      const group=implicitGroup(entry.options);
      groups.get(group.key)?.indices.push(index);
    }
    for(const group of groups.values())group.indices.sort((a,b)=>candidates[a].score-candidates[b].score||candidates[a].changes-candidates[b].changes);
    return [...groups.values()].sort((a,b)=>a.order-b.order);
  },[candidates]);
  const activeGroup=variantGroups.find(group=>group.indices.includes(selected));
  const visibleGroups=variantGroups.filter(group=>!group.hyphenate||group.hyphenBudget===hyphenBudget);
  const visibleSide=candidate&&previewSide==='Variant'?'Variant':'Original';
  const showingResult=visibleSide==='Variant';
  const livePreview=searching&&showingResult;
  const displayMode=livePreview?'analysis':previewMode;
  const proof:ProofOptions={categories:proofFilters,severity:proofSeverity,selection:proofSelection,select:showProof};
  const readOriginal=previewMode==='analysis'||(!showingResult&&showLineMetrics)||proofSelection?.side==='Original';
  const finalOptions=searching?undefined:candidate?.options;
  const originalReport=useMemo(()=>readOriginal&&snapshot?.originalLines?
    analyzeLayout(snapshot.originalLines,{...(searchMode==='implicit'?implicitReferenceOptions(options):finalOptions??options),zone:options.zone},snapshot.selection,snapshot):undefined,
    [snapshot,finalOptions,options,readOriginal,searchMode]);
  const resultReport=useMemo(()=>{
    if((displayMode!=='analysis'&&!showLineMetrics&&!proofSelection)||!snapshot||candidate?.partial)return undefined;
    const lines=candidate?.lines??snapshot.originalLines;
    if(!lines)return undefined;
    const evaluation=candidate?.options??(searchMode==='implicit'?implicitReferenceOptions(options):options);
    if(candidate?.report&&candidate.options.zone===options.zone)return candidate.report;
    const profile=refinementProfile(candidate?.refinement?.stage,candidate?.refinement?.discounts);
    return (!candidate&&originalReport)||analyzeLayout(lines,{...evaluation,zone:options.zone},snapshot.selection,snapshot,profile);
  },[snapshot,candidate,originalReport,displayMode,showLineMetrics,proofSelection,options,searchMode]);
  const inspectedReport=proofSelection?.side==='Original'?originalReport:resultReport;
  const inspectedLine=inspectedReport?.lines.find(line=>proofSelection?.ranges.some(range=>range.begin<line.end&&range.end>line.begin));
  const analysisMode=displayMode==='analysis';
  const visibleReport=showingResult?resultReport:originalReport;
  const visibleLines=showingResult?candidate?.lines:snapshot?.originalLines;
  const visibleCandidate=showingResult?candidate:undefined;
  const hasLineMetrics=Boolean(visibleLines?.length&&!visibleCandidate?.partial);
  const previewStatus=livePreview?(live.paused?'paused':'live'):visibleCandidate?.status??(snapshot?.demo?'estimated':'captured');
  const hasVariants=!searching&&candidates.some(entry=>!entry.partial);
  const verifying=busy&&status==='Verifying in Affinity…';
  const canVerify=Boolean(snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status==='estimated'&&!busy&&!searching);
  const canApply=Boolean(snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status!=='rejected'&&!busy&&!searching);
  function changeZone(value:number){
    if(!Number.isFinite(value))return;
    const zone=Math.max(.01,Math.min(.5,Math.round(value*1000)/1000));
    if(zone===options.zone)return;
    setOptions(current=>({...current,zone}));
    selectProof(null);
  }
  function updateCandidate(checked:Candidate){
    if(checked.refinement)setRefinements(current=>({...current,[checked.id]:checked}));
    else setCandidates(current=>current.map(entry=>entry.id===checked.id?checked:entry));
  }
  function optimizeParagraph(){
    setPreviewSide('Variant');selectProof(null);
    setSearching(true);setLive({paused:false});setStats(undefined);setCandidates([]);setSelected(0);setVisibleCount(3);
    setRefinements({});setStage(undefined);
    void action(async()=>{
      const words=exceptions.split('\n').map(s=>s.trim()).filter(Boolean);
      const next={...options,exceptions:Object.fromEntries(words.filter(s=>!s.startsWith('!')).map(s=>[s.replaceAll('|',''),s])),forbidden:words.filter(s=>s.startsWith('!')).map(s=>s.slice(1))};
      if(searchMode==='explicit')setOptions(next);
      try{
        const result=await window.flatterwerk.optimize(searchMode==='implicit'?implicitReferenceOptions(options):next,searchMode);
        setRefinements(Object.fromEntries(result.refinements.map(candidate=>[candidate.id,candidate])));
        setCandidates(result.candidates);
        if(searchMode==='implicit')setSelected(result.candidates.findIndex(candidate=>showsHyphenBudget(candidate.options,hyphenBudget)));
      }catch(error){setCandidates([]);throw error;}
    }).finally(()=>{setSearching(false);selectProof(null);});
  }
  function applyCandidate(candidate:Candidate){
    void action(async()=>{
      const result=await window.flatterwerk.apply(candidate.id);
      if('candidate' in result)updateCandidate(result.candidate);
      else{setSnapshot(result.snapshot);setCandidates([]);setSelected(0);}
      setStatus(result.message);
    });
  }
  function inspectLine(line:LineMeasurement,side:'Original'|'Variant'){
    showProof({side,id:'line-'+line.begin,ranges:[{begin:line.begin,end:line.end}]});
  }
  function showProof(selection:ProofSelection|null){
    if(searching&&selection?.side==='Variant')setLive(current=>({...current,paused:true}));
    if(selection){setPreviewSide(selection.side);setSidebarOpen(true);}
    selectProof(selection);
  }
  function chooseVariant(index:number,refined?:Candidate){
    setSelected(index);
    setStage(refined?.refinement?.stage);
    setPreviewSide('Variant');
    selectProof(null);
    const choice=refined??candidates[index];
    setStatus(choice.status==='rejected'?choice.reason??'Affinity could not reproduce this variant.':'');
  }
  function refineVariant(index:number,stage:RefinementStage){
    const refined=refinements[candidates[index].id+'+'.repeat(stage)];
    if(!refined)return;
    chooseVariant(index,refined);
    if(stage===3&&!refined.refinement?.trackingFit)setStatus('No closer rhythm fit within the tracking limit.');
  }
  function chooseHyphenBudget(budget:ImplicitHyphenBudget){
    setHyphenBudget(budget);
    if(originalVariant&&!originalVariant.options.hyphenate)return;
    const row=variantGroups.find(group=>group.hyphenate&&group.hyphenBudget===budget&&group.permissionKey===activeGroup?.permissionKey);
    const rank=activeGroup?.indices.indexOf(selected)??0;
    const index=row?.indices[rank]??row?.indices[0]??candidates.findIndex(candidate=>showsHyphenBudget(candidate.options,budget));
    if(index>=0){
      const refined=activeStage?refinements[candidates[index].id+'+'.repeat(activeStage)]:undefined;
      chooseVariant(index,refined);
    }else{
      setSelected(-1);setStage(undefined);selectProof(null);setStatus('');
    }
  }
  const stagesFor=(index:number)=>([1,2,3] as const).filter(stage=>refinements[candidates[index].id+'+'.repeat(stage)]);
  function renderPreview() {
    if(!snapshot)return <div className="empty" aria-label="No paragraph selected" />;
    const pdf=showingResult?candidate?.pdf:snapshot.baselinePdf;
    const source:LineRailOptions['source']=showingResult?'Result':'Original';
    const preview={snapshot,lines:visibleLines,options:{...(visibleCandidate?.options??candidate?.options??options),zone:options.zone},showBlocks:displayMode==='block',
      showAnalysis:analysisMode&&!visibleCandidate?.partial,onZoneChange:busy?undefined:changeZone,
      proof,side:visibleSide,report:visibleReport,
      rail:hasLineMetrics?{visible:showLineMetrics,source,
        selectedLine:proofSelection?.side===visibleSide?inspectedLine?.line:undefined,
        inspect:(line:LineMeasurement)=>inspectLine(line,visibleSide)}:undefined};
    return pdf?<PdfPreview key={pdf} file={pdf} {...preview}/>:<EstimatedPreview {...preview}/>;
  }
  return <><header>
    <div className="header-left">
      <div className="header-brand"><h1 className="brand">Line Breaker</h1><span className="connection" aria-live="polite">{connected?'Affinity connected':'Affinity disconnected'}</span></div>
      <div className="header-actions" role="group" aria-label="Source actions">
        <button disabled={busy} onClick={() => action(async () => {setSnapshot(await window.flatterwerk.demo());setStats(undefined);setCandidates([]);setStatus('');})}>Example text</button>
        <button disabled={busy} onClick={() => action(async () => {const captured=await window.flatterwerk.capture();setSnapshot(captured);setCandidates([]);setStats(undefined);setConnected(true);})}>Capture selection</button>
        <button disabled={!snapshot||snapshot.demo||busy} title="Remove forced line breaks, discretionary hyphens and no-break restrictions. Preserve paragraphs and typography." onClick={()=>action(async()=>{const result=await window.flatterwerk.resetLineBreaks();setSnapshot(result.snapshot);setCandidates([]);setSelected(0);setStatus(result.message);})}>Reset line breaks</button>
      </div>
    </div>
    <div className="header-actions layout-actions" role="group" aria-label="Layout actions">
      <button className={searching?'optimize-action':'optimize-action primary'} disabled={!searching&&(!snapshot||busy)}
        onClick={()=>{if(searching)void window.flatterwerk.cancel();else optimizeParagraph();}}>
        {searching?'Cancel search':'Optimize paragraph'}
      </button>
      <button disabled={!canVerify} title="Check this variant and show its Affinity preview" onClick={()=>{
        if(!candidate)return;
        setPreviewSide('Variant');selectProof(null);
        void action(async()=>updateCandidate(await window.flatterwerk.verify(candidate.id)));
      }}>Verify in Affinity</button>
      <button title={canApply&&candidate?.status==='estimated'?'Verify the selected variant, then apply':undefined}
        disabled={!canApply} onClick={()=>candidate&&applyCandidate(candidate)}>Apply in Affinity</button>
    </div>
  </header>
  <main><aside className="settings" aria-label="Paragraph settings"><fieldset disabled={busy}>
    <div className="search-modes" role="group" aria-label="Search mode">
      {(['explicit','implicit'] as const).map(mode=><button type="button" key={mode} aria-pressed={searchMode===mode} onClick={()=>{
        if(mode===searchMode)return;
        setSearchMode(mode);setCandidates([]);setSelected(0);setStats(undefined);selectProof(null);setStatus('');
      }}>{mode==='explicit'?'Explicit':'Implicit'}</button>)}
    </div>
    <label>Rhythm<select aria-label="Rhythm" value={options.rhythm} onChange={e => update('rhythm', e.target.value as OptimizerOptions['rhythm'])}><option value="natural">Natural</option><option value="alternating">Alternating — auto</option><option value="short-long">Short → long</option><option value="long-short">Long → short</option><option value="custom">Custom pattern</option></select></label>
    {options.rhythm === 'custom' && <label>Pattern<select value={options.pattern.join(',')} onChange={e => update('pattern', e.target.value.split(',') as OptimizerOptions['pattern'])}><option value="short,long,medium,long,short,medium">Short, long, medium, long, short, medium</option><option value="short,long,long">Short, long, long</option><option value="long,short,short">Long, short, short</option><option value="short,short,long,long">Short, short, long, long</option></select></label>}
    <div className="zone-control"><label>Flatterzone<input aria-label="Flatterzone" type="range" min="1" max="50" step="0.1" value={options.zone * 100} onChange={e=>changeZone(+e.target.value/100)}/></label><div className="pair"><label>mm<input aria-label="Flatterzone millimeters" type="number" min="0.1" step="0.1" value={+(width * options.zone * 25.4 / 72).toFixed(1)} onChange={e=>changeZone(+e.target.value*72/25.4/width)}/></label><label>%<input aria-label="Flatterzone percent" type="number" min="1" max="50" step="0.1" value={+(options.zone * 100).toFixed(1)} onChange={e=>changeZone(+e.target.value/100)}/></label></div></div>
    {snapshot?.frames&&<label className="check"><input type="checkbox" checked={options.allowFrameReflow} onChange={e=>update('allowFrameReflow',e.target.checked)}/>Allow text to move between linked frames</label>}
    {searchMode==='implicit'?<p className="implicit-hint">Each row allows different changes. All rows use the same scoring rules.</p>:<>
    {options.rhythm !== 'natural' && <label>Rhythm strength <strong>{Math.round(options.strength * 100)}%</strong><input aria-label="Rhythm strength" type="range" min="0" max="100" value={options.strength * 100} onChange={e => update('strength', +e.target.value / 100)}/></label>}
    <details><summary>Line breaks</summary>
      <label className="check" title="Penalize word gaps that align across three or more lines"><input type="checkbox" checked={options.avoidRivers} onChange={e => update('avoidRivers', e.target.checked)}/>Avoid space rivers</label>
      <label className="check" title="Use a visibly shorter last line before an unindented paragraph. Before a first-line indent, keep the last line long enough to reach past the indent."><input type="checkbox" checked={options.avoidShortEndings} onChange={e => update('avoidShortEndings', e.target.checked)}/>Clarify paragraph breaks</label>
      <label className="check" title="Keep punctuation, initials, abbreviations, and number–unit pairs with their text"><input type="checkbox" checked={options.preferPunctuation} onChange={e => update('preferPunctuation', e.target.checked)}/>Respect punctuation and word groups</label>
      {(['explicitBreaks', 'preserveLineCount', 'includeFinal'] as const).map(key => <label className="check" key={key}><input type="checkbox" checked={options[key]} onChange={e => update(key, e.target.checked)}/>{{explicitBreaks:'Allow explicit line breaks',preserveLineCount:'Preserve line count',includeFinal:'Include final line in rhythm'}[key]}</label>)}
      <label className="check" title="Give fixed Flatterzone targets more weight and require the selected pattern. When off, the solver can use an even edge."><input type="checkbox" checked={options.anchorRhythm} onChange={e=>update('anchorRhythm',e.target.checked)}/>Anchor rhythm to column edges</label>
      <label>Target tolerance, %<input type="number" min="0" max="20" value={options.tolerance * 100} onChange={e => update('tolerance', +e.target.value / 100)}/></label>
    </details>
    <details><summary>Typography</summary>
      {(['tracking', 'widthScale'] as const).map(key => { const l = options[key]; const factor = key === 'tracking' ? 1 : 100; return <div key={key} className="permission"><label className="check" title={key==='widthScale'?'Glyph width can change once tracking reaches its limit in the same direction.':undefined}><input type="checkbox" checked={l.enabled} disabled={key==='widthScale'&&!options.tracking.enabled} onChange={e => update(key, { ...l, enabled: e.target.checked })}/>{key === 'tracking' ? 'Tracking, 1/1000 em' : 'Glyph width, %'}</label>{l.enabled && <div className="pair">{(['min', 'max'] as const).map(bound => <label key={bound}>{bound}<input aria-label={`${key} ${bound}`} type="number" step={key === 'tracking' ? 1 : .1} value={+(l[bound] * factor).toFixed(2)} onChange={e => update(key, { ...l, [bound]: +e.target.value / factor })}/></label>)}</div>}</div>; })}
      <label className="check"><input type="checkbox" checked={options.perLine} onChange={e => update('perLine', e.target.checked)}/>Allow per-line adjustments</label>
      <label className="check" title="Try calculated tracking and scaling values inside the allowed ranges"><input type="checkbox" checked={options.fitTypography} onChange={e=>update('fitTypography',e.target.checked)}/>Fine-fit tracking and scaling</label>
    </details>
    <details><summary>Hyphenation</summary>
    <label className="check"><input type="checkbox" checked={options.hyphenate} onChange={e => update('hyphenate', e.target.checked)}/>Allow hyphenation</label>
    <fieldset disabled={!options.hyphenate}><label>Language<select aria-label="Language" value={options.language} onChange={e => update('language', e.target.value as OptimizerOptions['language'])}><option value="auto">{detected?`Auto — ${LANGUAGE_LABELS[detected.language]}${detected.source==='fallback'?' (fallback)':''}`:'Auto'}</option><option value="de">German</option><option value="en-us">English (US)</option><option value="en-gb">English (UK)</option></select></label>
    <div className="pair">{(['minPrefix', 'minSuffix'] as const).map(key => <label key={key}>{key === 'minPrefix' ? 'Before hyphen' : 'After hyphen'}<input type="number" min="2" max="10" value={options[key]} onChange={e => update(key, +e.target.value)}/></label>)}</div>
    <label>Hyphens in a row<select value={options.maxHyphens??'unlimited'} onChange={e=>update('maxHyphens',e.target.value==='unlimited'?null:+e.target.value)}>
      <option value="unlimited">Unlimited · prefer fewer</option>{Array.from({length:11},(_,n)=><option key={n} value={n}>{n}</option>)}
    </select></label>
    <label>Hyphens per paragraph<input type="number" min="0" step="1" placeholder="Unlimited" value={options.maxHyphensPerParagraph??''} onChange={event=>{
      const value=event.currentTarget.value;
      if(value==='')update('maxHyphensPerParagraph',undefined);
      else if(Number.isSafeInteger(+value)&&+value>=0)update('maxHyphensPerParagraph',+value);
    }}/></label>
    <label title="One per line; | marks a division, ! forbids division">Word exceptions<textarea placeholder={'typo|graphy\n!word'} value={exceptions} onChange={e => { setExceptions(e.target.value); setCandidates([]); }}/></label></fieldset></details>
    <details><summary>Presets</summary><select aria-label="Saved preset" onChange={e => { if (presets[e.target.value]) { setOptions(validateOptions(presets[e.target.value])); setExceptions([...Object.values(presets[e.target.value].exceptions), ...presets[e.target.value].forbidden.map(w => `!${w}`)].join('\n')); setCandidates([]); } }}><option value="">Load preset</option>{Object.keys(presets).map(name => <option key={name}>{name}</option>)}</select><div className="pair"><input aria-label="Preset name" placeholder="Preset name" value={presetName} onChange={e => setPresetName(e.target.value)}/><button onClick={() => action(async () => { await window.flatterwerk.savePreset(presetName, options); setPresets(await window.flatterwerk.presets()); })}>Save</button></div></details>
    <button onClick={()=>{setOptions(structuredClone(DEFAULTS));setExceptions('');setCandidates([]);setSelected(0);setStatus('Settings reset');}}>Reset settings</button>
    </>}
  </fieldset><p className="app-status" role="status">{status}</p></aside><section className="workspace" aria-label="Layout comparison">
    <div className="previews">
      <section className="preview-panel" aria-label="Text preview">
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
                if(previewMode!=='analysis'){setProofFilters(proofCategories);setProofSeverity('all');selectProof(null);}
                setPreviewMode(mode=>mode==='analysis'?'text':'analysis');
              }}>Analysis</button>
            </div>
          </div>
          {(searching||verifying)&&<span className="search-activity" role="progressbar" aria-label={verifying?'Verification in progress':'Search in progress'} />}
          {snapshot&&<div className="preview-facts">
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
        <div className="preview-surface">
          <div className={snapshot?'specimen-frame':undefined}>
            {renderPreview()}
          </div>
        </div>
      </section>
      <section className="variant-panel" aria-label="Variants">
        <div className="variant-heading"><h3>Variants</h3>
          {searchMode==='implicit'&&hasVariants&&<label className="variant-hyphen-budget">Hyphens per paragraph
            <select value={hyphenBudget??''} disabled={busy} onChange={event=>chooseHyphenBudget(
              IMPLICIT_HYPHEN_BUDGETS.find(budget=>String(budget??'')===event.target.value))}>
              {IMPLICIT_HYPHEN_BUDGETS.map(budget=><option key={budget??'unlimited'} value={budget??''}>{budget??'Unlimited'}</option>)}
            </select>
          </label>}
        </div>
        <div className="variant-panel-body">
          {!hasVariants&&<p className="variant-empty-state">{searching?'Searching for layouts…':snapshot?'Optimize the paragraph to see variants.':'Open example text or capture a selection.'}</p>}
          {searchMode==='implicit'?(hasVariants&&
            <ImplicitVariants rows={visibleGroups} candidates={candidates} selected={selected} stage={activeStage}
              busy={busy} choose={chooseVariant} refine={refineVariant} stagesFor={stagesFor}/>
          ):<div className="candidate-list" role="group" aria-label="Candidates">
            {candidates.slice(0,visibleCount).map((c,index)=>!c.partial&&<div className="variant-split" key={c.id}>
              <button type="button" disabled={busy} aria-pressed={selected===index&&!refinedVariant} onClick={()=>chooseVariant(index)}>
                Variant {index+1} · {c.score.toFixed(2)}<small>{c.breakOnly?'Breaks only · ':''}{c.options.anchorRhythm?'Edge fit · ':''}{c.status==='verified'?'Verified · ':c.status==='rejected'?'Rejected · ':''}{c.lines.length} lines</small>
              </button>
              <VariantStageButton label={'variant '+(index+1)} stage={selected===index?activeStage:undefined}
                busy={busy} choose={stage=>refineVariant(index,stage)} available={stagesFor(index)}/>
            </div>)}
            {candidates.length>visibleCount&&<button className="more-variants" disabled={busy} onClick={()=>setVisibleCount(count=>count+3)}>More variants</button>}
          </div>}
        </div>
      </section>
    </div>
    {snapshot&&candidate&&!candidate.partial&&!searching&&
      <VariantSettings candidate={candidate} snapshot={snapshot} number={(activeGroup?.indices.indexOf(selected)??selected)+1}/>}
    {analysisMode&&visibleReport&&(!livePreview||live.paused)&&<section className="proof-dock" aria-label="Analysis readouts">
      {originalReport&&resultReport&&candidate&&<div className="proof-deltas" aria-label="Change in findings">
        {proofCategories.map(category=>{
          const change=resultReport.summary[category].count-originalReport.summary[category].count;
          const missing=category==='Spacing'&&[originalReport,resultReport].some(report=>report.lines.some(line=>line.spacing.status==='unavailable'));
          return <span key={category}>{category} <b title={missing?'Spacing evidence is incomplete':undefined}>{missing?'—':change>0?'+'+change:change}</b></span>;
        })}
      </div>}
      <AnalysisNotes analysis={visibleReport} side={visibleSide} proof={proof}/>
    </section>}
    {snapshot&&<SearchReadout stats={stats} snapshot={snapshot} candidate={candidate}/>}
  </section>
  <aside className="details" aria-label="Analysis details">
    <button className="sidebar-toggle" type="button" aria-label="Analysis sidebar"
      title={sidebarOpen?'Collapse analysis sidebar':'Open analysis sidebar'} aria-expanded={sidebarOpen} aria-controls="analysis-sidebar"
      onClick={()=>setSidebarOpen(open=>!open)}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor"/><path d="M10 3v10" stroke="currentColor"/></svg>
    </button>
    <div className="sidebar-content" id="analysis-sidebar" hidden={!sidebarOpen}>
    {snapshot&&analysisMode&&<div className="proof-toolbar" role="group" aria-label="Proof filters">
      {proofCategories.map(category=><label key={category} className="proof-filter">
        <input type="checkbox" checked={proofFilters.includes(category)}
          onChange={event=>setProofFilters(current=>event.target.checked?[...current,category]:current.filter(item=>item!==category))}/>
        <span>{category}</span><b>{visibleReport?.summary[category].count??'—'}</b>
      </label>)}
      <div className="proof-filter-actions"><label>Severity
        <select value={proofSeverity} onChange={event=>setProofSeverity(event.target.value as ProofOptions['severity'])}>
          <option value="all">All</option><option value="warning">Warnings and severe</option><option value="severe">Severe</option>
        </select>
      </label>
      <button onClick={()=>{setProofFilters(proofCategories);setProofSeverity('all');selectProof(null);}}>Show all</button></div>
    </div>}
    {analysisMode&&snapshot?.originalLines&&<label>Inspect original line
      <select value={proofSelection?.side==='Original'?inspectedLine?.line??'':''} onChange={event=>{
        const line=event.target.value===''?undefined:snapshot.originalLines?.[+event.target.value];
        if(line)inspectLine(line,'Original');else selectProof(null);
      }}><option value="">Choose a line</option>{snapshot.originalLines.map((line,i)=><option key={line.begin} value={i}>Line {i+1}</option>)}</select>
    </label>}
    {inspectedLine&&<LineFacts row={inspectedLine} side={proofSelection?.side==='Original'?'Original':'Result'}/>}
    {candidate?.rivers!==undefined&&<p className="river-count" title="Estimated tracks of word spaces across three or more lines">Space rivers <b>{candidate.rivers}</b></p>}
    {candidate?.lines&&<details><summary>Result line profile</summary><LineProfile lines={candidate.lines} zone={options.zone}/></details>}
    <details><summary>Affinity</summary><button disabled={busy} onClick={()=>action(async()=>{setConnected((await window.flatterwerk.connect()).connected);})}>Reconnect</button>
    <button disabled={busy} onClick={()=>action(async()=>{const name=await window.flatterwerk.addFont();if(name)setStatus(`Font added: ${name}`);})}>Add font file</button></details>
    </div>
  </aside></main></>;
}
createRoot(document.getElementById('root')!).render(<App/>);


