import type { DocumentSnapshot, Language, OptimizerOptions } from '../shared/types';
export interface LanguageDetection {language:Language;source:'text'|'affinity'|'fallback';confidence:number}
const german=new Set('der die das den dem des ein eine einer eines einem einen und oder aber auch ist sind war waren wird werden wurde wurden nicht kein keine mit für von zu zum zur auf aus bei nach über unter durch als sich sie wir ihr ihre seine diese dieser dieses dass im am es er hat haben kann können nur noch schon sehr mehr wenn weil doch dann hier dort wie was welche zwischen immer'.split(' '));
const english=new Set('the a an and or but is are was were will would been being not no with for from to of on at by after about under through as this that these those their its his her our your they we you he she it have has had can could should only more when because then here there how what which between into while than each some almost them taken such both does did'.split(' '));
export const LANGUAGE_LABELS:Record<Language,string>={'de':'German','en-us':'English (US)','en-gb':'English (UK)'};
export function normalizeLanguage(value:string):Language|undefined {
  const id=String(value).toLowerCase().replaceAll('_','-');
  if(/^(de|german|deutsch)/.test(id)||['1031','0x407'].includes(id))return 'de';
  if(/^(en|english)/.test(id)||['1033','2057','0x409','0x809'].includes(id))return /gb|uk|united kingdom|2057|0x809/.test(id)?'en-gb':'en-us';
}
/** Local DE/EN classifier. Document defaults are a fallback, not proof about prose. */
export function detectLanguage(snapshot:Pick<DocumentSnapshot,'text'|'selection'|'languageHints'>):LanguageDetection {
  const scope=snapshot.selection;
  const weights=new Map<Language,number>();
  for(const hint of snapshot.languageHints??[]){const language=normalizeLanguage(hint.language);if(language){const overlap=Math.max(0,Math.min(scope.end,hint.end)-Math.max(scope.begin,hint.begin));weights.set(language,(weights.get(language)??0)+overlap);}}
  const metadata=[...weights].sort((a,b)=>b[1]-a[1])[0]?.[0];
  const words=snapshot.text.slice(scope.begin,scope.end).normalize('NFC').replaceAll('\u00ad','').toLowerCase().match(/\p{L}+(?:['’]\p{L}+)*/gu)??[];
  let de=0,en=0;const counts=new Map<string,number>();
  for(const word of words){const count=counts.get(word)??0;counts.set(word,count+1);if(count>=3)continue;if(german.has(word))de++;if(english.has(word))en++;}
  de+=Math.min(2,(words.join(' ').match(/[äöüß]/g)??[]).length*.5);
  const total=de+en,difference=Math.abs(de-en);
  if(total>=3&&difference>=2&&difference/total>=.2)return {language:de>en?'de':metadata==='en-gb'?'en-gb':'en-us',source:'text',confidence:difference/total};
  if(metadata)return {language:metadata,source:'affinity',confidence:.5};
  return {language:'en-us',source:'fallback',confidence:0};
}
export function resolveLanguage(snapshot:DocumentSnapshot,option:OptimizerOptions['language']):Language{return option==='auto'?detectLanguage(snapshot).language:option;}

/** Dictionary input plus boundaries mapped back through existing discretionary hyphens. */
export function hyphenationWords(text:string):{word:string;boundaries:number[]}[]{
  const result=[];
  for(const match of text.matchAll(/[\p{L}\u00ad]+/gu)){
    let word='';const boundaries=[match.index];
    for(let i=0;i<match[0].length;i++){if(match[0][i]==='\u00ad')continue;word+=match[0][i];boundaries.push(match.index+i+1);}
    if(word)result.push({word,boundaries});
  }
  return result;
}
