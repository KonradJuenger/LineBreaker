import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULTS,validateOptions } from '../shared/options';
import { detectLanguage,LANGUAGE_LABELS } from '../core/language';
import type { Candidate, DocumentSnapshot, OptimizerOptions,SearchTelemetry } from '../shared/types';
import './style.css';
import { PdfPreview } from './PdfPreview';
import { EstimatedPreview } from './EstimatedPreview';
import { LineProfile } from './LineProfile';
import { SearchReadout } from './SearchReadout';
import {LineFacts,proofCategories,type ProofOptions,type ProofSelection} from './PreviewAnalysis';
import {analyzeLayout,type Category} from '../core/layout-analysis';
function App() {
  const [options, setOptions] = useState(()=>{try{return validateOptions(JSON.parse(localStorage.getItem('flatterwerk.options')??'null'));}catch{return structuredClone(DEFAULTS);}}); const [snapshot, setSnapshot] = useState<DocumentSnapshot | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]); const [selected, setSelected] = useState(0); const [busy, setBusy] = useState(false);
  const [visibleCount,setVisibleCount]=useState(3);
  const [searching,setSearching]=useState(false);
  const [stats,setStats]=useState<SearchTelemetry>();
  const [proofSelection,selectProof]=useState<ProofSelection|null>(null);
  const [proofFilters,setProofFilters]=useState<Category[]>(proofCategories);
  const [proofSeverity,setProofSeverity]=useState<ProofOptions['severity']>('all');
  const [previewMode,setPreviewMode]=useState<'text'|'block'|'analysis'>(()=>{
    const saved=localStorage.getItem('linebreaker.previewMode');
    if(saved==='text'||saved==='block'||saved==='analysis')return saved;
    if(localStorage.getItem('linebreaker.analysis')==='on')return 'analysis';
    return localStorage.getItem('linebreaker.texture')==='block'?'block':'text';
  });
  useEffect(()=>{localStorage.setItem('linebreaker.previewMode',previewMode);},[previewMode]);
  const [status, setStatus] = useState(''); const [connected,setConnected]=useState(false);
  const [presets, setPresets] = useState<Record<string, OptimizerOptions>>({}); const [presetName, setPresetName] = useState(''); const [exceptions, setExceptions] = useState(()=>localStorage.getItem('flatterwerk.exceptions')??'');
  const update = <K extends keyof OptimizerOptions>(key: K, value: OptimizerOptions[K]) => { setOptions(o => ({ ...o, [key]: value })); setCandidates([]); };
  useEffect(() => { window.flatterwerk.state().then(s => { setSnapshot(current=>current??s.snapshot); setConnected(s.connected); }).catch(e => setStatus(String(e))); window.flatterwerk.presets().then(setPresets).catch(e=>setStatus(String(e))); const stopProgress=window.flatterwerk.onProgress(p => {setStatus(p.stats?`${p.stats.phase} · line ${Math.max(1,p.stats.line)} · ${p.stats.visited}/${p.stats.total} characters`:p.stage);if(p.stats)setStats(p.stats);});const stopConnection=window.flatterwerk.onConnection(setConnected);const stopCandidates=window.flatterwerk.onCandidates(next=>{setCandidates(next);setSelected(0);});return()=>{stopProgress();stopConnection();stopCandidates();}; }, []);
  useEffect(()=>{localStorage.setItem('flatterwerk.options',JSON.stringify(options));localStorage.setItem('flatterwerk.exceptions',exceptions);},[options,exceptions]);
  async function action(run: () => Promise<unknown>) { setBusy(true); try { await run(); } catch (e) { setStatus((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')); } finally { setBusy(false); } }
  const detected=snapshot?detectLanguage(snapshot):undefined;
  const candidate = candidates[selected]; const width = snapshot?.frame.width ?? 270;
  const proof:ProofOptions={categories:proofFilters,severity:proofSeverity,selection:proofSelection,select:selectProof};
  const originalReport=useMemo(()=>previewMode==='analysis'&&snapshot?.originalLines?
    analyzeLayout(snapshot.originalLines,candidate?.options??options,snapshot.selection,snapshot):undefined,
    [snapshot,candidate?.options,options,previewMode]);
  const inspectedReport=proofSelection?.side==='Original'?originalReport:candidate?.report??originalReport;
  const inspectedLine=inspectedReport?.lines.find(line=>proofSelection?.ranges.some(range=>range.begin<line.end&&range.end>line.begin));
  const verifying=busy&&status==='Verifying in Affinity…';
  const canApply=Boolean(snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status!=='rejected'&&!busy);
  function updateCandidate(checked:Candidate){
    setCandidates(current=>current.map(entry=>entry.id===checked.id?checked:entry));
  }
  function optimizeParagraph(){
    setSearching(true);setStats(undefined);setCandidates([]);setSelected(0);setVisibleCount(3);
    void action(async()=>{
      const words=exceptions.split('\n').map(s=>s.trim()).filter(Boolean);
      const next={...options,exceptions:Object.fromEntries(words.filter(s=>!s.startsWith('!')).map(s=>[s.replaceAll('|',''),s])),forbidden:words.filter(s=>s.startsWith('!')).map(s=>s.slice(1))};
      setOptions(next);
      try{setCandidates(await window.flatterwerk.optimize(next));}catch(error){setCandidates([]);throw error;}
    }).finally(()=>setSearching(false));
  }
  function applyCandidate(candidate:Candidate){
    void action(async()=>{
      const result=await window.flatterwerk.apply(candidate.id);
      if('candidate' in result)updateCandidate(result.candidate);
      else{setSnapshot(result.snapshot);setCandidates([]);setSelected(0);}
      setStatus(result.message);
    });
  }
  function renderLines(lines?:Candidate['lines'],pdf?:string,result?:Candidate,side='Original') {
    if(!snapshot)return <div className="empty" aria-label="No paragraph selected" />;
    const preview={snapshot,lines,options:result?.options??candidate?.options??options,showBlocks:previewMode==='block',showAnalysis:previewMode==='analysis'&&!result?.partial,proof,side,report:result?.report??(!result?originalReport:undefined)};
    return pdf?<PdfPreview file={pdf} {...preview}/>:<EstimatedPreview {...preview}/>;
  }
  return <><header><h1 className="brand">Line Breaker</h1><span className="connection" aria-live="polite">{connected?'Affinity connected':'Affinity disconnected'}</span><button disabled={busy} onClick={() => action(async () => { setSnapshot(await window.flatterwerk.demo());setStats(undefined); setCandidates([]); setStatus(''); })}>Example text</button><button disabled={busy} onClick={() => action(async () => {const captured=await window.flatterwerk.capture();setSnapshot(captured);setCandidates([]);setStats(undefined);setConnected(true);})}>Capture selection</button><button disabled={!snapshot||snapshot.demo||busy} title="Remove forced line breaks, discretionary hyphens and no-break restrictions. Preserve paragraphs and typography." onClick={()=>action(async()=>{const result=await window.flatterwerk.resetLineBreaks();setSnapshot(result.snapshot);setCandidates([]);setSelected(0);setStatus(result.message);})}>Reset line breaks</button></header>
  <main><aside className="settings" aria-label="Paragraph settings"><fieldset disabled={busy}>
    <label>Rhythm<select aria-label="Rhythm" value={options.rhythm} onChange={e => update('rhythm', e.target.value as OptimizerOptions['rhythm'])}><option value="natural">Natural</option><option value="alternating">Alternating — auto</option><option value="short-long">Short → long</option><option value="long-short">Long → short</option><option value="custom">Custom pattern</option></select></label>
    {options.rhythm === 'custom' && <label>Pattern<select value={options.pattern.join(',')} onChange={e => update('pattern', e.target.value.split(',') as OptimizerOptions['pattern'])}><option value="short,long,medium,long,short,medium">Short, long, medium, long, short, medium</option><option value="short,long,long">Short, long, long</option><option value="long,short,short">Long, short, short</option><option value="short,short,long,long">Short, short, long, long</option></select></label>}
    <div className="zone-control"><label>Flatterzone<input aria-label="Flatterzone" type="range" min="1" max="50" value={options.zone * 100} onChange={e => update('zone', +e.target.value / 100)}/></label><div className="pair"><label>mm<input aria-label="Flatterzone millimeters" type="number" min="0.1" step="0.1" value={+(width * options.zone * 25.4 / 72).toFixed(1)} onChange={e => update('zone', Math.max(.01, Math.min(.5, +e.target.value * 72 / 25.4 / width)))}/></label><label>%<input aria-label="Flatterzone percent" type="number" min="1" max="50" value={+(options.zone * 100).toFixed(1)} onChange={e => update('zone', Math.max(.01, Math.min(.5, +e.target.value / 100)))}/></label></div></div>
    {options.rhythm !== 'natural' && <label>Rhythm strength <strong>{Math.round(options.strength * 100)}%</strong><input aria-label="Rhythm strength" type="range" min="0" max="100" value={options.strength * 100} onChange={e => update('strength', +e.target.value / 100)}/></label>}
    <details><summary>Line breaks</summary>
      <label className="check" title="Penalize word gaps that align across three or more lines"><input type="checkbox" checked={options.avoidRivers} onChange={e => update('avoidRivers', e.target.checked)}/>Avoid space rivers</label>
      <label className="check" title="Prefer a visibly shorter ending when the next paragraph has no indent or extra spacing"><input type="checkbox" checked={options.avoidShortEndings} onChange={e => update('avoidShortEndings', e.target.checked)}/>Clarify unindented paragraph breaks</label>
      <label className="check" title="Keep punctuation with its text and favor suitable breaks after punctuation"><input type="checkbox" checked={options.preferPunctuation} onChange={e => update('preferPunctuation', e.target.checked)}/>Respect punctuation</label>
      {(['explicitBreaks', 'preserveLineCount', 'includeFinal'] as const).map(key => <label className="check" key={key}><input type="checkbox" checked={options[key]} onChange={e => update(key, e.target.checked)}/>{{explicitBreaks:'Allow explicit line breaks',preserveLineCount:'Preserve line count',includeFinal:'Include final line in rhythm'}[key]}</label>)}
      <label>Target tolerance, %<input type="number" min="0" max="20" value={options.tolerance * 100} onChange={e => update('tolerance', +e.target.value / 100)}/></label>
    </details>
    <details><summary>Typography</summary>
      {(['tracking', 'widthScale', 'fontScale'] as const).map(key => { const l = options[key]; const factor = key === 'tracking' ? 1 : 100; return <div key={key} className="permission"><label className="check"><input type="checkbox" checked={l.enabled} onChange={e => update(key, { ...l, enabled: e.target.checked })}/>{key === 'tracking' ? 'Tracking, 1/1000 em' : key === 'widthScale' ? 'Glyph width, %' : 'Font size, %'}</label>{l.enabled && <div className="pair">{(['min', 'max'] as const).map(bound => <label key={bound}>{bound}<input aria-label={`${key} ${bound}`} type="number" step={key === 'tracking' ? 1 : .1} value={+(l[bound] * factor).toFixed(2)} onChange={e => update(key, { ...l, [bound]: +e.target.value / factor })}/></label>)}</div>}</div>; })}
      <label className="check"><input type="checkbox" checked={options.perLine} onChange={e => update('perLine', e.target.checked)}/>Allow per-line adjustments</label>
    </details>
    <details><summary>Hyphenation</summary>
    <label className="check"><input type="checkbox" checked={options.hyphenate} onChange={e => update('hyphenate', e.target.checked)}/>Allow hyphenation</label>
    <fieldset disabled={!options.hyphenate}><label>Language<select aria-label="Language" value={options.language} onChange={e => update('language', e.target.value as OptimizerOptions['language'])}><option value="auto">{detected?`Auto — ${LANGUAGE_LABELS[detected.language]}${detected.source==='fallback'?' (fallback)':''}`:'Auto'}</option><option value="de">German</option><option value="en-us">English (US)</option><option value="en-gb">English (UK)</option></select></label>
    <div className="pair">{(['minPrefix', 'minSuffix'] as const).map(key => <label key={key}>{key === 'minPrefix' ? 'Before hyphen' : 'After hyphen'}<input type="number" min="2" max="10" value={options[key]} onChange={e => update(key, +e.target.value)}/></label>)}</div>
    <label>Hyphens in a row<select value={options.maxHyphens??'unlimited'} onChange={e=>update('maxHyphens',e.target.value==='unlimited'?null:+e.target.value)}>
      <option value="unlimited">Unlimited · prefer fewer</option>{Array.from({length:11},(_,n)=><option key={n} value={n}>{n}</option>)}
    </select></label>
    <label title="One per line; | marks a division, ! forbids division">Word exceptions<textarea placeholder={'typo|graphy\n!word'} value={exceptions} onChange={e => { setExceptions(e.target.value); setCandidates([]); }}/></label></fieldset></details>
    <details><summary>Presets</summary><select aria-label="Saved preset" onChange={e => { if (presets[e.target.value]) { setOptions(validateOptions(presets[e.target.value])); setExceptions([...Object.values(presets[e.target.value].exceptions), ...presets[e.target.value].forbidden.map(w => `!${w}`)].join('\n')); setCandidates([]); } }}><option value="">Load preset</option>{Object.keys(presets).map(name => <option key={name}>{name}</option>)}</select><div className="pair"><input aria-label="Preset name" placeholder="Preset name" value={presetName} onChange={e => setPresetName(e.target.value)}/><button onClick={() => action(async () => { await window.flatterwerk.savePreset(presetName, options); setPresets(await window.flatterwerk.presets()); })}>Save</button></div></details>
    <button onClick={()=>{setOptions(structuredClone(DEFAULTS));setExceptions('');setCandidates([]);setSelected(0);setStatus('Settings reset');}}>Reset settings</button>
  </fieldset></aside><section className="workspace" aria-label="Layout comparison">
    {snapshot&&<SearchReadout stats={stats} snapshot={snapshot} candidate={candidate}/>}
    {snapshot&&previewMode==='analysis'&&<div className="proof-toolbar" role="group" aria-label="Proof filters">
      {proofCategories.map(category=><label key={category}><input type="checkbox" checked={proofFilters.includes(category)}
        onChange={event=>setProofFilters(current=>event.target.checked?[...current,category]:current.filter(item=>item!==category))}/>{category}</label>)}
      <label>Severity <select value={proofSeverity} onChange={event=>setProofSeverity(event.target.value as ProofOptions['severity'])}>
        <option value="all">All</option><option value="warning">Warnings and severe</option><option value="severe">Severe</option>
      </select></label>
      <button onClick={()=>{setProofFilters(proofCategories);setProofSeverity('all');selectProof(null);}}>Show all</button>
    </div>}
    {originalReport&&candidate?.report&&previewMode==='analysis'&&<p className="proof-deltas">
      {proofCategories.map(category=>{
        const change=candidate.report!.summary[category].count-originalReport.summary[category].count;
        const missing=category==='Spacing'&&[originalReport,candidate.report!].some(report=>report.lines.some(line=>line.spacing.status==='unavailable'));
        return <span key={category}>{category} <b title={missing?'Spacing evidence is incomplete':undefined}>{missing?'—':change>0?'+'+change:change}</b></span>;
      })}
    </p>}
    <div className="previews">
      <div className="preview-panel">
        <div className="preview-heading">
          <h3>Original</h3>
          {snapshot&&<div className="preview-modes" role="group" aria-label="Preview mode">
            <button aria-pressed={previewMode==='block'} title="Show words as solid blocks" onClick={()=>setPreviewMode(mode=>mode==='block'?'text':'block')}>Block</button>
            <button aria-pressed={previewMode==='analysis'} title="Mark typography issues in both previews" onClick={()=>{
              if(previewMode!=='analysis'){setProofFilters(proofCategories);setProofSeverity('all');selectProof(null);}
              setPreviewMode(mode=>mode==='analysis'?'text':'analysis');
            }}>Analysis</button>
          </div>}
        </div>
        <div className="preview-surface">{renderLines(snapshot?.originalLines,snapshot?.baselinePdf)}</div>
      </div>
      <div className="preview-panel">
        <div className="preview-heading">
          <h3>Result</h3>
          {(searching||verifying)&&<span className="search-activity" role="progressbar" aria-label={verifying?'Verification in progress':'Search in progress'} />}
          {candidate&&<small>{candidate.lines.length} lines</small>}
          {snapshot&&<span className="badge" data-state={candidate?.partial?'exploring':candidate?.status??'captured'}>{candidate?.partial?'Exploring':candidate?.status==='verified'?'Verified':candidate?.status==='rejected'?'Rejected':candidate||snapshot.demo?'Estimated':'Captured'}</span>}
        </div>
        <div className="preview-surface">{renderLines(candidate?.lines??snapshot?.originalLines,candidate?candidate.pdf:snapshot?.baselinePdf,candidate,'Variant')}</div>
      </div>
    </div>
    <div className="candidate-list" role="group" aria-label="Candidates">
      {candidates.slice(0,visibleCount).map((c,index)=>!c.partial&&<button key={c.id} disabled={busy} aria-pressed={selected===index} className={selected===index?'selected':''} onClick={()=>{setSelected(index);selectProof(null);setStatus(c.status==='rejected'?c.reason??'Affinity could not reproduce this variant.':'');}}>Variant {index+1}<small>{c.breakOnly?'Breaks only · ':''}{c.status==='verified'?'Verified · ':c.status==='rejected'?'Rejected · ':''}{c.lines.length} lines</small></button>)}
      {candidates.length>visibleCount&&<button className="more-variants" disabled={busy} onClick={()=>setVisibleCount(count=>count+3)}>More variants</button>}
    </div>
  </section>
  <aside className="details">
    <h2>Lines</h2>
    {candidate?.rivers!==undefined&&<p className="river-count" title="Estimated tracks of word spaces across three or more lines">Space rivers <b>{candidate.rivers}</b></p>}
    {(candidate?.lines??snapshot?.originalLines)&&<LineProfile lines={candidate?.lines??snapshot?.originalLines??[]} zone={options.zone}/>}
    <div className="line-table">{(candidate?.lines??(previewMode==='analysis'?snapshot?.originalLines:undefined))&&
      <table><thead><tr><th>Line</th><th>pt</th><th>Track</th><th title="Horizontal glyph scale">Scale</th></tr></thead>
        <tbody>{(candidate?.lines??snapshot?.originalLines??[]).map((line,i)=><tr key={line.begin}>
          <td>{previewMode==='analysis'&&!candidate?.partial?<button aria-label={'Inspect line '+(i+1)} onClick={()=>{
            selectProof({side:candidate?'Variant':'Original',id:'line-'+line.begin,ranges:[{begin:line.begin,end:line.end}]});
          }}>{i+1}</button>:i+1}</td>
          <td>{line.width.toFixed(1)}</td><td>{line.tracking}</td><td>{(line.widthScale*100).toFixed(1)}%</td>
        </tr>)}</tbody>
      </table>}
    </div>
    {previewMode==='analysis'&&inspectedLine&&<LineFacts row={inspectedLine}/>}
    <details><summary>Affinity</summary><button disabled={busy} onClick={()=>action(async()=>{setConnected((await window.flatterwerk.connect()).connected);})}>Reconnect</button>
    <button disabled={busy} onClick={()=>action(async()=>{const name=await window.flatterwerk.addFont();if(name)setStatus(`Font added: ${name}`);})}>Add font file</button></details>
  </aside></main>
  <footer>
    <span role="status" title={status}>{status}</span>
    {searching?<button onClick={()=>window.flatterwerk.cancel()}>Cancel search</button>:<button className="primary" disabled={!snapshot||busy} onClick={optimizeParagraph}>Optimize paragraph</button>}
    {snapshot&&!snapshot.demo&&candidate&&!candidate.partial&&candidate.status==='estimated'&&<button disabled={busy} title="Check this variant and show its Affinity preview" onClick={()=>action(async()=>updateCandidate(await window.flatterwerk.verify(candidate.id)))}>Verify in Affinity</button>}
    <button title={canApply&&candidate?.status==='estimated'?'Verify the selected variant, then apply':undefined} disabled={!canApply} onClick={()=>candidate&&applyCandidate(candidate)}>Apply in Affinity</button>
  </footer></>;
}
createRoot(document.getElementById('root')!).render(<App/>);


