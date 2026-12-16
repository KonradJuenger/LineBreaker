import { describe, expect, it,vi } from 'vitest';
import { optimize, prepareSearch,target,scoreLine,scoreLayout } from '../src/core/search';
import { DEFAULTS, validateOptions } from '../src/shared/options';
import {ragFit} from '../src/core/rag-fit';
import type { Adjustment,DocumentSnapshot,LineMeasurement } from '../src/shared/types';
const text = 'Small lines and larger lines form a rhythm with words and spaces between them.';
const snapshot: DocumentSnapshot = { version:1,id:'test',fingerprint:'test',name:'test',text,positions:Array.from({length:text.length+1},(_,i)=>i),glyphs:[{begin:0,end:text.length,family:'test',postscript:'test',style:'',size:10,tracking:0,scaleX:1,scaleY:1}],paragraphs:[{begin:0,end:text.length,left:0,right:0,first:0,leading:12,before:0,after:0}],selection:{begin:0,end:text.length},frame:{width:100,height:300},dpi:72,warnings:[] };
function inputFor(text:string,width:number,height=300):DocumentSnapshot{
  let end=0;
  const paragraphs=[...text.matchAll(/[^\n]*\n|[^\n]+$/g)].map(match=>{
    const begin=end;end+=match[0].length;return {...snapshot.paragraphs[0],begin,end};
  });
  return {...snapshot,text,positions:Array.from({length:text.length+1},(_,i)=>i),glyphs:[{...snapshot.glyphs[0],end:text.length}],paragraphs,selection:{begin:0,end:text.length},frame:{width,height}};
}
const fixed={enabled:false,min:0,max:0};
it('discovers a better wrap with a single tracking adjustment across the paragraph',()=>{
  const input=inputFor('aaaa bb cc dddd ee ff ggg',100);
  const widths:Record<string,number>={aaaa:65,bb:31,cc:29,dddd:53,ee:23,ff:23,ggg:29};
  const measure=(begin:number,end:number,_hyphen:boolean,style:Adjustment)=>{
    const words=input.text.slice(begin,end).split(' ');
    return words.reduce((width,word)=>width+widths[word],5*(words.length-1))+style.tracking*(end-begin-1)/10;
  };
  const options={...DEFAULTS,rhythm:'long-short' as const,hyphenate:false,perLine:false};
  const run=(tracking:typeof fixed)=>prepareSearch(input,{...options,tracking},measure)(undefined,undefined,{graph:true,beamWidth:16});
  const untouched=run(fixed);
  const uniform=run({enabled:true,min:-6,max:6});
  const cost=(lines:LineMeasurement[])=>ragFit(lines,options,input.selection).cost;
  expect(untouched.length).toBeGreaterThan(0);
  const winner=uniform.find(candidate=>candidate.lines[0].text==='aaaa bb'&&candidate.lines[1].text==='cc dddd');
  expect(winner).toBeDefined();
  expect(new Set(winner!.lines.map(line=>line.tracking)).size).toBe(1);
  expect(cost(winner!.lines)).toBeLessThan(Math.min(...untouched.map(candidate=>cost(candidate.lines))));
});
it('scores a preferred break using each tracking variant’s width',()=>{
  const input=inputFor('Rain fell, when the wind blew past our old house.',200);
  const options={...DEFAULTS,language:'en-us' as const,languageAwareness:2 as const,hyphenate:false,
    avoidRivers:false,fitTypography:false,tracking:{enabled:true,min:-6,max:6}};
  const measure=(begin:number,end:number,_hyphen:boolean,style:Adjustment)=>(end-begin)*16.5+style.tracking;
  const candidates=prepareSearch(input,options,measure)(undefined,undefined,{graph:true,beamWidth:6});
  const commaBreaks=candidates.filter(candidate=>candidate.lines[0].text==='Rain fell,');
  expect(new Set(commaBreaks.map(candidate=>candidate.lines[0].width)).size).toBeGreaterThan(1);
  for(const candidate of commaBreaks)expect(candidate.score).toBe(scoreLayout(candidate.lines,options,input.selection,input));
});
describe('rhythm search',()=>{
  it('uses the inner and outer edges of the zone for short and long lines',()=>{const o={...DEFAULTS,rhythm:'short-long' as const,zone:.2};expect(target(o,0,100)).toBe(80);expect(target(o,1,100)).toBe(100);});
  it('accepts a clear shifted alternation and penalizes an excessive setback',()=>{
    const line={width:80,available:100,x:0,tracking:0,widthScale:1,paragraph:0,hyphen:false,final:false} as LineMeasurement;
    const score=(widths:number[],rhythm:typeof DEFAULTS.rhythm,anchorRhythm=false)=>
      scoreLayout(widths.map((width,begin)=>({...line,width,begin})),{...DEFAULTS,zone:.2,rhythm,anchorRhythm},{begin:0,end:widths.length});
    expect(score([82,96,82,96],'short-long')).toBeLessThan(score([95,99,95,99],'short-long'));
    expect(score([76,100,76,100],'short-long')).toBeLessThan(score([70,100,70,100],'short-long'));
    expect(score([80,80,80,80],'short-long')).toBeLessThan(score([70,70,70,70],'short-long'));
    expect(score([80,100,80,100],'short-long',true)).toBeLessThan(score([80,80,80,80],'short-long',true));
  });
  it('solves a tracking fit inside the limits before adding glyph scaling',()=>{
    const input=inputFor('aaa more words',300);
    const options={...DEFAULTS,hyphenate:false,anchorRhythm:true,tracking:{enabled:true,min:-6,max:6},widthScale:{enabled:true,min:.98,max:1.02}};
    const measure=(begin:number,end:number,_hyphen:boolean,style:Adjustment)=>
      ((begin===0?(end===3?297:400):100+end-begin)+style.tracking*.6)*style.widthScale;
    const fitted=optimize(input,options,measure)[0].lines[0];
    expect(fitted.width).toBeCloseTo(300,5);
    expect(fitted.tracking).toBeCloseTo(5);
    expect(fitted.widthScale).toBe(1);
    expect(optimize(input,{...options,widthScale:{...options.widthScale,enabled:false},fitTypography:false},measure)[0].lines[0].width).toBe(297);
    expect(optimize(input,{...options,anchorRhythm:false},measure)[0].lines[0].width).toBe(297);
    const withoutTracking=optimize(input,{...options,tracking:{...options.tracking,enabled:false}},measure)[0];
    expect(withoutTracking.lines.every(line=>line.widthScale===1)).toBe(true);
  });
  it('combines tracking and width scaling when either adjustment alone falls short',()=>{
    const input=inputFor('aaa more words',300);
    const options={...DEFAULTS,anchorRhythm:true,tracking:{enabled:true,min:0,max:6},widthScale:{enabled:true,min:1,max:1.01}};
    const result=optimize(input,options,(begin,end,_hyphen,style)=>
      ((begin===0?(end===3?294:400):100+end-begin)+style.tracking*.6)*style.widthScale)[0].lines[0];
    expect(result.width).toBeCloseTo(300,5);
    expect(result.tracking).toBe(6);
    expect(result.widthScale).toBeGreaterThan(1);
    expect(result.widthScale).toBeLessThanOrEqual(1.01);
  });
  it('covers the source without overflowing or exceeding allowed adjustments',()=>{const results=optimize(snapshot,DEFAULTS,(a,b,_h,adj)=>(b-a)*5+adj.tracking*.01);expect(results.length).toBeGreaterThan(0);for(const c of results){expect(c.lines[0].begin).toBe(0);expect(c.lines.at(-1)!.next).toBe(text.length);expect(c.lines.every(l=>l.width<=l.available&&l.tracking>=-10&&l.tracking<=10)).toBe(true);for(let i=1;i<c.lines.length;i++)expect(c.lines[i].begin).toBe(c.lines[i-1].next);}});
  it('returns no candidate when frame height is insufficient',()=>{expect(optimize({...snapshot,frame:{width:100,height:1}},DEFAULTS,(a,b)=>(b-a)*5)).toEqual([]);});
  it('rejects invalid limits and malformed exception words',()=>{expect(()=>validateOptions({...DEFAULTS,zone:NaN})).toThrow();expect(()=>validateOptions({...DEFAULTS,exceptions:{word:'wo|rk'}})).toThrow();});
  it('loads previous settings without retaining font-size scaling',()=>{
    expect(validateOptions({...DEFAULTS,fontScale:{enabled:true,min:.9,max:1.1}})).toEqual(DEFAULTS);
  });
  it('preserves paragraph-wide adjustments when requested',()=>{for(const c of optimize(snapshot,{...DEFAULTS,perLine:false},(a,b)=>(b-a)*5))expect(new Set(c.lines.map(l=>l.tracking)).size).toBe(1);});
  it('raises the soft cost as a hyphen run grows and resets it per paragraph',()=>{
    const line={width:90,available:100,tracking:0,widthScale:1,paragraph:0,hyphen:true,final:true} as LineMeasurement;
    const isolated=scoreLine(line,[],DEFAULTS),pair=scoreLine(line,[line],DEFAULTS);
    expect(pair).toBeGreaterThan(isolated);
    expect(scoreLine(line,[line,line],DEFAULTS)).toBeGreaterThan(pair);
    expect(scoreLine({...line,paragraph:1},[line,line],DEFAULTS)).toBe(isolated);
  });
  it('does not return duplicate line-break layouts with different tracking',()=>{const c=optimize(snapshot,DEFAULTS,(a,b)=>(b-a)*5);expect(new Set(c.map(c=>c.lines.map(l=>l.end).join(','))).size).toBe(c.length);});
  it('chooses the better alternating direction separately for each paragraph',()=>{
    const line={width:100,available:100,x:0,tracking:0,widthScale:1,hyphen:false,final:false} as LineMeasurement;
    const lines=[100,80,100,80,100,80].map((width,i)=>({...line,width,paragraph:i<3?0:1}));
    const total=(rhythm:'alternating'|'short-long'|'long-short',items=lines)=>items.reduce((sum,l,i)=>sum+scoreLine(l,items.slice(0,i),{...DEFAULTS,rhythm,zone:.2}),0);
    expect(total('alternating')).toBeCloseTo(total('long-short',lines.slice(0,3))+total('short-long',lines.slice(3)));
    expect(total('short-long')).toBeGreaterThan(0);expect(total('long-short')).toBeGreaterThan(0);
    const mixed=[100,91,79,98].map(width=>({...line,width,paragraph:0}));
    expect(total('alternating',mixed)).toBeCloseTo(Math.min(total('short-long',mixed),total('long-short',mixed)));
    expect(total('alternating',[...mixed].map(l=>({...l,width:100})))).toBeGreaterThan(0);
  });
  it('reports complete interim layouts without changing the search result',()=>{
    const measure=(a:number,b:number)=>(b-a)*5;
    const previews:ReturnType<typeof optimize>[number][]=[];
    const options={...DEFAULTS,rhythm:'alternating' as const};
    const results=optimize(snapshot,options,measure,new Map(),undefined,c=>previews.push(c));
    expect(results).toEqual(optimize(snapshot,options,measure));expect(previews.length).toBeGreaterThan(0);
    for(let i=0;i<previews.length;i++){expect(previews[i].lines.at(-1)!.next).toBe(text.length);expect(previews[i].status).toBe('estimated');if(i)expect(previews[i].score).toBeLessThan(previews[i-1].score);}
  });
  it('reports real search progress before any complete layout exists',()=>{
    let time=0;const clock=vi.spyOn(Date,'now').mockImplementation(()=>time);
    const updates:import('../src/core/search').SearchProgress[]=[];
    try{
      const results=optimize(snapshot,DEFAULTS,(a,b)=>{time+=10;return(b-a)*5;},new Map(),undefined,undefined,{progress:p=>updates.push(p)});
      expect(results.length).toBeGreaterThan(0);
      expect(updates[0]).toMatchObject({visited:0,comparisons:0,layouts:0});
      expect(updates.some(p=>p.comparisons>0&&p.layouts===0)).toBe(true);
      expect(updates.at(-1)!.visited).toBe(text.length);
      for(let i=1;i<updates.length;i++){expect(updates[i].visited).toBeGreaterThanOrEqual(updates[i-1].visited);expect(updates[i].comparisons).toBeGreaterThanOrEqual(updates[i-1].comparisons);}
    }finally{clock.mockRestore();}
  });
  it('keeps paragraph trailing spaces out of visible line boundaries without losing source text',()=>{
    const text='First paragraph ends here.  \nSecond paragraph ends here.  ';
    const split=text.indexOf('\n')+1;
    const input={...snapshot,text,positions:Array.from({length:text.length+1},(_,i)=>i),glyphs:[{...snapshot.glyphs[0],end:text.length}],paragraphs:[{...snapshot.paragraphs[0],begin:0,end:split},{...snapshot.paragraphs[0],begin:split,end:text.length}],selection:{begin:0,end:text.length}};
    const results=optimize(input,{...DEFAULTS,hyphenate:false,explicitBreaks:true},(a,b)=>(b-a)*5);
    expect(results.length).toBeGreaterThan(0);
    for(const c of results){
      for(const line of c.lines)expect(input.text[line.end-1]).not.toBe(' ');
      expect(c.lines.at(-1)).toMatchObject({end:text.length-2,next:text.length,final:true});
      expect(c.lines.find(l=>l.next===split)).toMatchObject({end:split-3,final:true});
      for(let i=1;i<c.lines.length;i++)expect(c.lines[i].begin).toBe(c.lines[i-1].next);
    }
  });
  it('preserves the height of blank paragraphs without creating visible lines',()=>{
    const input=inputFor('\nAlpha.\n\n \nBeta.\n\n',30,72);
    const measure=(begin:number,end:number)=>end-begin;
    const best=optimize(input,DEFAULTS,measure)[0];
    expect(best.lines.map(line=>[line.text,line.paragraph,line.y])).toEqual([['Alpha.',1,12],['Beta.',4,48]]);
    expect(best.lines[0].next).toBe(best.lines[1].begin);
    expect(best.lines[1].next).toBe(input.text.length);

    input.frame.height=71;
    expect(optimize(input,DEFAULTS,measure)).toHaveLength(0);
  });
  it('crosses blank paragraphs next to locked lines from a native capture',()=>{
    const input=inputFor('Locked.\n\nEditable.',30,36);
    const measure=(begin:number,end:number)=>end-begin;
    const best=optimize(input,DEFAULTS,measure)[0];
    input.originalLines=best.lines.map(line=>({...line,next:input.paragraphs[line.paragraph].end}));
    input.selection.begin=input.paragraphs[2].begin;
    const results=optimize(input,{...DEFAULTS,preserveLineCount:true},measure);
    expect(results[0].lines.map(line=>[line.text,line.y])).toEqual([['Locked.',0],['Editable.',24]]);
  });
  it.each(['natural','alternating','short-long','long-short','custom'] as const)('matches exhaustive search on small %s paragraphs',rhythm=>{
    for(let seed=1;seed<=24;seed++){
      const words=Array.from({length:8},(_,i)=>String.fromCharCode(97+i).repeat(1+(seed*(i+3)+i*i)%7));
      const input=inputFor(words.join(' '),12+seed%9);
      const options={...DEFAULTS,rhythm,hyphenate:false,tracking:fixed,zone:.2+seed%4*.05,includeFinal:seed%2===0};
      let minimum=Infinity;
      const scan=(index:number,offset:number,lines:LineMeasurement[])=>{
        if(index===words.length){minimum=Math.min(minimum,scoreLayout(lines,options,input.selection));return;}
        for(let last=index;last<words.length;last++){
          const value=words.slice(index,last+1).join(' ');
          const width=value.length;if(width>input.frame.width)break;
          const end=offset+value.length,final=last===words.length-1;
          const next=end+(final?0:1);
          scan(last+1,next,[...lines,{begin:offset,end,next,text:value,width,available:input.frame.width,x:0,y:lines.length*12,height:12,hyphen:false,paragraph:0,final,tracking:0,widthScale:1}]);
        }
      };
      scan(0,0,[]);
      const results=optimize(input,options,(a,b)=>b-a);
      if(minimum===Infinity)expect(results,`seed ${seed}`).toHaveLength(0);
      else expect(results[0]?.score,`seed ${seed}`).toBeCloseTo(minimum,8);
    }
  });
  it('fills natural lines and keeps the short line required by a long next word',()=>{
    const regular=inputFor('four four four four four four four four four four four four',15);
    const constrained=inputFor('tiny extraordinary last two',13);
    const options={...DEFAULTS,hyphenate:false,tracking:fixed};
    const regularBest=optimize(regular,options,(a,b)=>b-a)[0];
    expect(regularBest.lines.map(l=>l.width)).toEqual([14,14,14,14]);
    expect(optimize(constrained,options,(a,b)=>b-a)[0].lines.map(l=>l.text)).toEqual(['tiny','extraordinary','last two']);
  });
  it('rebalances a single-word tail and leaves a standalone one-word paragraph eligible',()=>{
    const options={...DEFAULTS,hyphenate:false,avoidShortEndings:false};
    const measure=(begin:number,end:number)=>end-begin;
    const input=inputFor('aaaa bbb cc\nSolo.',8);
    expect(optimize(input,options,measure).map(candidate=>candidate.lines.map(line=>line.text)))
      .toEqual([['aaaa','bbb cc','Solo.']]);
    expect(optimize(inputFor('tiny extraordinary last',13),options,measure)).toEqual([]);
  });
  it('caps discretionary divisions per paragraph independently of the consecutive limit',()=>{
    const input=inputFor('abcdefghi fit jklmnopqr now stuvwxyza end\nabcdefghi fit jklmnopqr now',8);
    const measure=(begin:number,end:number,hyphen:boolean)=>end-begin+Number(hyphen);
    const divisions=new Map([...input.text.matchAll(/[a-z]{9}/gu)].map(match=>[match.index+5,true]));
    const options={...DEFAULTS,maxHyphens:1};
    const unlimited=optimize(input,options,measure,divisions);
    expect(unlimited[0]?.lines.filter(line=>line.hyphen).map(line=>line.paragraph)).toEqual([0,0,0,1,1]);
    expect(optimize(input,{...options,maxHyphensPerParagraph:2},measure,divisions)).toHaveLength(0);
    expect(optimize(input,{...options,maxHyphensPerParagraph:3},measure,divisions).length).toBeGreaterThan(0);
  });
  it('keeps strict and loose hyphen counts from one typography search',()=>{
    const input=inputFor('abcde fit jklmn now stuvw end opqrs two\nabcde fit jklmn now',9);
    const measure=(begin:number,end:number,hyphen:boolean,style:Adjustment)=>end-begin+Number(hyphen)+style.tracking*.02*(end-begin);
    const divisions=new Map([...input.text.matchAll(/[a-z]{5}/gu)].map(match=>[match.index+3,true]));
    const options={...DEFAULTS,zone:.2,zoneSlack:.025,tracking:{enabled:true,min:-6,max:6}};
    const results=optimize(input,options,measure,divisions,undefined,undefined,{graph:true,stratifyHyphens:true,beamWidth:1});
    expect(new Set(results.map(candidate=>Math.max(0,...input.paragraphs.map((_,paragraph)=>
      candidate.lines.filter(line=>line.paragraph===paragraph&&line.hyphen).length))))).toEqual(new Set([0,1,2,3,4]));
  });
  it('treats a small zone miss gently while penalizing very early breaks',()=>{
    const options={...DEFAULTS,zone:.2};
    const line={width:80,available:100,tracking:0,widthScale:1,paragraph:0,hyphen:false,final:false} as LineMeasurement;
    const excess=(width:number)=>scoreLine({...line,width},[],options)-scoreLine(line,[],options);
    expect(excess(78)).toBeLessThan(.15);
    expect(excess(60)).toBeGreaterThan(8);
    expect(excess(40)).toBeGreaterThan(30);
  });
  it('charges one deep setback more than the same shortfall spread across several lines',()=>{
    const options={...DEFAULTS,zone:.165};
    const available=270;
    const inner=available*(1-options.zone);
    const line={width:inner,available,tracking:0,widthScale:1,paragraph:0,hyphen:false,final:false} as LineMeasurement;
    const excess=(points:number)=>scoreLine({...line,width:inner-points},[],options)-scoreLine(line,[],options);
    expect(excess(1.4)+excess(3.6)).toBeLessThan(.15);
    expect(excess(15)).toBeGreaterThan(3);
    expect(excess(15)).toBeGreaterThan(8*3*excess(5));
    expect(scoreLine({...line,width:inner-15,final:true},[],options)).toBe(0);
  });
  it('moves a short word to the next line when that removes an unnecessarily short line',()=>{
    const input=inputFor('aaaaaaaaaaaa bbb cccccccccc ddddddddd eeeeeeee fff gggggggggg hhhhhhhhhhhhh iiiiiiii jjjjjjjjjjj',21);
    const options={...DEFAULTS,hyphenate:false,tracking:fixed};
    const best=optimize(input,options,(a,b)=>b-a)[0];
    expect(best.lines.map(line=>line.width)).toEqual([12,14,18,14,13,20]);
  });
  it('keeps a number with its unit in the search beam',()=>{
    const input=inputFor('shipping 14 kg today',100);
    const widths:Record<string,number>={shipping:88,'14':8,kg:9,today:63};
    const measure=(start:number,end:number)=>input.text.slice(start,end).split(' ')
      .reduce((width,word)=>width+widths[word]+2,-2);
    const best=(preferPunctuation:boolean)=>{
      const options={...DEFAULTS,preferPunctuation};
      const candidate=optimize(input,options,measure,new Map(),undefined,undefined,{beamWidth:1})[0];
      expect(candidate.score).toBeCloseTo(scoreLayout(candidate.lines,options,input.selection,input));
      return candidate.lines.map(line=>line.text);
    };
    expect(best(true)).toEqual(['shipping','14 kg today']);
    expect(best(false)).toEqual(['shipping 14','kg today']);
  });
  it('uses a clean hyphen when the improvement to rhythm pays for it',()=>{
    const input=inputFor('An opening Typografie makes rhythm',100,24);
    const widths:Record<string,number>={An:19,opening:49,Typografie:22,makes:18,rhythm:22};
    const measure=(begin:number,end:number,hyphen:boolean)=>input.text.slice(begin,end).split(' ')
      .reduce((width,word)=>width+(widths[word]??word.length*2)+2,-2)+Number(hyphen)*2;
    const options={...DEFAULTS,rhythm:'short-long' as const,zone:.2,preferPunctuation:false};
    const division=input.text.indexOf('Typografie')+4;
    const divisions=new Map([[division,true]]);
    const allowed=optimize(input,options,measure,divisions)[0];
    const denied=optimize(input,{...options,hyphenate:false},measure,divisions)[0];
    expect(allowed.lines[0]).toMatchObject({text:'An opening Typo-',hyphen:true,width:82});
    expect(denied.lines.every(line=>!line.hyphen)).toBe(true);
    expect(allowed.score).toBeLessThan(denied.score);
    expect(scoreLayout(denied.lines,options,input.selection,input)).toBeCloseTo(denied.score);
  });
  it('retains a native compound break without adding a discretionary hyphen',()=>{
    const input=inputFor('self-made art',8);
    const measure=(begin:number,end:number)=>end-begin;
    const original=optimize(inputFor('self- made art',8),DEFAULTS,measure)[0].lines[0];
    input.originalLines=[{...original,next:5,breakKind:'literal hyphen'}];
    for(const hyphenate of [true,false]){
      const result=optimize(input,{...DEFAULTS,hyphenate},measure,new Map([[5,true]]))[0];
      expect(result.lines[0]).toMatchObject({text:'self-',end:5,next:5,hyphen:false,breakKind:'literal hyphen'});
      expect(result.lines[1].text).toBe('made art');
    }
  });
  it('counts a literal hyphen toward the limit on consecutive hyphenated lines',()=>{
    const input=inputFor('Link- abcdefghi end here',8);
    const division=input.text.indexOf('abcdefghi')+4;
    const divisions=new Map([[division,true]]);
    const measure=(begin:number,end:number,hyphen:boolean)=>end-begin+Number(hyphen);
    const unrestricted=optimize(input,DEFAULTS,measure,divisions)[0];
    expect(unrestricted.lines.slice(0,2).map(line=>line.breakKind)).toEqual(['literal hyphen','pattern']);
    expect(optimize(input,{...DEFAULTS,maxHyphens:1},measure,divisions)).toHaveLength(0);
  });
  it('keeps the original line count and locked paragraphs with a tight height',()=>{
    const input=inputFor('aaaa aaaa aaaa aaaa aaaa\nunchanged',14,36);
    const options={...DEFAULTS,hyphenate:false,tracking:fixed};
    const baseline=optimize(input,options,(a,b)=>b-a)[0];
    input.selection.end=input.paragraphs[0].end;
    input.originalLines=baseline.lines;
    const results=optimize(input,{...options,preserveLineCount:true},(a,b)=>b-a);
    expect(results.length).toBeGreaterThan(0);
    for(const result of results){expect(result.lines).toHaveLength(3);expect(result.lines.at(-1)).toMatchObject({text:'unchanged',paragraph:1});}
  });
  it('reuses edge measurements across search stages and alternative rankings',()=>{
    const measured=new Set<string>();
    const input=inputFor((text+' ').repeat(8).trim(),90,1200);
    const search=prepareSearch(input,DEFAULTS,(a,b,h,adjustment)=>{
      const key=`${a}/${b}/${h}/${adjustment.tracking}`;
      expect(measured.has(key)).toBe(false);measured.add(key);
      return(b-a)*5+adjustment.tracking*.01;
    });
    const results=search();
    expect(results.length).toBeGreaterThan(0);
    const before=measured.size;
    const avoid=new Set(results[0].lines.filter(line=>!line.final).map(line=>line.end));
    const alternatives=search(avoid);
    expect(alternatives.length).toBeGreaterThan(0);
    expect(measured.size).toBe(before);
    expect(alternatives.every(candidate=>candidate.lines.at(-1)?.next===input.text.length)).toBe(true);
  });
  it('honors no-hyphen exceptions for existing discretionary breaks',()=>{
    const input=inputFor('discretionary\u00adhyphen fits',13);
    const measure=(a:number,b:number,h:boolean)=>input.text.slice(a,b).replaceAll('\u00ad','').length+(h?1:0);
    expect(optimize(input,{...DEFAULTS,tracking:fixed},measure).length).toBe(0);
    input.frame.width=14;
    expect(optimize(input,{...DEFAULTS,tracking:fixed},measure)[0]?.lines.some(line=>line.hyphen)).toBe(true);
    expect(optimize(input,{...DEFAULTS,tracking:fixed,forbidden:['discretionaryhyphen']},measure)).toHaveLength(0);
  });
});
