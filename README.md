# Line Breaker

Find better line breaks for ragged-right text in Affinity.

Line Breaker is a desktop tool for shaping **Flattersatz**: left-aligned text with an uneven right edge. Choose a rhythm, compare layouts across typography limits, and check the result with Affinity's own text engine.

The optimizer runs locally. It uses **MCP for communication** and **Affinity's JavaScript SDK for document operations**. No AI model, API key, AI subscription, Codex or Claude installation is required.

![Line Breaker showing the variant grid, line metrics, and a locked paragraph with Analysis marks](docs/images/line-breaker.png)

**Status:** under active development. Currently supports Windows and targets Affinity 3.3.3 with scripting and MCP enabled.

## Features

- **Flexible rhythm:** natural, automatic alternating, short–long, long–short and repeating custom patterns. Automatic alternation chooses the better starting direction for each paragraph.
- **Automatic search:** the solver keeps your rhythm and Flatterzone while trying combinations of composition controls. The grid shows which changes each row allows.
- **Flatterzone controls:** adjust the depth of the ragged edge in percent or millimeters. Nearby breaks incur a small cost. One deep setback can cost more than several slight misses of the same combined depth.
- **Breaks first:** compare the break-only row with layouts that also allow hyphenation, tracking, and glyph scaling.
- **Hyphenation:** offline German and English patterns, automatic language detection, and a per-paragraph hyphen limit. Consecutive and repeated hyphen endings cost more.
- **Paragraph quality:** multiline paragraphs must end with at least two words. The solver checks visual paragraph cues, protects common word groups such as numbers with units, and weighs rivers of aligned word spaces. Variant details show the estimated river count.
- **Distinct variants:** compare layouts with different line breaks. Tight constraints can leave fewer results to compare.
- **Live feedback:** the Graph plots scored layouts during Optimize. The search samples Flatterzone depths and measures with shallow passes, then fits and refines a shortlist instead of repeating the full search for each permission and refinement.
- **Paragraph locks:** keep a result paragraph's line breaks and typography as you compare alternatives or search again.

## Requirements

- Windows.
- Affinity 3.3.3 with its MCP server enabled and permission for temporary desktop file exports.
- The exact fonts used by the selected text, installed locally or supplied as font files.
- Node.js 24 and npm to run from source.

## Run from source

From the repository root, open PowerShell and run:

```powershell
npm ci --legacy-peer-deps
npm run dev
```

Development mode reloads UI changes automatically. Backend changes restart Electron after the current operation finishes; SDK operation changes take effect on the next request. No installer is needed to iterate.

Launching again restores the existing window. Search settings survive reloads and restarts.

## Use with Affinity

1. Enable Affinity's MCP server in **Settings**, allow the required desktop file access, and restart Affinity.
2. Select one left-aligned rectangular text frame (or any frame in a supported linked chain). Selecting text within the frame limits optimization to its containing paragraphs.
3. Click **Capture selection** in Line Breaker. The app reads the text, formatting and frame geometry, then checks that a temporary frame reproduces the original layout.
4. Set the rhythm and Flatterzone, then click **Optimize paragraph**.
5. Choose a layout from the grid on the left. Hover over a paragraph in the Result preview and click to lock its composition. Click it again to unlock. Choose **Verify in Affinity** for a native preview or **Apply in Affinity** to verify and apply in one step.
6. Adjust the settings and search again. Apply refreshes the captured paragraph automatically.

Each Apply is one undoable action in Affinity. Use **Example text** to try the controls on a deliberately rough three-paragraph layout. Its uneven rag, split number and unit, and one-word endings are visible in Original before searching.

### Reset an earlier optimization

Capture the frame and choose **More → Reset line breaks**, including after closing and reopening the app. It removes forced line breaks, discretionary hyphens and no-break restrictions in the captured paragraphs, allowing the text to reflow.

Paragraph breaks, ordinary hyphens and current typography are preserved. Reset is one undoable action. Use Affinity Undo to reverse all changes from an Apply.

### Search settings and progress

The variant grid shows eight rows with the same rhythm, Flatterzone, and scoring rules. **Hyphens per paragraph** switches the hyphenation rows between 1, 2, 3, and Unlimited discretionary divisions per paragraph. Optimize prepares all four budgets and their refinement stages. The rows without hyphenation stay visible for comparison. Glyph scaling follows tracking and starts when tracking reaches the limit in the same direction. Open the variant details below the grid to see hyphen counts, typography adjustments, and the cost breakdown.

In **Graph**, Typographic intervention is zero for a layout that keeps the source tracking and glyph widths and uses no discretionary hyphens. Each discretionary hyphen adds one point. Tracking and scaling charges grow with the square of the change and with the amount of text affected. Abrupt changes between neighboring lines also add cost. Language findings remain visible in Analysis.

**Rag fit** scores every result against the requested Flatterzone and captured measure. For a selected pattern, placement measures the average signed shift from the targets. Pattern shape measures how much the line endings vary around that shift. A coherent shift has a placement cost and zero shape cost. Deep cuts, unintended stairs, and rivers have separate penalties. Natural rhythm uses the Flatterzone and contour instead of prescribed steps. Lower costs plot higher.

