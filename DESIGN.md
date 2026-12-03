# Interface design

Line Breaker is a desktop typography instrument. Every visible indicator represents a setting, a document measurement, a search measurement, or an actionable state.

## Typography and surfaces

- Interface: Consolas, with Cascadia Mono and monospace fallbacks; tabular numerals for measurements.
- Document previews keep the document's own fonts.
- White source toolbar and controls, a neutral gray specimen surface, thin black rules, and square edges. Translucent neon red marks the primary action and neon cyan marks paragraph locks.
- Use task labels and real states. The sample needs no title.

## Analysis colors

Saturated sRGB anchors define the proof palette in `src/ui/style.css`. The transparent fills are mixed in OKLab.

- Neutral tones define the application shell and charts. The frame dimensions and text origin stay fixed across Text, Block, and Analysis.
- Cyan and blue mark contour problems, violet marks divisions, turquoise marks space rivers, orange marks isolated words, and pure magenta marks one-word endings.
- Proof rectangles pair translucent fills with opaque strokes of the same tone. Overlapping fills remain visible. Add connectors for groups and rivers. A one-word ending gets a small labeled callout.
- Dark fills identify the selected variant and active preview mode.

The source toolbar holds Capture selection, Example text, and More. The workspace splits into composition controls and the variant grid on the left, with text and Line metrics on the right. Verify and Apply sit below the grid. Both panes scroll independently at desktop widths.

Original and Result share the same frame and draggable Flatterzone guide. Text, Block, and Analysis sit beside the source toggle. The guide fades after pointer inactivity. Analysis shows every category and severity and describes each finding on hover. The finding index and line inspector sit below the specimen and expose the same evidence without relying on color. Affinity preview boxes and space positions are approximate.

The line inspector covers the original and the result, including lines with no finding. It lists fit, contour, word, break, spacing, paragraph, and adjustment measurements with evidence source where available. Each proof has expandable category totals and paragraph measurements.

Original and Result share a hideable strip of line measurements anchored to their baselines. Its space stays reserved while hidden. Each row shows the line number and character count. Applied tracking and glyph-width changes, hyphenated breaks, and Flatterzone shortfalls use small translucent labels. A row opens the full inspector. Individual hyphenated breaks get their own Analysis marks and cost.

The variant grid stays near the top of the composition pane beneath rhythm and Flatterzone. The hyphen limit sits directly above the grid and switches between result sets. The grid runs from fewer to wider permissions vertically and from lower to higher cost across four columns. Each result pairs its score with a control that cycles through +, ++, and +++ refinements. Variant details show its limits, actual adjustments, and cost breakdown.

In Result, a neon cyan outline and lock icon appear on paragraph hover or keyboard focus. A click or keyboard activation pins the paragraph's line breaks and typography. Locked paragraphs keep their outline when the variant changes. Clicking again unlocks the paragraph.

## Measurements and motion

The readout shows actual frame dimensions, search time, cumulative comparisons, average comparisons per second, completed search paths and layout cost. Partial paths are labeled with prefix cost. Missing values use a dash.

The line profile has a fixed 0–100% axis; each point is a line's width divided by its available width. Its shaded region represents the Flatterzone.

The search activity mark indicates ongoing work. Once complete layouts are available, the preview rotates among the lowest-cost results with Analysis visible. Updates are capped at eight per second. The preview can be paused to inspect a layout, and the final search result restores the selected preview mode. Do not add simulated activity.

Below the desktop split breakpoint, stack the variant grid above the preview. Measurements use two rows.
