import type { Candidate, DocumentSnapshot, LineMeasurement } from '../shared/types';
export interface PositionedText { str: string; width: number; height: number; transform: number[] }
const normalized = (s: string) => s.normalize('NFKC').replaceAll('\u00ad', '').replace(/\s+/gu, '');
/** Fail closed: ambiguous extraction never enables application. Coordinates are PDF points. */
export function extractLines(items: PositionedText[], snapshot: DocumentSnapshot): LineMeasurement[] {
  const rows: PositionedText[][] = [];
  for (const item of items.filter(i => i.str.trim())) {
    if (![item.width, item.height, ...item.transform].every(Number.isFinite) || item.transform.length !== 6) throw new Error('Invalid PDF coordinates.');
    if (Math.abs(item.transform[1]) > .001 || Math.abs(item.transform[2]) > .001) throw new Error('Rotated PDF text is not supported.');
    const row = rows.find(row => Math.abs(row[0].transform[5] - item.transform[5]) < .5);
    if (row) row.push(item); else rows.push([item]);
  }
  rows.sort((a,b) => b[0].transform[5] - a[0].transform[5]);
  let cursor = 0;
  const firstY = rows[0]?.[0].transform[5] ?? 0;
  const result = rows.map((row):LineMeasurement => {
    row.sort((a,b) => a.transform[4] - b.transform[4]);
    const text = row.map(i => i.str).join('');
    let wanted = normalized(text); let hyphen = false;
    while (/\s/u.test(snapshot.text[cursor] ?? '') || snapshot.text[cursor] === '\u00ad') cursor++;
    const begin = cursor;
    let consumed = '';
    while (cursor < snapshot.text.length && consumed.length < wanted.length) { consumed += normalized(snapshot.text[cursor]); cursor++; }
    if (consumed !== wanted && /[-\u2010\u2011]$/.test(wanted)) {
      cursor = begin; consumed = ''; wanted = wanted.slice(0,-1); hyphen = true;
      while (cursor < snapshot.text.length && consumed.length < wanted.length) { consumed += normalized(snapshot.text[cursor]); cursor++; }
    }
    if (consumed !== wanted) throw new Error(`PDF text cannot be mapped at source position ${begin}.`);
    const end = cursor;
    while (snapshot.text[cursor] === ' ' || snapshot.text[cursor] === '\u00ad') cursor++;
    const forced=snapshot.text[cursor]==='\u2028';
    const final = cursor >= snapshot.text.length || snapshot.text[cursor]==='\n';
    const discretionary=snapshot.text.slice(end,cursor).includes('\u00ad');
    if (/[\n\u2028]/.test(snapshot.text[cursor] ?? 'x')) cursor++;
    const paragraph = snapshot.paragraphs.findIndex(p => begin >= p.begin && begin < p.end);
    const p = snapshot.paragraphs[paragraph];
    if (!p) throw new Error('PDF line outside a known paragraph.');
    // Keep y relative to the first line for layout scoring, but identify the
    // native frame in absolute PDF page coordinates. Relative y loses the
    // first line's baseline offset, which can differ between linked frames
    // with different type sizes.
    const frameIndex=snapshot.frames?.findIndex(frame=>{
      const baselineFromTop=snapshot.frame.height-row[0].transform[5];
      return baselineFromTop>=frame.top-.25&&baselineFromTop<=frame.top+frame.height+.25;
    });
    const left = Math.min(...row.map(i => i.transform[4]));
    const right = Math.max(...row.map(i => i.transform[4] + i.width));
    const visible=snapshot.text.slice(begin,end);
    return { begin, end, next:cursor, text:visible, width:right-left, available:(frameIndex!==undefined&&frameIndex>=0?snapshot.frames![frameIndex].width:snapshot.frame.width)-p.left-p.right-(begin===p.begin?p.first:0), x:left,y:firstY-row[0].transform[5],height:Math.max(...row.map(i=>i.height)),frameIndex,hyphen,paragraph,final,tracking:0,widthScale:1,
      geometrySource:'native PDF',breakKind:hyphen?discretionary?'discretionary':'native division':forced?'forced':final?'paragraph':/[-‐‑]$/u.test(visible)?'literal hyphen':'space' };
  });
  if (normalized(snapshot.text.slice(cursor))) throw new Error('PDF is missing source text, possibly because of overflow.');
  return result;
}
export function verifyCandidate(candidate: Candidate, actual: LineMeasurement[], snapshot: DocumentSnapshot): Candidate {
  const reject = (reason: string): Candidate => ({ ...candidate, status:'rejected', reason });
  if (actual.length !== candidate.lines.length) return reject('Affinity produced different line breaks.');
  for (let i=0;i<actual.length;i++) {
    const a=actual[i], planned=candidate.lines[i];
    if (a.begin!==planned.begin||a.end!==planned.end||a.hyphen!==planned.hyphen) return reject(`Affinity wrapped line ${i+1} differently.`);
    if(planned.measureInset&&a.width>a.available-planned.measureInset+.25)return reject(`Line ${i+1} exceeds the selected measure.`);
    if(snapshot.frames){
      const owner=a.frameIndex??snapshot.frames.findIndex(frame=>a.y>=frame.top-.25&&a.y+a.height<=frame.top+frame.height+.25);
      if(owner<0)return reject('Candidate overflows a linked frame.');
      if(!candidate.options.allowFrameReflow&&owner!==snapshot.frames.reduce((owner,frame,index)=>frame.begin<=planned.begin?index:owner,0))return reject('Text moved to another linked frame.');
    }
    if (a.y+a.height>snapshot.frame.height+.25) return reject('Candidate overflows its frame.');
  }
  return { ...candidate,status:'verified',lines:actual.map((line,i)=>{
    const estimated=candidate.lines[i];
    const scale=estimated.width>0?line.width/estimated.width:1;
    return {...estimated,width:line.width,x:line.x,y:line.y,height:line.height,available:line.available-(estimated.measureInset??0),
      geometrySource:'native PDF',gapSource:estimated.wordGaps?'fitted estimate':undefined,
      wordGaps:estimated.wordGaps?.map(gap=>({left:gap.left*scale,right:gap.right*scale}))};
  }) };
}
