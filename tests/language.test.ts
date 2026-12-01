import { expect,it } from 'vitest';
import { detectLanguage,hyphenationWords,resolveLanguage } from '../src/core/language';
import type {DocumentSnapshot} from '../src/shared/types';
const snapshot=(text:string,language?:string)=>({text,selection:{begin:0,end:text.length},languageHints:language?[{begin:0,end:text.length,language}]:[]});
it('detects English prose despite German names and a German document default',()=>{
  expect(detectLanguage(snapshot('Porcelain artefacts by JÜNGERKÜHN are taken from a new work. The subjects of each image could be me or you. These works are dictated by their creators and their intentions.','de-DE')).language).toBe('en-us');
});
it('detects German prose locally',()=>{expect(detectLanguage(snapshot('Die Gestaltung der Zeilen ist für das Lesen wichtig. Wir können die Wörter und ihre Abstände ändern, aber nicht den Inhalt.')).language).toBe('de');});
it('uses metadata for short text, preserves UK regional settings and allows overrides',()=>{
  const short=snapshot('Typography','en_GB');expect(detectLanguage(short)).toMatchObject({language:'en-gb',source:'affinity'});
  expect(resolveLanguage(short as DocumentSnapshot,'de')).toBe('de');
  expect(detectLanguage(snapshot('Xyz')).source).toBe('fallback');
});
it('maps dictionary divisions through existing discretionary hyphens',()=>{
  const [word]=hyphenationWords('Silben\u00adtrennung');expect(word.word).toBe('Silbentrennung');expect(word.boundaries[6]).toBe(6);expect(word.boundaries[7]).toBe(8);
});
