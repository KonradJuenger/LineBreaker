# Line Breaker

Find better line breaks for ragged-right text in Affinity.

Line Breaker is a desktop tool for shaping **Flattersatz**: left-aligned text with an uneven right edge. Choose a natural rhythm or a deliberate alternation of short and long lines, set typography limits, and compare layouts checked by Affinity's own text engine.

The optimizer runs locally. It uses **MCP for communication** and **Affinity's JavaScript SDK for document operations**. No AI model, API key, AI subscription, Codex or Claude installation is required.

![Line Breaker comparing the original paragraph with an Affinity-verified alternating layout](docs/images/line-breaker.png)

**Status:** under active development. Currently supports Windows and targets Affinity 3.3.3 with scripting and MCP enabled.

## Features

- **Flexible rhythm:** natural, automatic alternating, short–long, long–short and repeating custom patterns. Automatic alternation chooses the better starting direction for each paragraph.
- **Flatterzone controls:** adjust the depth of the ragged edge in percent or millimeters, with rhythm strength and target tolerance.
- **Bounded typography changes:** independently allow tracking, horizontal glyph scaling and font-size adjustments, per line or consistently within a paragraph.
- **Hyphenation controls:** offline German and English patterns, automatic language detection, manual overrides and word exceptions. Successive hyphenated lines receive increasing penalties, with a configurable hard limit.
- **Distinct variants:** compare layouts with different line breaks. The app may return fewer than three when the constraints leave little room.
- **Live feedback:** estimated layouts during search, native PDF previews during verification, and activity counters before the first complete result exists.
- **Reusable settings:** save named presets, reset earlier line breaks and apply changes as a single undoable action.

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
2. Select one left-aligned, unlinked rectangular text frame. Selecting text within the frame limits optimization to its containing paragraphs.
3. Click **Capture selection** in Line Breaker. The app reads the text, formatting and frame geometry, then checks that a temporary frame reproduces the original layout.
4. Choose a rhythm, Flatterzone and typography limits. Click **Optimize paragraph**.
5. Compare variants, select a verified result, and click **Apply in Affinity**.
6. Adjust the settings and search again. Apply refreshes the captured paragraph automatically.

Each Apply is one undoable action in Affinity. **Example text** lets you explore the controls without editing a document; study results cannot be applied.

### Reset an earlier optimization

Capture the frame and click **Reset line breaks**, including after closing and reopening the app. It removes forced line breaks, discretionary hyphens and no-break restrictions in the captured paragraphs, allowing the text to reflow.

Paragraph breaks, ordinary hyphens and current typography are preserved. Reset is one undoable action. Use Affinity Undo to reverse all changes from an Apply.

### Search settings and progress

**Updates per second** limits intermediate preview updates from 0 to 30. The default is 12; 0 shows final results only. Updates appear when a new layout is available, rather than at a guaranteed frequency. The search counters refresh at the selected rate. At 0, the counters refresh twice a second and the preview shows only final results.

Search status distinguishes hyphenation preparation, font loading, line-break exploration and alternative searches. Line depth, characters explored, comparisons and elapsed time indicate activity; they are not a completion percentage. A complete preview can appear only after a full layout is found.

Explicit line breaks are optional and off by default. You can also preserve the line count or include the final line in the rhythm. Word spacing and frame geometry are preserved.

Word / space toggles a faint cyan word outline and violet space overlay. Native word boxes are approximate visual guides; they do not change document typography. During search, an activity mark stays visible. Exploring previews show promising partial layouts. The first complete layout stays on screen while the optimizer looks for better candidates. Applying still requires Affinity verification.

## How verification works

HarfBuzz measures text from local font files. The search reuses feasible line measurements across paths at each text position. It penalizes breaks far inside the target zone and very short final fragments. Predictions can differ from Affinity's composition, so finalists are checked in temporary Affinity documents.

PDF.js reads the resulting line boundaries and widths and renders previews with embedded fonts. Affinity's measured widths replace estimates before candidates are ranked. Intermediate layouts remain marked **Estimated** until checked.

After Apply, the app checks that the result preserves verified line boundaries, matches widths within 0.25 pt, and fits the frame. A failed check triggers a rollback. A fingerprint of source text, formatting and geometry prevents applying a result to a changed document.

## Current limits

- Supports horizontal Latin text and single-column, rectangular, unrotated, unlinked frames. Ordinary frame resizing is supported; scaled text and transformed groups are not currently supported.
- Tabs, special text fields and unsupported glyphs are rejected. Insets, columns, object wraps or other settings that cannot be reproduced in a temporary frame are rejected.
- Dynamic filler text must be expanded to editable text in Affinity before capture; see [Affinity's filler text help](https://www.affinity.studio/help/text-filler-text/).
- Existing text overflow must be resolved before capture. Exact font matching is required; fonts are not silently substituted.
- Language detection supports German and English. Uncertain detection falls back to US English, identified in the language selector. Use manual overrides and word exceptions where appropriate.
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
| `npm run package` | Build a Windows NSIS installer in `release/`. |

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
| Affinity disconnected | Enable MCP, restart Affinity, then use **Affinity → Reconnect** in Line Breaker. |
| Font file required | Use **Add font file** to select the exact font used in the document. |
| Expand filler text | In Affinity, choose **Text → Expand → Expand Field**, then capture the frame again. |
| Document changed | Capture the selection again before searching or applying. |
| No verified candidate fits | Widen allowed typography limits or enable explicit line breaks. |
| Search takes a long time | Check the activity counters. Narrow typography ranges, optimize fewer paragraphs, or use **Cancel search** to adjust settings. |

## Local data

The app connects to Affinity's loopback SSE endpoint at `http://[::1]:6767/sse`. Its transport accepts local HTTP addresses only and makes no AI-provider calls. A global Codex MCP configuration is not needed.

Text and previews stay on the computer. Temporary PDFs are exported to `Desktop/Line Breaker` and removed on normal exit; interrupted sessions may leave files there. Presets, font mappings and UI preferences are stored locally. The existing `flatterwerk` user-data directory is retained across the rename.

The packaged app includes the MCP transport, SDK operation scripts and PDF worker assets. Electron supplies its runtime, so the installed app does not require a separate Node.js installation.

## Credits

The supplied [Affinity JSLib](JSLib/) retains Canva's BSD 3-Clause notices. Dependencies and hyphenation patterns retain their respective licenses.

Line Breaker is an independent project and is not affiliated with Affinity or Canva.
