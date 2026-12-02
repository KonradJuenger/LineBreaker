# Interface design

Line Breaker is a desktop typography instrument. Every visible indicator represents a setting, a document measurement, a search measurement, or an actionable state.

## Typography and surfaces

- Interface: Consolas, with Cascadia Mono and monospace fallbacks; tabular numerals for measurements.
- Document previews keep the document's own fonts.
- White panels, neutral gray workspace, black rules and square controls. A fine black rule separates each preview header from its specimen. Larger monospace numbers give real measurements visual weight.
- Use task labels and real states. The sample needs no title.

## Analysis colors

Tokens live in `src/ui/style.css` and use OKLab.

- Cyan signal: the Flatterzone and active exploration. The line profile and its axes use black.
- Violet: space rivers and hyphenation marks.
- Muted green: a verified result, also identified by its text label.
- Black/white inversion: selected variants and enabled analysis overlay.

Block replaces words with black boxes. Analysis opens with all proof categories visible. Put contour marks in the rag, division marks below the words, and river tracks in the interior spaces. The finding index and line inspector expose the same evidence without relying on color. Filter by category or severity and link the two proofs by source span. Affinity preview boxes and space positions are approximate.

## Measurements and motion

The readout shows actual frame dimensions, search time, cumulative comparisons, average comparisons per second, completed search paths and layout cost. Partial paths are labeled with prefix cost. Missing values use a dash.

The line profile has a fixed 0–100% axis; each point is a line's width divided by its available width. Its shaded region represents the Flatterzone.

The search activity mark indicates ongoing work. Exploration previews show leading partial paths until the search finds a complete layout. Partial paths cannot be applied. Preview and counter updates are capped automatically. Do not add simulated activity.

At narrower window widths, stack document previews and arrange measurements in two rows rather than clipping the comparison.
