import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULTS,validateOptions } from '../shared/options';
import { detectLanguage,LANGUAGE_LABELS } from '../core/language';
import type { Candidate, DocumentSnapshot, OptimizerOptions,SearchTelemetry } from '../shared/types';
import './style.css';
import { PdfPreview } from './PdfPreview';
import { LineProfile } from './LineProfile';
import { SearchReadout } from './SearchReadout';
function App() {
  const [options, setOptions] = useState(()=>{try{return validateOptions(JSON.parse(localStorage.getItem('flatterwerk.options')??'null'));}catch{return structuredClone(DEFAULTS);}}); const [snapshot, setSnapshot] = useState<DocumentSnapshot | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]); const [selected, setSelected] = useState(0); const [busy, setBusy] = useState(false);
  const [searching,setSearching]=useState(false);
  const [stats,setStats]=useState<SearchTelemetry>();
  const [texture,setTexture]=useState(()=>localStorage.getItem('linebreaker.texture')!=='off');
  useEffect(()=>{localStorage.setItem('linebreaker.texture',texture?'on':'off');},[texture]);
  const [status, setStatus] = useState(''); const [connected,setConnected]=useState(false);
  const [presets, setPresets] = useState<Record<string, OptimizerOptions>>({}); const [presetName, setPresetName] = useState(''); const [exceptions, setExceptions] = useState(()=>localStorage.getItem('flatterwerk.exceptions')??'');
  const update = <K extends keyof OptimizerOptions>(key: K, value: OptimizerOptions[K]) => { setOptions(o => ({ ...o, [key]: value })); setCandidates([]); };
  useEffect(() => { window.flatterwerk.state().then(s => { setSnapshot(current=>current??s.snapshot); setConnected(s.connected); }).catch(e => setStatus(String(e))); window.flatterwerk.presets().then(setPresets).catch(e=>setStatus(String(e))); const stopProgress=window.flatterwerk.onProgress(p => {setStatus(p.stats?`${p.stats.phase} · line ${Math.max(1,p.stats.line)} · ${p.stats.visited}/${p.stats.total} characters`:p.stage);if(p.stats)setStats(p.stats);});const stopConnection=window.flatterwerk.onConnection(setConnected);const stopCandidates=window.flatterwerk.onCandidates(next=>{setCandidates(next);setSelected(0);});return()=>{stopProgress();stopConnection();stopCandidates();}; }, []);
  useEffect(()=>{localStorage.setItem('flatterwerk.options',JSON.stringify(options));localStorage.setItem('flatterwerk.exceptions',exceptions);},[options,exceptions]);
  async function action(run: () => Promise<unknown>) { setBusy(true); try { await run(); } catch (e) { setStatus((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')); } finally { setBusy(false); } }
  const detected=snapshot?detectLanguage(snapshot):undefined;
  const candidate = candidates[selected]; const width = snapshot?.frame.width ?? 270;
  function renderTokens(text:string){
    if(!texture)return text;
    return text.split(/(\s+)/).filter(Boolean).map((token,index)=>(
      <span key={index} className={/\s/.test(token)?'token-space':'token-word'}>{token}</span>
    ));
  }
  function renderLines(lines?: Candidate['lines'],pdf?:string) {
    if(!snapshot)return <div className="empty" aria-label="No paragraph selected" />;
    if(pdf)return <PdfPreview file={pdf} width={width} height={snapshot.frame.height} zone={options.zone} texture={texture}/>;
    return (
      <div className="paper" role="img" aria-label="Estimated text preview" style={{width:width*1.25,minHeight:snapshot.frame.height*1.25}}>
        <div className="zone" style={{width:`${options.zone*100}%`}} />
        {lines ? lines.map((line,index)=>(
          <div className="line" key={index} style={{position:'absolute',top:line.y*1.25,left:line.x*1.25,fontFamily:snapshot.glyphs[0]?.family,fontSize:(snapshot.glyphs[0]?.size??12)*line.fontScale*1.25,letterSpacing:`${line.tracking/1000}em`,transform:`scaleX(${line.widthScale})`,transformOrigin:'left',whiteSpace:'pre'}}>
            {renderTokens(line.text)}
          </div>
        )) : <div className="sample-text">{renderTokens(snapshot.text)}</div>}
      </div>
    );
  }
  return <><header><h1 className="brand">Line Breaker</h1><span className="connection" aria-live="polite">{connected?'Affinity connected':'Affinity disconnected'}</span><button disabled={busy} onClick={() => action(async () => { setSnapshot(await window.flatterwerk.demo());setStats(undefined); setCandidates([]); setStatus(''); })}>Example text</button><button disabled={busy} onClick={() => action(async () => {const captured=await window.flatterwerk.capture();setSnapshot(captured);setCandidates([]);setStats(undefined);setConnected(true);})}>Capture selection</button><button disabled={!snapshot||snapshot.demo||busy} title="Remove forced line breaks, discretionary hyphens and no-break restrictions. Preserve paragraphs and typography." onClick={()=>action(async()=>{const result=await window.flatterwerk.resetLineBreaks();setSnapshot(result.snapshot);setCandidates([]);setSelected(0);setStatus(result.message);})}>Reset line breaks</button></header>
  <main><aside className="settings" aria-label="Paragraph settings"><fieldset disabled={busy}>
    <label>Rhythm<select aria-label="Rhythm" value={options.rhythm} onChange={e => update('rhythm', e.target.value as OptimizerOptions['rhythm'])}><option value="natural">Natural</option><option value="alternating">Alternating — auto</option><option value="short-long">Short → long</option><option value="long-short">Long → short</option><option value="custom">Custom pattern</option></select></label>
    {options.rhythm === 'custom' && <label>Pattern<select value={options.pattern.join(',')} onChange={e => update('pattern', e.target.value.split(',') as OptimizerOptions['pattern'])}><option value="short,long,medium,long,short,medium">Short, long, medium, long, short, medium</option><option value="short,long,long">Short, long, long</option><option value="long,short,short">Long, short, short</option><option value="short,short,long,long">Short, short, long, long</option></select></label>}
    <div className="zone-control"><label>Flatterzone<input aria-label="Flatterzone" type="range" min="1" max="50" value={options.zone * 100} onChange={e => update('zone', +e.target.value / 100)}/></label><div className="pair"><label>mm<input aria-label="Flatterzone millimeters" type="number" min="0.1" step="0.1" value={+(width * options.zone * 25.4 / 72).toFixed(1)} onChange={e => update('zone', Math.max(.01, Math.min(.5, +e.target.value * 72 / 25.4 / width)))}/></label><label>%<input aria-label="Flatterzone percent" type="number" min="1" max="50" value={+(options.zone * 100).toFixed(1)} onChange={e => update('zone', Math.max(.01, Math.min(.5, +e.target.value / 100)))}/></label></div></div>
    {options.rhythm !== 'natural' && <label>Rhythm strength <strong>{Math.round(options.strength * 100)}%</strong><input aria-label="Rhythm strength" type="range" min="0" max="100" value={options.strength * 100} onChange={e => update('strength', +e.target.value / 100)}/></label>}
    <details><summary>Line breaks</summary>
      <label className="check" title="Penalize word gaps that align across three or more lines"><input type="checkbox" checked={options.avoidRivers} onChange={e => update('avoidRivers', e.target.checked)}/>Avoid space rivers</label>
      <label className="check" title="Penalize very short final lines, especially a single word"><input type="checkbox" checked={options.avoidShortEndings} onChange={e => update('avoidShortEndings', e.target.checked)}/>Avoid short final lines</label>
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
    <div className="pair">{(['minPrefix', 'minSuffix', 'maxHyphens'] as const).map(key => <label key={key}>{key === 'minPrefix' ? 'Before hyphen' : key === 'minSuffix' ? 'After hyphen' : 'In a row'}<input type="number" min={key === 'maxHyphens' ? 0 : 2} max="10" value={options[key]} onChange={e => update(key, +e.target.value)}/></label>)}</div>
    <label title="One per line; | marks a division, ! forbids division">Word exceptions<textarea placeholder={'typo|graphy\n!word'} value={exceptions} onChange={e => { setExceptions(e.target.value); setCandidates([]); }}/></label></fieldset></details>
    <details><summary>Presets</summary><select aria-label="Saved preset" onChange={e => { if (presets[e.target.value]) { setOptions(validateOptions(presets[e.target.value])); setExceptions([...Object.values(presets[e.target.value].exceptions), ...presets[e.target.value].forbidden.map(w => `!${w}`)].join('\n')); setCandidates([]); } }}><option value="">Load preset</option>{Object.keys(presets).map(name => <option key={name}>{name}</option>)}</select><div className="pair"><input aria-label="Preset name" placeholder="Preset name" value={presetName} onChange={e => setPresetName(e.target.value)}/><button onClick={() => action(async () => { await window.flatterwerk.savePreset(presetName, options); setPresets(await window.flatterwerk.presets()); })}>Save</button></div></details>
    <button onClick={()=>{setOptions(structuredClone(DEFAULTS));setExceptions('');setCandidates([]);setSelected(0);setStatus('Settings reset');}}>Reset settings</button>
  </fieldset></aside><section className="workspace" aria-label="Layout comparison">
    {snapshot&&<SearchReadout stats={stats} snapshot={snapshot} candidate={candidate}/>}
    <div className="previews">
      <div className="preview-panel">
        <div className="preview-heading">
          <h3>Original</h3>
          {snapshot&&<button className="texture-toggle" aria-pressed={texture} title="Highlight words and spaces" onClick={()=>setTexture(v=>!v)}>Word / space</button>}
        </div>
        <div className="preview-surface">{renderLines(snapshot?.originalLines,snapshot?.baselinePdf)}</div>
      </div>
      <div className="preview-panel">
        <div className="preview-heading">
          <h3>Result</h3>
          {searching&&<span className="search-activity" role="progressbar" aria-label="Search in progress" />}
          {candidate&&<small>{candidate.lines.length} lines</small>}
          {snapshot&&<span className="badge" data-state={candidate?.partial?'exploring':candidate?.status??'captured'}>{candidate?.partial?'Exploring':candidate?.status==='verified'?'Verified':candidate||snapshot.demo?'Estimated':'Captured'}</span>}
        </div>
        <div className="preview-surface">{renderLines(candidate?.lines??snapshot?.originalLines,candidate?candidate.pdf:snapshot?.baselinePdf)}</div>
      </div>
    </div>
    <div className="candidate-list" role="group" aria-label="Candidates">
      {candidates.map((c,index)=>!c.partial&&<button key={c.id} disabled={busy} aria-pressed={selected===index} className={selected===index?'selected':''} onClick={()=>setSelected(index)}>Variant {index+1}<small>{c.lines.length} lines</small></button>)}
    </div>
  </section>
  <aside className="details"><h2>Lines</h2>{candidate?.rivers!==undefined&&<p className="river-count" title="Estimated tracks of word spaces across three or more lines">Space rivers <b>{candidate.rivers}</b></p>}{(candidate?.lines??snapshot?.originalLines)&&<LineProfile lines={candidate?.lines??snapshot?.originalLines??[]} zone={options.zone}/>}<div className="line-table">{candidate && <table><thead><tr><th>Line</th><th>pt</th><th>Track</th><th title="Horizontal glyph scale">Scale</th></tr></thead><tbody>{candidate.lines.map((l,i) => <tr key={i}><td>{i+1}</td><td>{l.width.toFixed(1)}</td><td>{l.tracking}</td><td>{(l.widthScale*100).toFixed(1)}%</td></tr>)}</tbody></table>}</div><details><summary>Affinity</summary><button disabled={busy} onClick={() => action(async () => {setConnected((await window.flatterwerk.connect()).connected);setStatus('Connected');})}>Reconnect</button><button disabled={busy} onClick={() => action(async () => { const name = await window.flatterwerk.addFont(); if (name) setStatus(`Font added: ${name}`); })}>Add font file</button></details></aside></main>
  <footer><span role="status">{status}</span>{searching ? <button onClick={() => window.flatterwerk.cancel()}>Cancel search</button> : <button className="primary" disabled={!snapshot||busy} onClick={() => {setSearching(true);setStats(undefined);void action(async () => { const parsed = exceptions.split('\n').map(s => s.trim()).filter(Boolean); const next = { ...options, exceptions: Object.fromEntries(parsed.filter(s => !s.startsWith('!')).map(s => [s.replaceAll('|',''),s])), forbidden: parsed.filter(s => s.startsWith('!')).map(s => s.slice(1)) }; setOptions(next);setCandidates([]);setSelected(0);try{setCandidates(await window.flatterwerk.optimize(next));}catch(error){setCandidates([]);throw error;} }).finally(()=>setSearching(false));}}>Optimize paragraph</button>}<button title={!candidate || candidate.status !== 'verified' ? 'Requires Affinity verification' : undefined} disabled={!candidate || candidate.status !== 'verified' || busy} onClick={() => action(async () => {const result=await window.flatterwerk.apply(candidate.id);setSnapshot(result.snapshot);setCandidates([]);setSelected(0);setStatus(result.message);})}>Apply in Affinity</button></footer></>;
}
createRoot(document.getElementById('root')!).render(<App/>);


