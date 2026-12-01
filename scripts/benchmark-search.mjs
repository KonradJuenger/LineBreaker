import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';

const require=createRequire(import.meta.url);
const directory=resolve('.flatterwerk');
const baseline=process.argv[2];
const bundle=baseline?resolve(baseline):join(directory,'search-benchmark.cjs');
if(!baseline){
  await mkdir(directory,{recursive:true});
  await build({
    stdin:{contents:"export {optimize,prepareSearch} from './src/core/search'; export {makeMeasure} from './src/desktop/shaping'; export {DEFAULTS} from './src/shared/options';",resolveDir:process.cwd()},
    outfile:bundle,bundle:true,platform:'node',format:'cjs',packages:'external',
  });
}
const {optimize,prepareSearch,makeMeasure,DEFAULTS}=require(bundle);
const paragraph='Typography gives language a visible rhythm. Deliberate alternation of short and long lines brings structure to a paragraph, while a quieter edge suits continuous reading. The best setting depends on the words, the typeface, and the space available.';
const german='Ein gleichmäßiger Satzspiegel entsteht durch die sorgfältige Abstimmung der Zeilen. Auch schmale Spalten sollen ruhig wirken. Worttrennungen können helfen, doch viele Trennstriche hintereinander stören den Lesefluss.';
const cases=[
  ['opening study',paragraph,270,{rhythm:'alternating'}],
  ['long alternating',`${paragraph} ${paragraph} ${paragraph}`,310,{rhythm:'alternating',zone:.2}],
  ['narrow natural',german,105,{rhythm:'natural'}],
  ['wide adjustment ranges',paragraph,210,{rhythm:'short-long',widthScale:{enabled:true,min:.94,max:1.04},fontScale:{enabled:true,min:.96,max:1.04}}],
  ['multiple paragraphs',`${paragraph}\n${german}\n${paragraph}`,230,{rhythm:'custom',zone:.25,perLine:false}],
];
for(const [name,text,width,options] of cases){
  let begin=0;
  const paragraphs=text.match(/[^\n]+\n?/g).map(part=>{
    const start=begin;begin+=part.length;
    return {begin:start,end:begin,left:0,right:0,first:start?8:0,leading:16,before:0,after:3};
  });
  const snapshot={text,positions:[],paragraphs,glyphs:[{begin:0,end:text.length,postscript:'Georgia',size:12,tracking:0,scaleX:1}],selection:{begin:0,end:text.length},frame:{width,height:1000}};
  const engine=await makeMeasure(snapshot,[{postscript:'Georgia',path:join(process.env.WINDIR??'C:/Windows','Fonts','georgia.ttf'),index:0}]);
  try{
    let checks=0,firstLayout;
    const measure=(...args)=>{checks++;return engine.measure(...args);};
    if(engine.measure.widths)measure.widths=(a,b,h,styles)=>{
      checks+=styles.length;
      return engine.measure.widths(a,b,h,styles);
    };
    const start=performance.now();
    const settings={...DEFAULTS,...options,hyphenate:false};
    const search=prepareSearch?.(snapshot,settings,measure);
    const first=()=>{firstLayout??=Math.round(performance.now()-start);};
    const results=search?search(undefined,first):optimize(snapshot,settings,measure,new Map(),undefined,first);
    const ms=Math.round(performance.now()-start),firstChecks=checks;
    const best=results[0];
    const inner=best?.lines.filter(line=>!line.final).map(line=>line.width/line.available)??[];
    const alternativeStart=performance.now();
    if(search&&best)search(new Set(best.lines.filter(line=>!line.final).map(line=>line.end)));
    const alternative=search&&best?{ms:Math.round(performance.now()-alternativeStart),checks:checks-firstChecks}:undefined;
    console.log(JSON.stringify({name,ms,firstLayout,checks:firstChecks,alternative,variants:results.length,lines:best?.lines.length,shortest:inner.length?+Math.min(...inner).toFixed(3):null,below55:inner.filter(ratio=>ratio<.55).length,score:best?+best.score.toFixed(3):null}));
  }finally{engine.dispose();}
}
