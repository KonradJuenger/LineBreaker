import type {OptimizerOptions,RefinementCost,RefinementStage} from '../shared/types';

/** Version the thresholds and weights together so experiment outputs stay comparable. */
export const METRIC_PROFILE = {
  id: 'line-breaker-v2.1',
  nearEdge: .025,
  flatFill: .96,
  exposedEdge: .045,
  wideGapEm: .48,
  gapSpreadEm: .16,
  paragraphCue: .04,
  preferredFragment: 4,
  weights: {
    rhythmTarget: 8, rhythmStep: 2.5, evenFallback: 1.2, evenStep: 8, evenProjection: 16,
    lineCount: .35, zoneShortfall: 75, deepShortfall: 3600, setback: 18, cut: 600, shallowTurn: .4,
    flat: .55, stair: .45, bulge: 1.3, tip: 1.2,
    hyphen: .12, approvedHyphen: .04, literalHyphen: .03, hyphenRun: .35, repeated: .85, shortFragment: .10, singleLetter: 4,
    nearbyHyphen: .18, hyphenSetback: .34,
    tracking: .18, glyphWidth: .28, trackingChange: .08, glyphWidthChange: .10,
    gap: 4, river: .55, riverContinuation: .35, paragraph: 1.6,
    title: .7, name: 2.2, wordGroup: 3.5, punctuation: 3, punctuationPreference: .10,
  },
};
export type MetricProfile = typeof METRIC_PROFILE;

export function refinementDiscounts(options:OptimizerOptions):RefinementCost[]{
  const discounts:RefinementCost[]=[];
  if(options.hyphenate)discounts.push('hyphenation');
  if(options.tracking.enabled)discounts.push('tracking');
  if(options.tracking.enabled&&options.widthScale.enabled)discounts.push('glyph width');
  return discounts.length?discounts:['line count'];
}

const discountedWeights={hyphenation:['hyphen','approvedHyphen'],tracking:['tracking','trackingChange'],
  'glyph width':['glyphWidth','glyphWidthChange'],'line count':['lineCount']} as const;
export const refinementDivisor=(stage:RefinementStage)=>stage===1?2:6;

export function refinementSearchOptions(options:OptimizerOptions,stage:1|2):OptimizerOptions{
  return stage===2&&options.hyphenate?{...options,maxHyphens:Math.min(options.maxHyphens??1,1)}:options;
}

export function refinementProfile(stage:RefinementStage|undefined,discounts:RefinementCost[]=[]):MetricProfile{
  if(!stage)return METRIC_PROFILE;
  const weights={...METRIC_PROFILE.weights};
  const divisor=refinementDivisor(stage);
  for(const discount of discounts){
    const multiplier=stage!==1&&discount==='hyphenation'?0:1/divisor;
    for(const weight of discountedWeights[discount])weights[weight]*=multiplier;
  }
  return {...METRIC_PROFILE,id:`${METRIC_PROFILE.id}-discount-${divisor}-${discounts.join('+').replaceAll(' ','-')}`,weights};
}
