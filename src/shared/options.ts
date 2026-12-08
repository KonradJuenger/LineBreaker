import type { OptimizerOptions } from './types';
export const DEFAULTS: OptimizerOptions = {
  languageAwareness: 0,
  avoidRivers: true, avoidShortEndings: true, preferPunctuation: true,
  rhythm: 'natural', zone: 0.15, strength: 1, tolerance: 0.02,
  anchorRhythm: false, fitTypography: true,
  pattern: ['short', 'long', 'long'], includeFinal: false,
  tracking: { enabled: false, min: -10, max: 10 },
  widthScale: { enabled: false, min: 0.98, max: 1.02 },
  perLine: true, explicitBreaks: false, preserveLineCount: false, allowFrameReflow: false,
  language: 'auto', hyphenate: true, minPrefix: 3, minSuffix: 3, maxHyphens: null,
  exceptions: {}, forbidden: [],
};
export function validateOptions(value: unknown): OptimizerOptions {
  const o = value as OptimizerOptions;
  const number = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;
  if (!o || !['natural', 'alternating', 'short-long', 'long-short', 'custom'].includes(o.rhythm) ||
    !number(o.zone, 0.01, 0.5) || !number(o.strength, 0, 1) || !number(o.tolerance, 0, 0.2) ||
    !Array.isArray(o.pattern) || !o.pattern.length || o.pattern.length > 12 || o.pattern.some(p => !['short', 'medium', 'long'].includes(p)) ||
    !['auto', 'de', 'en-us', 'en-gb'].includes(o.language) || !number(o.minPrefix, 2, 10) || !number(o.minSuffix, 2, 10) || !(o.maxHyphens===null||number(o.maxHyphens, 0, 10))) throw new Error('Invalid rhythm or hyphenation settings.');
  for (const [key, min, max] of [['tracking', -100, 100], ['widthScale', 0.9, 1.1]] as const) {
    const l = o[key];
    if (!l || typeof l.enabled !== 'boolean' || !number(l.min, min, max) || !number(l.max, min, max) || l.min > l.max) throw new Error(`Invalid ${key} limits.`);
  }
  for (const key of ['includeFinal', 'perLine', 'explicitBreaks', 'preserveLineCount', 'hyphenate'] as const) if (typeof o[key] !== 'boolean') throw new Error(`Invalid ${key}.`);
  if(o.maxHyphensPerParagraph!==undefined&&(!Number.isInteger(o.maxHyphensPerParagraph)||o.maxHyphensPerParagraph<0))throw new Error('Invalid paragraph hyphenation limit.');
  if(o.zoneSlack!==undefined&&!number(o.zoneSlack,0,.05))throw new Error('Invalid Flatterzone allowance.');
  if (!o.exceptions || typeof o.exceptions !== 'object' || Array.isArray(o.exceptions) || !Array.isArray(o.forbidden) || o.forbidden.some(x => typeof x !== 'string')) throw new Error('Invalid word exceptions.');
  for (const [word, divided] of Object.entries(o.exceptions)) if (typeof divided !== 'string' || divided.replaceAll('|', '') !== word || !divided.includes('|')) throw new Error(`Use | to mark approved divisions in “${word}”.`);
  const {previewUpdatesPerSecond: _legacyRate,fontScale: _legacyFontScale,...saved}=structuredClone(o as OptimizerOptions & {previewUpdatesPerSecond?:unknown;fontScale?:unknown});
  if(saved.languageAwareness===undefined)saved.languageAwareness=0;
  if(![0,1,2].includes(saved.languageAwareness))throw new Error('Invalid language awareness level.');
  for(const key of ['avoidRivers','avoidShortEndings','preferPunctuation','anchorRhythm','fitTypography','allowFrameReflow'] as const){
    if(saved[key]===undefined)saved[key]=DEFAULTS[key];
    if(typeof saved[key]!=='boolean')throw new Error(`Invalid ${key}.`);
  }
  if(!saved.tracking.enabled)saved.widthScale.enabled=false;
  return saved;
}
