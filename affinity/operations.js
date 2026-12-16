'use strict';
// Every operation is finite and uses only Affinity's built-in SDK.
function flatterwerkOperation(input) {
  const { Document, NewDocumentOptions, FileExportOptions, FileExportArea } = require('/document.js');
  const { Application } = require('/application.js');
  const { Selection, TextSelection, SubSelectionType } = require('/selections.js');
  const { DocumentCommand, CompoundCommandBuilder } = require('/commands.js');
  const { StoryDelta } = require('/storydelta.js');
  const { GlyphAttDoubleType, ParagraphAlignXType, HardBreakType } = require('affinity:story');
  const { Rectangle } = require('/geometry.js');
  const { StoryBuilder } = require('/storybuilder.js');
  const { FrameTextNodeDefinition } = require('/nodes.js');
  const { CharGlyph } = require('/glyphs.js');
  const { SolidFill } = require('/fills.js');
  const { TextFlowOverflowState } = require('/textflow.js');
  const round = x => Math.round(x * 1000000) / 1000000;
  const eq = (a,b) => a && b && a.value === b.value;
  function signature(object) {
    const result={};
    for(const key of Object.getOwnPropertyNames(Object.getPrototypeOf(object))) {
      const descriptor=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(object),key);
      if(!descriptor.get||key==='handle')continue;
      let value;try{value=object[key];}catch{continue;}
      if(value===null||['number','string','boolean'].includes(typeof value))result[key]=value;
      else if(value&&['number','string'].includes(typeof value.value))result[key]=value.value;
    }
    return result;
  }
  function walk(node, test) { if (test(node)) return node; for (const child of node.children) { const result = walk(child, test); if (result) return result; } return null; }
  function findSource(target) {
    const doc = Document.all.find(d => d.sessionUuid === target.documentId);
    if (!doc) throw new Error('The captured document was closed. Capture again.');
    const frame = walk(doc.rootNode, n => String(n.nodeId) === target.nodeId);
    if (!frame) throw new Error('The captured frame was removed. Capture again.');
    return { doc, frame };
  }
  function flowFrames(frame) {
    const textFrame=frame.textFrameInterface;
    return textFrame.isMultiFrameTextFlow?textFrame.textFlowNodes.slice().sort((a,b)=>a.textFrameInterface.textFlowIndex-b.textFrameInterface.textFlowIndex):[frame];
  }
  function getSnapshot(doc, frame, chainMember=false) {
    if (!frame.isFrameTextNode) throw new Error('Select one rectangular text frame.');
    const chain=chainMember?[frame]:flowFrames(frame);
    if(chain.length>1){
      const members=chain.map(node=>getSnapshot(doc,node,true));
      // Preview coordinates follow story order, independently of page positions.
      const first=members[0],scale=72/doc.dpi;
      let top=0;
      first.frames=members.map((m,i)=>{const entry={nodeId:m.target.nodeId,top:round(top),width:m.frame.width,height:m.frame.height,begin:first.positions.indexOf(chain[i].textFrameInterface.textBegin)};top+=m.frame.height+24;return entry;});
      first.frame={width:Math.max(...first.frames.map(f=>f.width)),height:round(top-24)};
      first.rawBox={x:0,y:0,width:first.frame.width/scale,height:first.frame.height/scale};
      first.fingerprint=JSON.stringify(members.map(m=>[m.target.nodeId,m.fingerprint]));
      return first;
    }
    if (frame.textFrameInterface.hasScaledText) throw new Error('Scaled text frames are not supported yet.');
    const xf = frame.baseToSpreadTransform.decompose();
    // Resizing a frame changes its base transform without scaling its text.
    // Its spread bounds are the real container size; baseBox is historical.
    if (Math.abs(xf.rotation) > .00001 || Math.abs(xf.shear) > .00001 || xf.scaleX <= 0 || xf.scaleY <= 0) throw new Error('Rotated, sheared or mirrored frames are not supported yet.');
    const local=frame.localToSpreadTransform.decompose();
    if(Math.abs(local.rotation)>.00001||Math.abs(local.shear)>.00001||Math.abs(local.scaleX-1)>.00001||Math.abs(local.scaleY-1)>.00001)throw new Error('Frames inside transformed groups are not supported yet.');
    const story = frame.story; if (!story.length) throw new Error('The selected frame is empty.');
    const scale = 72 / doc.dpi;
    let text = ''; const positions = [0]; const offsets = [0];
    for (let pos = 0; pos < story.length; pos++) {
      const glyph = story.getGlyph(pos);
      let str;
      if(glyph.isFillerTextGlyph)throw new Error('Expand filler text in Affinity: Text → Expand → Expand Field, then capture again.');
      if (glyph.isCharGlyph) str = String.fromCodePoint(glyph.char32).replace(/[\r\u2029]/g, '\n');
      else if (glyph.isParagraphBreak) str = '\n';
      else if (eq(glyph.hardBreakType,HardBreakType.Line)) str = '\u2028';
      else throw new Error(`Unsupported text field or special glyph at position ${pos}.`);
      if (/\t/.test(str)) throw new Error('Tabs are not supported yet.');
      text += str;
      for (let j = 1; j < str.length; j++) positions.push(-1);
      positions.push(pos + 1); offsets.push(text.length);
    }
    const glyphs = [];const languageHints=[];
    for (const run of story.getGlyphAttRunsFrom(0)) {
      const a = run.glyphAtts;
      const fill=a.brushFill.fill;
      const color=fill instanceof SolidFill?fill.colour.getRGBA8(true):undefined;
      glyphs.push({ begin:offsets[run.begin], end:offsets[run.end], family:a.font.familyName, postscript:a.font.postscriptName, style:a.font.traitsName, size:round(a.height*scale), tracking:round(a.characterSpacing*1000),scaleX:a.scaleX,scaleY:a.scaleY,color });
      const language=a.hyphenationLanguageId||a.spellingLanguageId;
      if(language)languageHints.push({begin:offsets[run.begin],end:offsets[run.end],language:String(language)});
    }
    const paragraphs = []; let begin=0;
    while (begin < text.length) {
      const newline = text.indexOf('\n',begin); const end = newline < 0 ? text.length : newline+1;
      const a = story.getParagraphAtts(positions[begin]);
      if (!eq(a.alignXType, ParagraphAlignXType.Left)) throw new Error('Use left-aligned text before capturing.');
      const size = Math.max(...glyphs.filter(g=>g.begin<end&&g.end>begin).map(g=>g.size));
      const leading = a.absoluteLeading > 0 ? a.absoluteLeading*scale : size*(a.relativeLeading || 1.2);
      paragraphs.push({begin,end,left:round(a.leftIndent*scale),right:round(a.rightIndent*scale),first:round(a.firstLineIndent*scale),leading:round(leading),before:round(a.spaceBefore*scale),after:round(a.spaceAfter*scale)});
      begin=end;
    }
    const box=frame.getSpreadBaseBox();
    let selection={begin:0,end:text.length};
    const sub=doc.selection.getFirstSubSelectionOfType(SubSelectionType.Text);
    if(sub&&!sub.isEmpty){
      if(sub.rangeCount!==1)throw new Error('Use one continuous text selection.');
      const range=sub.getRange(0);const start=offsets[Math.min(range.begin,range.end)],stop=offsets[Math.max(range.begin,range.end)];
      const first=paragraphs.find(p=>start>=p.begin&&start<p.end),last=paragraphs.find(p=>stop-1>=p.begin&&stop-1<p.end);
      if(first&&last)selection={begin:first.begin,end:last.end};
    }
    const snapshot={ version:1,id:doc.sessionUuid+':'+String(frame.nodeId),name:doc.title,text,positions,glyphs,paragraphs,selection,languageHints,frame:{width:round(box.width*scale),height:round(box.height*scale)},dpi:doc.dpi,warnings:[],target:{documentId:doc.sessionUuid,nodeId:String(frame.nodeId),history:doc.history.position},rawBox:{x:round(box.x),y:round(box.y),width:round(box.width),height:round(box.height)} };
    const attributes={glyphs:[],paragraphs:[],frame:signature(frame.textFrameInterface)};
    for(const run of story.getGlyphAttRunsFrom(0))attributes.glyphs.push([run.begin,run.end,signature(run.glyphAtts)]);
    for(const run of story.getParagraphAttRunsFrom(0))attributes.paragraphs.push([run.begin,run.end,signature(run.paragraphAtts)]);
    snapshot.fingerprint=JSON.stringify({text,glyphs,paragraphs,box:snapshot.rawBox,attributes});
    return snapshot;
  }
  function assertSource(snapshot,doc,frame) {
    if (getSnapshot(doc,frame).fingerprint!==snapshot.fingerprint) throw new Error('The document changed. Capture again before optimizing or applying.');
  }
  function rightInkOverhangs(doc,frame) {
    return flowFrames(frame).map(node=>{
      const box=node.getExactSpreadBaseBox(),ink=node.getExactSpreadVisibleBox(false,false);
      if(!(ink.width>0&&ink.height>0))return 0;
      // Compare native ink in points at the same precision across spread origins.
      return Math.max(0,Math.round((ink.x+ink.width-box.x-box.width)*72/doc.dpi*1000)/1000);
    });
  }
  function overflowReason(doc,frame,sourceOverhangs) {
    const flow=frame.textFrameInterface.textFlow;
    if(eq(flow.getOverflowInfo().state,TextFlowOverflowState.Warn))return 'Affinity reports overset text.';
    // Preserve existing ink overhang, including optical alignment, in each frame.
    const index=rightInkOverhangs(doc,frame).findIndex((overhang,i)=>overhang>sourceOverhangs[i]);
    if(index>=0)return sourceOverhangs.length>1?`Text extends past the right edge of frame ${index+1}.`:'Text extends past the right edge of its frame.';
  }
  function exportPdf(doc,frame,path) {
    const chain=flowFrames(frame);
    if(chain.length>1){
      let top=0;const parts=[];
      for(let i=0;i<chain.length;i++){
        const node=chain[i],box=node.getSpreadBaseBox(),scale=72/doc.dpi;
        const pdf=path.replace(/\.pdf$/i,'-'+i+'.pdf');
        exportSinglePdf(doc,node,pdf);
        parts.push({pdf,top:round(top),width:round(box.width*scale),height:round(box.height*scale)});
        top+=box.height*scale+24;
      }
      input.exportParts=parts;return path;
    }
    exportSinglePdf(doc,frame,path);return path;
  }
  function exportSinglePdf(doc,frame,path) {
    const selection=Selection.create(doc,frame);
    const presets=FileExportOptions.allPresetNames;
    const preset=presets.find(p=>p==='PDF (for export)') || presets.find(p=>/PDF/i.test(p)&&/export|print/i.test(p)) || presets.find(p=>/PDF/i.test(p));
    if(!preset)throw new Error('No PDF export preset is available.');
    const originalSelection=doc.selection;
    let records;
    // The exporter uses the active selection. Preview commands keep this out of undo history.
    try{doc.executeCommand(DocumentCommand.createSetSelection(selection),true);records=doc.export(path,FileExportOptions.createWithPresetName(preset),FileExportArea.createForSelection(selection));}
    finally{doc.executeCommand(DocumentCommand.createSetSelection(originalSelection),true);}
    for(const r of records.all)if(!r.isSuccess)throw new Error(r.errorMessage||'PDF export failed.');
    return path;
  }
  function select(doc,frame,begin,end) {
    const selection=Selection.create(doc,frame);selection.addSubSelectionForNode(frame,TextSelection.create([{begin,end}]));return selection;
  }
  function patch(doc,frame,snapshot,candidate) {
    const builder=CompoundCommandBuilder.create(); const story=frame.story;
    const lines=candidate.lines.filter(line=>line.begin>=snapshot.selection.begin&&line.begin<snapshot.selection.end);
    const edits=[];
    const retained=(snapshot.reflowBreaks||[]).filter(pos=>pos<snapshot.selection.begin||pos>=snapshot.selection.end);
    for(const pos of snapshot.reflowBreaks||[])if(pos>=snapshot.selection.begin&&pos<snapshot.selection.end)builder.addCommand(DocumentCommand.createSetText(select(doc,frame,snapshot.positions[pos],snapshot.positions[pos+1]),' '));
    builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,snapshot.positions[snapshot.selection.begin],snapshot.positions[snapshot.selection.end]),StoryDelta.createIsNoBreak(false)));
    const narrowed=new Set();
    for(const line of lines){
      if(!line.measureInset||narrowed.has(line.paragraph))continue;
      const paragraph=snapshot.paragraphs[line.paragraph];
      if(paragraph.begin<snapshot.selection.begin||paragraph.end>snapshot.selection.end)throw new Error('A narrower measure requires a whole paragraph.');
      const begin=snapshot.positions[paragraph.begin],end=snapshot.positions[paragraph.end];
      for(const run of story.getParagraphAttRunsFrom(begin)){
        const from=Math.max(run.begin,begin),to=Math.min(run.end,end);
        if(from>=to)break;
        const value=run.paragraphAtts.rightIndent+line.measureInset*doc.dpi/72;
        builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,from,to),StoryDelta.createRightIndent(value)));
      }
      narrowed.add(line.paragraph);
    }
    // Keep source attributes; override only explicitly permitted dimensions.
    for(const line of lines) {
      for(const run of story.getGlyphAttRunsFrom(snapshot.positions[line.begin])) {
        const begin=Math.max(run.begin,snapshot.positions[line.begin]),end=Math.min(run.end,snapshot.positions[line.end]);
        if(begin>=end)break;
        const deltas=[]; const a=run.glyphAtts;
        if(line.tracking) deltas.push(StoryDelta.createGlyphDouble(GlyphAttDoubleType.CharacterSpacing,a.characterSpacing+line.tracking/1000));
        if(line.widthScale!==1) deltas.push(StoryDelta.createGlyphDouble(GlyphAttDoubleType.ScaleX,a.scaleX*line.widthScale));
        // Protect each planned fragment; line boundaries remain eligible to reflow.
        deltas.push(StoryDelta.createIsNoBreak(true));
        builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,begin,end),StoryDelta.createComposite(deltas)));
      }
    }
    builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,snapshot.positions[snapshot.selection.begin],snapshot.positions[snapshot.selection.end]),StoryDelta.createIsAutoHyphenate(false)));
    for(const line of [...lines].reverse()) {
      if(!line.final&&line.end<snapshot.text.length){
        if(line.hyphen) {
          const pos=snapshot.positions[line.end];
          if(snapshot.text[line.end]!=='\u00ad'){builder.addCommand(DocumentCommand.createInsertGlyph(select(doc,frame,pos,pos),CharGlyph.create(0x00ad)));edits.push({start:line.end,delta:1,break:false});}
          builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,pos,pos+1),StoryDelta.createIsNoBreak(false)));
        }else if(line.breakKind==='literal hyphen'&&line.next===line.end){
          // Releasing only the hyphen can leave it on a line by itself.
          const from=Math.max(line.begin,line.end-2),to=Math.min(snapshot.selection.end,line.end+1);
          builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,snapshot.positions[from],snapshot.positions[to]),StoryDelta.createIsNoBreak(false)));
        }else if(candidate.options.explicitBreaks){
          builder.addCommand(DocumentCommand.createSetText(select(doc,frame,snapshot.positions[line.end],snapshot.positions[line.next]),'\u2028'));
          edits.push({start:line.end,delta:1-(line.next-line.end),break:true});
        }
      }
      // Affinity can use a soft hyphen even inside a fragment marked No Break.
      // Keep the chosen line-ending hyphen and remove competing marks inside the line.
      for(let pos=line.end-1;pos>=line.begin;pos--){
        if(snapshot.text[pos]!=='\u00ad')continue;
        builder.addCommand(DocumentCommand.createSetText(select(doc,frame,snapshot.positions[pos],snapshot.positions[pos+1]),''));
        edits.push({start:pos,delta:-1,break:false});
      }
    }
    doc.executeCommand(builder.createCommand());
    const shift=pos=>edits.filter(e=>e.start<pos).reduce((sum,e)=>sum+e.delta,0);
    return [...retained.map(pos=>pos+shift(pos)),...edits.filter(e=>e.break).map(e=>e.start+shift(e.start))].sort((a,b)=>a-b);
  }
  function scratch(doc,frame,snapshot,candidate,path) {
    const options=NewDocumentOptions.createDefault(); options.dpi=doc.dpi;options.width=snapshot.rawBox.width+100;options.height=snapshot.rawBox.height+100;
    const temp=Document.create(options);
    try {
      const sb=StoryBuilder.create().setToFrameTextDefaultStyle(doc.dpi,doc.format);
      sb.addText(snapshot.text);
      temp.addNode(FrameTextNodeDefinition.createFromStoryBuilder(new Rectangle(0,0,snapshot.frames ? snapshot.frames[0].width/(72/doc.dpi) : snapshot.rawBox.width,(snapshot.frames ? snapshot.frames[0].height/(72/doc.dpi) : snapshot.rawBox.height)),sb));
      const target=temp.selection.nodes.toArray().find(n=>n.isFrameTextNode) || walk(temp.rootNode,n=>n.isFrameTextNode);
      let previous=target;
      for(const member of (snapshot.frames||[]).slice(1)){
        const empty=StoryBuilder.create().setToFrameTextDefaultStyle(doc.dpi,doc.format);
        temp.addNode(FrameTextNodeDefinition.createFromStoryBuilder(new Rectangle(0,member.top/(72/doc.dpi),member.width/(72/doc.dpi),member.height/(72/doc.dpi)),empty));
        const next=temp.selection.nodes.toArray().find(n=>n.isFrameTextNode);
        temp.executeCommand(DocumentCommand.createLinkTextFrame(previous,next));previous=next;
      }
      for(const run of frame.story.getGlyphAttRunsFrom(0)) temp.formatText(StoryDelta.createFromGlyphAtts(run.glyphAtts),select(temp,target,run.begin,run.end));
      for(const run of frame.story.getParagraphAttRunsFrom(0)) temp.formatText(StoryDelta.createFromParagraphAtts(run.paragraphAtts),select(temp,target,run.begin,run.end));
      if(candidate)patch(temp,target,snapshot,candidate);
      const overflow=candidate?overflowReason(temp,target,rightInkOverhangs(doc,frame)):undefined;
      exportPdf(temp,target,path);
      return {pdf:path,parts:input.exportParts,overflow};
    } finally { temp.close(); }
  }
  if(input.kind==='environment') return {desktop:Application.userDesktopPath,version:'3.3',presets:FileExportOptions.allPresetNames};
  if(input.kind==='capture') {
    let doc,frame;
    if(input.target){const found=findSource(input.target);doc=found.doc;frame=found.frame;}
    else{doc=Document.current;if(!doc)throw new Error('Open a document in Affinity.');const nodes=doc.selection.nodes.toArray();if(nodes.length!==1)throw new Error('Select one text frame in Affinity.');frame=nodes[0];}
    const snapshot=getSnapshot(doc,frame);
    if(input.paragraphRange){const first=snapshot.paragraphs[input.paragraphRange.first],last=snapshot.paragraphs[input.paragraphRange.last];if(!first||!last)throw new Error('Paragraphs changed. Capture again.');snapshot.selection={begin:first.begin,end:last.end};}
    snapshot.baselinePdf=exportPdf(doc,frame,input.path);
    snapshot.pdfParts=input.exportParts;
    return snapshot;
  }
  const {doc,frame}=findSource(input.snapshot.target);
  if(input.kind==='resetLineBreaks') {
    assertSource(input.snapshot,doc,frame);
    const spread=frame.textFrameInterface.spreadNode;
    if(!spread.isSameNode(doc.currentSpread))doc.executeCommand(DocumentCommand.createSetCurrentSpread(spread));
    // Read the native text: captured optimizer-owned breaks may be normalized to spaces.
    const source=getSnapshot(doc,frame),scope=input.snapshot.selection;
    const first=source.paragraphs.findIndex(p=>scope.begin>=p.begin&&scope.begin<p.end);
    const last=source.paragraphs.findIndex(p=>scope.end-1>=p.begin&&scope.end-1<p.end);
    const builder=CompoundCommandBuilder.create(),edits=[];
    builder.addCommand(DocumentCommand.createFormatText(select(doc,frame,source.positions[scope.begin],source.positions[scope.end]),StoryDelta.createIsNoBreak(false)));
    let breaks=0,hyphens=0;
    for(let i=scope.end-1;i>=scope.begin;i--){
      const char=source.text[i];
      if(char!=='\u2028'&&char!=='\u00ad')continue;
      // Join words across discretionary hyphens, and join explicit lines with a space.
      const replacement=char==='\u00ad'||/[ \n\u2028]/.test(source.text[i-1]??'')||/[ \n]/.test(source.text[i+1]??'')?'':' ';
      builder.addCommand(DocumentCommand.createSetText(select(doc,frame,source.positions[i],source.positions[i+1]),replacement));
      edits.push({start:i,delta:replacement.length-1});
      if(char==='\u2028')breaks++;else hyphens++;
    }
    const history=doc.history.position;
    try{
      doc.executeCommand(builder.createCommand());
      const current=getSnapshot(doc,frame);
      const shift=pos=>edits.filter(e=>e.start<pos).reduce((sum,e)=>sum+e.delta,0);
      const reflowBreaks=(input.snapshot.reflowBreaks||[]).filter(pos=>pos<scope.begin||pos>=scope.end).map(pos=>pos+shift(pos));
      return {id:current.id,target:current.target,paragraphRange:{first,last},text:current.text,reflowBreaks,breaks,hyphens};
    }catch(error){if(doc.history.position===history+1)doc.history.undo();throw error;}
  }
  if(input.kind==='evaluate') {assertSource(input.snapshot,doc,frame);return scratch(doc,frame,input.snapshot,input.candidate,input.path);}
  if(input.kind==='apply') {
    assertSource(input.snapshot,doc,frame);
    const spread=frame.textFrameInterface.spreadNode;
    if(!spread.isSameNode(doc.currentSpread))doc.executeCommand(DocumentCommand.createSetCurrentSpread(spread));
    const history=doc.history.position;
    const sourceOverhangs=rightInkOverhangs(doc,frame);
    try {const reflowBreaks=patch(doc,frame,input.snapshot,input.candidate);const overflow=overflowReason(doc,frame,sourceOverhangs);exportPdf(doc,frame,input.path);return {pdf:input.path,parts:input.exportParts,overflow,historyBefore:history,historyAfter:doc.history.position,documentId:doc.sessionUuid,reflowBreaks,text:getSnapshot(doc,frame).text};}
    catch(error){if(doc.history.position===history+1)doc.history.undo();throw error;}
  }
  if(input.kind==='rollback') {
    if(doc.history.position!==input.historyAfter)throw new Error('Document changed after Apply; automatic rollback was stopped. Use Affinity Undo.');
    doc.history.undo();return {rolledBack:true};
  }
  throw new Error('Unknown Flatterwerk operation.');
}
