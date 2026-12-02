import type {DocumentSnapshot,LineMeasurement} from '../shared/types';
import type {Measure} from './search';
import {measureWordGaps} from './typography';

/** Unadjusted first-fit composition used for studies and benchmark control layouts. */
export function greedyLayout(snapshot:DocumentSnapshot,measure:Measure):LineMeasurement[]{
  const lines:LineMeasurement[]=[];
  let y=0;
  for(const [paragraph,p] of snapshot.paragraphs.entries()){
    const text=snapshot.text.slice(p.begin,p.end).trimEnd();
    const endings=[...text.matchAll(/(?=\u2028)|\S(?= |$)/gu)].map(match=>match.index+match[0].length);
    y+=p.before;
    for(let begin=p.begin;begin<p.begin+text.length;){
      const x=p.left+(begin===p.begin?p.first:0);
      const available=snapshot.frame.width-x-p.right;
      const forced=snapshot.text.indexOf('\u2028',begin);
      const limit=forced>=0&&forced<p.end?forced:p.begin+text.length;
      const adjustment={tracking:0,widthScale:1,fontScale:1};
      let end=begin,width=0;
      for(const local of endings){
        const stop=p.begin+local;
        if(stop<=begin)continue;
        if(stop>limit)break;
        const advance=measure(begin,stop,false,adjustment);
        if(end>begin&&advance>available)break;
        end=stop;width=advance;
        if(advance>available)break;
      }
      if(end===begin)break;
      const final=end===p.begin+text.length;
      let next=final?p.end:end;
      while(next<p.end&&/[ \u2028]/u.test(snapshot.text[next]))next++;
      const line:LineMeasurement={...adjustment,begin,end,next,text:snapshot.text.slice(begin,end).replaceAll('\u00ad',''),
        width,available,x,y,height:p.leading,hyphen:false,paragraph,final,
        breakKind:final?'paragraph':end===forced?'forced':'space',geometrySource:'shaped estimate',gapSource:'shaped estimate'};
      line.wordGaps=measureWordGaps(line,snapshot.text,measure);
      lines.push(line);
      y+=p.leading;
      begin=next;
    }
    y+=p.after;
  }
  return lines;
}
