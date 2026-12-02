/** Version the thresholds and weights together so experiment outputs stay comparable. */
export const METRIC_PROFILE = {
  id: 'flattersatz-v6',
  nearEdge: .025,
  flatFill: .96,
  exposedEdge: .045,
  wideGapEm: .48,
  gapSpreadEm: .16,
  paragraphCue: .04,
  preferredFragment: 4,
  weights: {
    flat: .9, stair: .7, bulge: 1.8, tip: 2.4, repeated: 3,
    hyphen: 2.5, approvedHyphen: 1.8, hyphenRun: 3, shortFragment: .7, singleLetter: 9, gap: 5, paragraph: 2,
    title: 1, name: 3, wordGroup: 5,
  },
};
export type MetricProfile = typeof METRIC_PROFILE;