The **Flatterzone freedom** row follows **Line breaks only**, before hyphenation. It keeps whole words, source typography, and the captured measure. **+** gives 2.5 percentage points of freedom and **++** gives 5. Optimize samples both as shallower or deeper targets and as softer limits around the requested depth. Each sampled geometry also gets searches with hyphenation, uniform or fitted tracking, and glyph scaling. One traversal within each typography family keeps layouts across paragraph hyphen budgets. Whole-paragraph selections can also sample two narrower measures, up to 4% smaller. In the Graph, a ragged-edge icon marks freedom and an underline marks a narrower measure. All results share the same scoring reference and Pareto frontier. Selecting a result updates the guide, line metrics, and Analysis. Applying a narrower measure adds a right indent to whole paragraphs in Affinity while keeping the frame geometry.

The activity indicator stays visible during search and verification. During search, the preview rotates through up to four of the lowest-cost complete layouts with Analysis visible, at up to eight updates per second. **Pause preview** freezes the displayed layout for inspection while the solver continues. The final result restores your selected preview mode.

Optimize prepares the original layouts and all available refinement stages. The button next to each score cycles through **+**, **++**, and **+++**. **+** halves optional costs. **++** makes clean hyphens free, bars consecutive hyphenated lines, and reduces the other optional costs to one sixth. Line breaks only uses the discounts on line count. **+++** uses the **++** breaks and fine-tunes tracking by up to 6 thousandths of an em. Select the score to return to the original variant.

Locked paragraphs retain their line breaks and typography, and can move vertically when earlier paragraphs grow or shrink. The grid disables combinations that overflow or require a locked paragraph to fit a different linked frame. Capture, reset, and apply start a new set of results and clear the locks.

Use the **Original / Result** toggle above the text to switch sources in the same frame. **Text**, **Block**, and **Analysis** sit beside it. **Block** replaces words with solid black boxes, leaving the spacing and line breaks visible. Word box dimensions in Affinity-rendered previews are approximate.

Move the pointer over either preview to reveal the Flatterzone, then drag its inner edge. The guide hides after 1.5 seconds of inactivity. Changing the zone leaves the current composition in place until the next search.

**Analysis** shows all finding categories and severities for the displayed text, with counts comparing the original and selected result. Every hyphenated break is marked and carries a cost. Hover a callout for an explanation. The finding index and line inspector sit below the preview. **Line metrics** shows a hideable strip beside either source. Its translucent labels flag applied tracking or scaling, hyphenated breaks, and Flatterzone shortfalls.

A long line aims for the outer edge, a short line for the inner edge, and a medium line for the midpoint. The solver also compares the steps between neighboring lines, so a coherent shift can beat a layout with smaller individual misses and uneven steps. Natural rhythm judges the contour without a fixed pattern.

A clean hyphen costs 0.12 points. It can earn that cost back through a closer fit. Short fragments and successive or repeated divisions cost more. A pair with one intervening line also costs more as that line recedes inside its neighbors. This penalty includes visible literal hyphens and stays active in every refinement stage. Small tracking and width changes cost relatively little, and stronger changes get progressively more expensive.

