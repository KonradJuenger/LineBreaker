import type {LineMeasurement,OptimizerOptions} from '../shared/types';
import {detectLanguage} from './language';
import {isSingleWord,strandedAtStart,strandedAtEnd,wordGroupCost,type TypographyContext} from './typography';
import {METRIC_PROFILE} from './metric-profile';
import type {Measure} from './search';

type Hint={offset:number;next:number;keep:number;prefer:number;reason:string};
const cache=new WeakMap<TypographyContext,Map<string,Map<number,Hint>>>();
const glue={
  de:new Set('der die das den dem des ein eine eines einer einem einen kein keine mit ohne nach aus auf vom zum zur im am beim für über unter durch von an bei in'.split(' ')),
  en:new Set('a an the this these those my your his her our their of at in on to with without from for by under over into as'.split(' ')),
};
const clause={
  de:/^(?:als|bevor|bis|damit|dass|falls|nachdem|ob|obwohl|sobald|solange|während|weil|wenn)\b/iu,
  en:/^(?:although|because|before|even though|if|since|unless|until|when|whereas|while)\b/iu,
};
const abbreviation=/(?:\b(?:Dr|Prof|Mr|Mrs|Ms|St|ca|vgl|Abb|No)\.|\b\p{Lu}\.|\b(?:z\. *B|d\. *h|u\. *a|e\. *g|i\. *e|Ph\. *D)\.)$/iu;
const protectedSpan=/(?<![\p{L}\p{N}])(?:\d+(?:[.,:]\d+)* +(?:bar|h|kg|cm|km|mm|mg|Hz|am|pm|%|Uhr|Stunden|Minuten|hours?|minutes?)|\d{1,2}\. +(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|\d{1,2}\.)|(?:Dr|Prof|Mr|Mrs|Ms)\. +\p{Lu}[\p{L}-]+|(?:z\. +B\.|d\. +h\.|u\. +a\.|e\. +g\.|i\. +e\.))(?![\p{L}\p{N}])/gu;

export function breakHints(source:TypographyContext,language:OptimizerOptions['language']):ReadonlyMap<number,Hint>{
  const text=source.text??'';
  let languages=cache.get(source);
  if(!languages){languages=new Map();cache.set(source,languages);}
  const existing=languages.get(language);
  if(existing)return existing;
  const resolved=language==='auto'?detectLanguage({text,selection:source.selection??{begin:0,end:text.length},languageHints:source.languageHints}).language:language;
  const lang=resolved==='de'?'de':'en';
  const hints=new Map<number,Hint>();
  const sentenceEnds=new Set([...new Intl.Segmenter(resolved,{granularity:'sentence'}).segment(text)]
    .map(({index,segment})=>index+segment.trimEnd().length));
  const groups=[...text.matchAll(protectedSpan)];
  let group=0,sentenceStart=0;
  for(const gap of text.matchAll(/ +/gu)){
    const offset=gap.index,next=offset+gap[0].length;
    while(group<groups.length&&groups[group].index+groups[group][0].length<=offset)group++;
    const left=text.slice(Math.max(0,offset-40),offset);
    const word=left.match(/\p{L}+$/u)?.[0].toLowerCase();
    const tail=left.replace(/[»«“”’'")\]]+$/u,'');
    let keep=0,prefer=0,reason='';
    if(groups[group]&&groups[group].index<offset){
      keep=1.7;reason='number, unit, name or abbreviation';
    }else if(word&&glue[lang].has(word)&&/^[\p{L}\p{N}„“"«»]/u.test(text.slice(next,next+2))){
      keep=.61;reason='determiner or preposition';
    }else if(word&&clause[lang].test(word)){
      keep=.45;reason='clause introducer';
    }else if(/[.!?]$/u.test(tail)&&!abbreviation.test(tail)&&sentenceEnds.has(offset)){
      prefer=.31;reason='sentence end';sentenceStart=next;
    }else if(/[;:–—]$/u.test(tail)){
      prefer=.24;reason='clause or list punctuation';
    }else if(/,$/u.test(left)){
      const start=Math.max(sentenceStart,text.lastIndexOf('\n',offset)+1);
      const strong=clause[lang].test(text.slice(next,next+24))||clause[lang].test(text.slice(start,start+24));
      prefer=strong?.26:.10;reason=strong?'clause comma':'comma';
    }
    if(keep||prefer)hints.set(offset,{offset,next,keep,prefer,reason});
  }
  languages.set(language,hints);
  return hints;
}

export function languageBreakCost(line:LineMeasurement,hint:Hint|undefined){
  if(!hint||line.final||line.hyphen||line.breakKind==='forced')return 0;
  const fit=Math.max(0,Math.min(1,(line.width/line.available-.76)/.12));
  return hint.keep-hint.prefer*fit;
}

export function missedBreaks(lines:LineMeasurement[],source:TypographyContext,options:OptimizerOptions,measure:Measure){
  const text=source.text??'';
  const hints=breakHints(source,options.language);
  const preferred=[...hints.values()].filter(hint=>hint.prefer);
  const used=new Set(lines.slice(0,-1).map(line=>line.end));
  const misses=new Map<number,{hint:Hint;position:number;line:number}>();
  const frameAt=(line:LineMeasurement)=>source.frames?.findIndex(frame=>line.y>=frame.top-.01&&line.y<frame.top+frame.height);
  let start=0;
  for(let i=0;i<lines.length-1;i++){
    const first=lines[i],second=lines[i+1];
    if(first.paragraph!==second.paragraph||first.final||first.breakKind==='forced'||frameAt(first)!==frameAt(second))continue;
    while(start<preferred.length&&preferred[start].offset<=first.begin)start++;
    let best:{hint:Hint;position:number;line:number;loss:number}|undefined;
    for(let j=start;j<preferred.length&&preferred[j].offset<second.end;j++){
      const hint=preferred[j];
      if(hint.next>=second.end||used.has(hint.offset)||strandedAtEnd.test(text.slice(first.begin,hint.offset))||
        strandedAtStart.test(text.slice(hint.next,hint.next+1))||text.slice(first.begin,second.end).includes('\u2028'))continue;
      const left=text.slice(first.begin,hint.offset),right=text.slice(hint.next,second.end);
      if(second.final&&isSingleWord(right)||wordGroupCost({...first,text:left,hyphen:false,breakKind:'space'},right,METRIC_PROFILE)>0||
        second.hyphen&&!/\p{L}/u.test(right))continue;
      const a=measure(first.begin,hint.offset,false,first),b=measure(hint.next,second.end,second.hyphen,second);
      if(!Number.isFinite(a)||!Number.isFinite(b)||a>first.available||b>second.available)continue;
      const oldA=first.width/first.available,oldB=second.width/second.available;
      if(a/first.available<Math.min(.82,oldA-.04)||b/second.available<Math.min(second.final?.28:.82,oldB-(second.final?.08:.04)))continue;
      const loss=Math.max(0,oldA-a/first.available)+(second.final?0:Math.max(0,oldB-b/second.available));
      if(loss>.10||best&&(hint.prefer<best.hint.prefer||hint.prefer===best.hint.prefer&&loss>=best.loss))continue;
      const active=hint.offset<=first.end?first:second;
      best={hint,position:active.x+measure(active.begin,hint.offset,false,active),line:active===first?i:i+1,loss};
    }
    if(best){misses.set(i,best);used.add(best.hint.offset);}
  }
  return misses;
}
