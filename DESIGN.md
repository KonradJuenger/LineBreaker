# Interface design

Line Breaker is a desktop typography instrument. Every visible indicator represents a setting, a document measurement, a search measurement, or an actionable state.

## Typography and surfaces

- Interface: Consolas, with Cascadia Mono and monospace fallbacks; tabular numerals for measurements.
- Document previews keep the document's own fonts.
- White panels, neutral gray workspace, black rules and square controls. A fine black rule separates each preview header from its specimen. Larger monospace numbers give real measurements visual weight.
- Use task labels and real states. The sample needs no title.

## Analysis colors

Saturated sRGB anchors define the proof palette in `src/ui/style.css`. The transparent fills are mixed in OKLab.

- White, neutral grays, and black define the application shell, including controls and charts. Only the proof marks and their matching key swatches use color. The frame dimensions and text origin stay fixed across Text, Block, and Analysis.
- Cyan and blue mark contour problems, violet marks divisions, turquoise marks space rivers, orange marks isolated words, and pure magenta marks one-word endings.
- Proof rectangles pair translucent fills with opaque strokes of the same tone. Overlapping fills remain visible. Add connectors for groups and rivers. A one-word ending gets a small labeled callout.
- Black/white inversion: selected variants and enabled analysis overlay.

The header puts example, capture, and reset actions on the left and optimize, verify, and apply on the right. Optimize uses a solid red fill. Above the preview, one toggle shows both Original and Result and highlights the active source. Text, Block, and Analysis sit beside it. The source and display settings are independent and use the same frame. Both sources have the same draggable Flatterzone guide, which fades after pointer inactivity. The details sidebar starts collapsed and opens over the workspace to keep the preview in place. Analysis callouts describe the finding on hover. The finding index and line inspector expose the same evidence without relying on color. Affinity preview boxes and space positions are approximate.

The line inspector covers the original and the result, including lines with no finding. It lists fit, contour, word, break, spacing, paragraph, and adjustment measurements with evidence source where available. Each proof has expandable category totals and paragraph measurements.

Original and Result share a hideable strip of line measurements anchored to their baselines. Its space stays reserved while hidden. Each row shows the line number and character count. Applied tracking and glyph-width changes, hyphenated breaks, and Flatterzone shortfalls use small translucent labels. A row opens the full inspector. Individual hyphenated breaks get their own Analysis marks and cost.

Explicit and Implicit share the rhythm and Flatterzone controls. Explicit exposes edge anchoring and fine typography fitting alongside the rule controls and presets. The variants panel sits left of the preview. The Implicit grid runs from fewer to wider permissions vertically and from lower to higher cost across four columns. Each result pairs its score with a control that cycles through +, ++, and +++ refinements. The selected variant shows its limits, actual adjustments, and cost breakdown.

## Measurements and motion

The readout shows actual frame dimensions, search time, cumulative comparisons, average comparisons per second, completed search paths and layout cost. Partial paths are labeled with prefix cost. Missing values use a dash.

The line profile has a fixed 0–100% axis; each point is a line's width divided by its available width. Its shaded region represents the Flatterzone.

The search activity mark indicates ongoing work. Once complete layouts are available, the preview rotates among the lowest-cost results with Analysis visible. Updates are capped at eight per second. The preview can be paused to inspect a layout, and the final search result restores the selected preview mode. Do not add simulated activity.

At narrower window widths, place the variants panel below the preview and arrange measurements in two rows.
