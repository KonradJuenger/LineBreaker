import type { LayoutReport } from '../core/layout-analysis';

export type Rhythm = 'natural' | 'alternating' | 'short-long' | 'long-short' | 'custom';
export type SearchMode = 'explicit' | 'implicit';
export type RefinementStage = 1 | 2 | 3;
export type RefinementCost = 'hyphenation' | 'tracking' | 'glyph width' | 'line count';
export type Language = 'de' | 'en-us' | 'en-gb';
export interface Limits { enabled: boolean; min: number; max: number }
export interface OptimizerOptions {
  /** Search-only room around the current pattern target, expressed as a fraction of the measure. */
  zoneSlack?: number;
  languageAwareness?: 0|1|2;
  avoidRivers: boolean; avoidShortEndings: boolean; preferPunctuation: boolean;
  rhythm: Rhythm; zone: number; strength: number; tolerance: number;
  anchorRhythm: boolean; fitTypography: boolean;
  pattern: ('short' | 'medium' | 'long')[]; includeFinal: boolean;
  tracking: Limits; widthScale: Limits;
  perLine: boolean; explicitBreaks: boolean; preserveLineCount: boolean; allowFrameReflow: boolean;
  language: 'auto' | Language; hyphenate: boolean;
  minPrefix: number; minSuffix: number; maxHyphens: number | null;
  maxHyphensPerParagraph?: number;
  exceptions: Record<string, string>; forbidden: string[];
}
export interface GlyphStyle {
  begin: number; end: number; family: string; postscript: string; style: string;
  size: number; tracking: number; scaleX: number; scaleY: number;
  color?: {r:number;g:number;b:number;alpha:number};
  baseline?: number;
}
export interface ParagraphStyle {
  begin: number; end: number; left: number; right: number; first: number;
  leading: number; before: number; after: number;
}
export interface DocumentSnapshot {
  version: 1; id: string; fingerprint: string; name: string; text: string;
  // UTF-16 boundaries -> Affinity story positions. Interior surrogate boundaries are -1.
  positions: number[]; glyphs: GlyphStyle[]; paragraphs: ParagraphStyle[];
  selection: { begin: number; end: number }; frame: { width: number; height: number };
  frames?: {nodeId:string;top:number;width:number;height:number;begin:number}[];
  pdfParts?: {pdf:string;top:number;width:number;height:number}[];
  dpi: number; baselinePdf?: string; originalLines?: LineMeasurement[];
  warnings: string[]; demo?: boolean;
  languageHints?: {begin:number;end:number;language:string}[];
  reflowBreaks?:number[];
  target?: { documentId: string; nodeId: string; history: number };
  rawBox?: { x: number; y: number; width: number; height: number };
}
export interface Adjustment { tracking: number; widthScale: number }
export interface WordGap {left:number;right:number}
export type GeometrySource = 'native PDF' | 'shaped estimate' | 'fitted estimate';
export type BreakKind = 'space' | 'pattern' | 'approved' | 'discretionary' | 'native division' | 'literal hyphen' | 'forced' | 'paragraph';
export interface LineMeasurement extends Adjustment {
  measureInset?: number;
  /** Frame containing this line in the native PDF export. */
  frameIndex?: number;
  wordGaps?: WordGap[];
  geometrySource?: GeometrySource;
  gapSource?: GeometrySource;
  breakKind?: BreakKind;
  begin: number; end: number; next: number; text: string; width: number;
  available: number; x: number; y: number; height: number;
  hyphen: boolean; paragraph: number; final: boolean;
}
export interface ScoreBreakdown {rhythm:number;contour:number;breaks:number;adjustments:number;spacing:number;length:number}
export interface Candidate {
  measureInset?: number;
  referenceZone?: number;
  zoneFreedom?: 1|2;
  freedomRow?: boolean;
  graphOnly?: boolean;
  comparison?: {visual:number; reading:number; hyphens:number; tracking:number; scaling:number;
    rag?:{placement:number;shape:number;defects:number;rivers:number}};
  searchMode?: SearchMode;
  searchPass?: number;
  report?: LayoutReport;
  scoreBreakdown?: ScoreBreakdown;
  breakOnly?: boolean;
  refinement?: {originalId:string;stage:RefinementStage;discounts:RefinementCost[];trackingFit?:{before:number;after:number;evenFallback:boolean}};
  rivers?: number;
  partial?: boolean;
  id: string; lines: LineMeasurement[]; score: number; changes: number;
  status: 'estimated' | 'verified' | 'rejected'; reason?: string; pdf?: string;
  options: OptimizerOptions;
}
export interface OptimizationResult {candidates:Candidate[];refinements:Candidate[];unavailable?:string[];lockedParagraphs?:number[]}
export interface ApplyPatch {
  snapshotId: string; fingerprint: string; candidate: Candidate;
}
export interface ApplyResult { message:string;snapshot:DocumentSnapshot|null }
export interface ApplyRejected { message:string;candidate:Candidate }
export interface SearchTelemetry {phase:string;line:number;visited:number;total:number;comparisons:number;layouts:number;elapsedMs:number}
export interface Progress { stage: string; completed: number; total: number;stats?:SearchTelemetry }
export interface FontBinding { postscript: string; path: string; index: number }
export interface SessionState { connected: boolean; busy: boolean; snapshot: DocumentSnapshot | null }
export interface DesktopAPI {
  state(): Promise<SessionState>;
  connect(): Promise<SessionState>;
  capture(): Promise<DocumentSnapshot>;
  demo(): Promise<DocumentSnapshot>;
  optimize(options: OptimizerOptions, reuse?:boolean, liveHyphenBudget?:1|2|3): Promise<OptimizationResult>;
  toggleParagraphLock(candidateId:string, paragraph:number):Promise<OptimizationResult>;
  cancel(): Promise<void>;
  verify(candidateId: string): Promise<Candidate>;
  apply(candidateId: string): Promise<ApplyResult | ApplyRejected>;
  resetLineBreaks(): Promise<ApplyResult>;
  addFont(): Promise<string | null>;
  savePreset(name: string, options: OptimizerOptions): Promise<void>;
  presets(): Promise<Record<string, OptimizerOptions>>;
  readPdf(path: string): Promise<Uint8Array>;
  onProgress(callback: (progress: Progress) => void): () => void;
  onCandidates(callback: (candidates: Candidate[]) => void): () => void;
  onSearchGraph(callback: (candidates: Candidate[]) => void): () => void;
  onConnection(callback:(connected:boolean)=>void):()=>void;
}
declare global { interface Window { flatterwerk: DesktopAPI } }
