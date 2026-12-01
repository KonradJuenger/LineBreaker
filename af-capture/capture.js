'use strict';
// Diagnostic only. Place alongside JSLib's modules in an Affinity script bundle.
const { Document } = require('/document.js');
function main() {
  const doc = Document.current;
  if (!doc) throw new Error('Open an Affinity document first.');
  const frame = doc.selection.nodes.filter(n => n.isFrameTextNode).first;
  if (!frame) throw new Error('Select one rectangular text frame.');
  if (frame.textFrameInterface.isMultiFrameTextFlow) throw new Error('Linked frames are not supported.');
  const story = frame.story;
  const fonts = [];
  for (const run of story.getGlyphAttRunsFrom(0)) {
    const a = run.glyphAtts;
    fonts.push({ begin: run.begin, end: run.end, family: a.font.familyName, postscript: a.font.postscriptName, sizePt: a.height * 72 / doc.dpi, trackingRaw: a.characterSpacing, scaleXRaw: a.scaleX });
  }
  const report = { diagnostic: true, dpi: doc.dpi, text: story.text, box: { width: frame.baseBox.width, height: frame.baseBox.height }, fonts };
  console.log(JSON.stringify(report, null, 2));
  alert('Frame diagnostics written to the script console. No document changes were made.');
}
module.exports.main = main;