Rows that allow tracking or glyph scaling consider per-line values within their bounds. The optimizer weighs the improved fit against the typography changes and verifies native results in Affinity on demand. On wider lines, breaks after punctuation get a small preference when they compete with similarly good breaks. [TypeSCHOOL on Flattersatz](https://typeschool.de/typografie-flattersatz-soll-flattern/)

A space river is a track of aligned spaces across three or more lines. The optimizer estimates the position of internal word spaces on shortlisted layouts and penalizes connected tracks, with a larger penalty for longer rivers. After verification, the estimates are fitted to Affinity's measured line positions and widths. [Finding Paths and Damming Rivers](https://report-hub.scs.carleton.ca/thesisPage/12/)

## How verification works

HarfBuzz measures text from local font files. The search analyzes shortlisted layouts and ranks them in the grid. Paragraph endings are evaluated in context. A short last line can make a flush paragraph start clearer.

Verify and Apply check only the selected variant in a temporary Affinity document. PDF.js reads the resulting line boundaries and widths and renders the native preview with embedded fonts. A successful check is reused when applying a verified variant. If Affinity wraps the text differently, the rejected estimate stays available for comparison and you can try another variant.

Both checks compare line breaks by source character positions and ask Affinity whether the text is overset. The app checks Affinity's glyph outlines for new right-edge overhang, preserving any overhang present in the source frame. PDF export can round tracking, so the app uses PDF widths for preview and analysis. A failed check after Apply triggers a rollback. A fingerprint of source text, formatting and geometry prevents applying a result to a changed document.

## Current limits

- Supports horizontal Latin text and single-column, rectangular, unrotated frames. Linked frames can have different widths and appear as separate boxes below one another in flow order. Enable **Allow text to move between linked frames** to let optimization change which text belongs to each box; it is off by default. Ordinary frame resizing is supported; scaled text and transformed groups are not currently supported.
- Tabs, special text fields and unsupported glyphs are rejected. Insets, columns, object wraps or other settings that cannot be reproduced in a temporary frame are rejected.
- Dynamic filler text must be expanded to editable text in Affinity before capture; see [Affinity's filler text help](https://www.affinity.studio/help/text-filler-text/).
- Existing text overflow must be resolved before capture. Exact font matching is required; fonts are not silently substituted.
- Page and column widows and orphans depend on where text flows between pages or columns. Line Breaker works within a frame, so those rules belong to Affinity's pagination controls. [Hurenkind und Schusterjunge](https://de.wikipedia.org/wiki/Hurenkind_und_Schusterjunge)
- Language detection supports German and English. Uncertain detection falls back to US English. Variant details show the language used.
- Long paragraphs and broad typography ranges increase search time. Search is heuristic and does not guarantee a globally optimal layout or linguistically correct hyphenation.

## Development

| Command | Action |
| --- | --- |
| `npm run dev` | Start Electron with UI reloads and backend watching. |
| `npm run check` | Check TypeScript. |
| `npm test` | Run local tests; live Affinity cases are skipped by default. |
| `npm run build` | Create a local production build. |
| `npm start` | Run that production build. |
| `npm run test:ui` | Run desktop tests against the local build. |
| `node scripts/benchmark-search.mjs` | Measure search time, time to the first complete layout and measurement reuse on five font-backed examples. |
| `npm run benchmark:quality` | Run the internal German and English quality cases with the production worker and write the per-line JSON report and visual proof under `.flatterwerk/quality`. |
| `npm run package` | Build a Windows NSIS installer in `release/`. |

In one local run, the long alternating benchmark dropped from about 4.7 seconds to 0.29 seconds. A follow-up search for alternative breaks took about 38 ms with no new width measurements. These timings cover the optimizer. Affinity verification runs on demand.

Use the quality runner with `--suite full` for all six passages, three measures, and Georgia and Arial. Use `--case` to repeat one passage, `--text` with `--language` and `--width` to measure your own text, or `--profile` to supply a JSON threshold and weight override. `--serif` and `--sans` accept local font files. The report records font hashes and marks the held-out passages. To compare a prior engine, supply its bundled desktop worker with `--legacy`. The current workspace has a pre-rewrite bundle at `.flatterwerk/flattersatz-legacy-worker.cjs`. A clean checkout can run the greedy and current comparison without that local artifact.

Add `--frontier` to benchmark time to the first graph point and rag fit at matched intervention budgets. The report compares requested geometry, narrower measures, soft limits, and changed depth at both freedom levels. It counts which combinations reach the final candidate set. With a prior implicit-search worker bundle, the runner also compares the two runs at the prior worker's completion time.

To run integration tests with Affinity open and MCP enabled:

```powershell
npm run build
$env:FLATTERWERK_LIVE = '1'
npm test
npm run test:ui
```

Live tests create disposable fixture documents. Desktop tests use separate temporary profiles to avoid competing with the development app's browser storage. The `FLATTERWERK_*` environment names are retained from the project's earlier name.

### Project structure

```text
src/core/        Search, scoring, layout diversity and verification
src/desktop/     Electron, MCP client, font measurement and workers
src/ui/          React interface and PDF previews
src/shared/      Types, defaults and option validation
affinity/        SDK document operations and diagnostic capture script
scripts/         Development, build and MCP diagnostic tools
tests/           Unit, native integration and desktop tests
JSLib/           Supplied Affinity SDK reference source
```

The app uses Electron, React, TypeScript, Vite, HarfBuzz, Hyphenopoly, fontkit and PDF.js. `scripts/probe-affinity-mcp.mjs` checks the transport; `scripts/native-development.mjs` exercises the document client. JSLib is reference material and is not installed into Affinity.

## Troubleshooting

| Problem | Try |
| --- | --- |
| Affinity disconnected | Enable MCP, restart Affinity, then choose **More → Reconnect to Affinity** in Line Breaker. |
| Font file required | Use **Add font file** to select the exact font used in the document. |
| Expand filler text | In Affinity, choose **Text → Expand → Expand Field**, then capture the frame again. |
| Document changed | Capture the selection again before searching or applying. |
| No verified candidate fits | Try a variant from a row with wider limits. |
| Search takes a long time | Check the activity counters. Optimize fewer paragraphs or use **Cancel search** to adjust settings. |

## Local data

The app connects to Affinity's loopback SSE endpoint at `http://[::1]:6767/sse`. Its transport accepts local HTTP addresses only and makes no AI-provider calls. A global Codex MCP configuration is not needed.

Text and previews stay on the computer. Temporary PDFs are exported to `Desktop/Line Breaker` and removed on normal exit; interrupted sessions may leave files there. Presets, font mappings and UI preferences are stored locally. The existing `flatterwerk` user-data directory is retained across the rename.

The packaged app includes the MCP transport, SDK operation scripts and PDF worker assets. Electron supplies its runtime, so the installed app does not require a separate Node.js installation.

## Credits

The supplied [Affinity JSLib](JSLib/) retains Canva's BSD 3-Clause notices. Dependencies and hyphenation patterns retain their respective licenses.

Line Breaker is an independent project and is not affiliated with Affinity or Canva.
