export const fixtureSource=`function flatterwerkOperation(input){
const {Document,NewDocumentOptions}=require('/document.js');
if(input.close){const d=Document.all.find(d=>d.sessionUuid===input.close);if(d)d.close();return true;}
if(input.undo){const d=Document.all.find(d=>d.sessionUuid===input.undo);d.history.undo();return true;}
const {StoryBuilder}=require('/storybuilder.js');const {StoryDelta}=require('/storydelta.js');
const {GlyphAttDoubleType,ParagraphAlignXType}=require('affinity:story');
const {FrameTextNodeDefinition}=require('/nodes.js');const {Rectangle}=require('/geometry.js');
const o=NewDocumentOptions.createDefault();o.dpi=300;o.width=1400;o.height=1800;const d=Document.create(o);
const sb=StoryBuilder.create().setToFrameTextDefaultStyle(d.dpi,d.format).applyGlyphDelta(StoryDelta.createFamilyName('Georgia')).applyGlyphDelta(StoryDelta.createGlyphDouble(GlyphAttDoubleType.Height,50)).applyParagraphDelta(StoryDelta.createAlignX(ParagraphAlignXType.Left));
if(input.font)sb.applyGlyphDelta(StoryDelta.createPostscriptName(input.font));
sb.addText(input.text||'Typography gives language a visible rhythm. A deliberate alternation of short and long lines brings structure to a paragraph, while a quieter edge suits continuous reading. The best setting depends on the words, the typeface, and the space available.');
d.addNode(FrameTextNodeDefinition.createFromStoryBuilder(new Rectangle(30,30,input.resize?500:(input.width||1000),input.resize?600:(input.linked?250:1300)),sb));
if(input.resize){const {DocumentCommand}=require('/commands.js');const {Transform}=require('/geometry.js');d.executeCommand(DocumentCommand.createTransform(d.selection,Transform.createScale(2,1300/600)));}
const frame=d.selection.nodes.toArray().find(n=>n.isFrameTextNode);
if(input.linked){
 const {DocumentCommand}=require('/commands.js');const {Selection}=require('/selections.js');
 const empty=StoryBuilder.create().setToFrameTextDefaultStyle(d.dpi,d.format);
 d.addNode(FrameTextNodeDefinition.createFromStoryBuilder(new Rectangle(input.secondX??30,input.secondY??400,input.secondWidth??1000,1000),empty));
 const next=d.selection.nodes.toArray().find(n=>n.isFrameTextNode);
 d.executeCommand(DocumentCommand.createLinkTextFrame(frame,next));
 d.executeCommand(DocumentCommand.createSetSelection(Selection.create(d,input.selectLast?next:frame)));
}
return {id:d.sessionUuid,base:frame.baseToSpreadTransform.decompose(),local:frame.localToSpreadTransform.decompose(),scaledText:frame.textFrameInterface.hasScaledText};}`;
