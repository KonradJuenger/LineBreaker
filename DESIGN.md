# Interface design

Line Breaker is a desktop typography instrument. Every visible indicator represents a setting, a document measurement, a search measurement, or an actionable state.

## Typography and surfaces

- Interface: Consolas, with Cascadia Mono and monospace fallbacks; tabular numerals for measurements.
- Document previews keep the document's own fonts.
- White panels, neutral gray workspace, black rules and square controls. A fine black rule separates each preview header from its specimen. Larger monospace numbers give real measurements visual weight.
- Use task labels and real states. The sample needs no title.

## Analysis colors

Tokens live in `src/ui/style.css` and use OKLab.

- Cyan signal: word fills, the Flatterzone and active exploration. Word outlines, the line profile and its axes use black.
- Violet: whitespace and hyphenated-line markers.
- Muted green: a verified result, also identified by its text label.
- Black/white inversion: selected variants and enabled analysis overlay.

The native canvas overlay reads the same CSS color tokens. Word boxes are approximate display guides; they do not alter document formatting.

## Measurements and motion

The readout shows actual frame dimensions, search time, cumulative comparisons, average comparisons per second, completed search paths and layout cost. Partial paths are labeled with prefix cost. Missing values use a dash.

The line profile has a fixed 0–100% axis; each point is a line's width divided by its available width. Its shaded region represents the Flatterzone.

The search activity mark indicates ongoing work. Exploration previews show leading partial paths until the search finds a complete layout. Partial paths cannot be applied. The preview rate also controls the cadence of live counters. A rate of zero hides intermediate layouts. Do not add simulated activity.

At narrower window widths, stack document previews and arrange measurements in two rows rather than clipping the comparison.
