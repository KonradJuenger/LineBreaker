/** Version the thresholds and weights together so experiment outputs stay comparable. */
export const METRIC_PROFILE = {
  id: 'flattersatz-v2',
  nearEdge: .025,
  exposedEdge: .045,
  wideGapEm: .48,
  gapSpreadEm: .16,
  paragraphCue: .04,
  preferredFragment: 4,
  weights: {
    flat: .9, stair: .7, bulge: 1.8, tip: 2.4, repeated: 3,
    hyphen: 2.5, shortFragment: .7, singleLetter: 9, gap: 5, paragraph: 2,
  },
};
export type MetricProfile = typeof METRIC_PROFILE;
