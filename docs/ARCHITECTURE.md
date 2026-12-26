# Architecture and trust boundaries

## Current reading workflow

```text
screenshot → enabled image-reading service ────────────┐
           ↘ macOS local OCR → review when needed ──────┤
pasted / copied English ───────────────────────────────┤
                                                      ↓
                                      independent reading card
                                                       ↓
                             paragraph translation + optional term suggestions
                                                       ↓ on explicit lookup
                                      contextual concept explanation
                                                       ↓ on explicit save
                               local Markdown card store ↔ card-box window
```

`reading-pins.js` owns independent native windows, source revision, per-window cancellation and temporary state. Text capture bypasses screen permission and OCR. Screenshot capture uses the same reading manager. Window-specific sandboxed preloads accept only their bounded actions.

`reading-home.js` coordinates the home and the most recently focused reader. Home receives only the open count and an explicit focus request via `reading:windows-changed`. It can invoke `reading:show-latest` without an ID. Each live card sees its ordinal and total through a separate event so opening another card cannot re-render a draft. Next and previous actions use the sender's position in opening order, excluding reference windows. Switching has no provider or storage side effects. `reading-window-levels.js` temporarily lowers overlapping pinned windows separately from the reader's pin preference.

After the user completes the built-in image-and-text trial and enables professional screenshot reading, `reading-image.js` sends only the selected image to the configured service for transcription. Translation and optional explanations use the same service configuration. The home screen and reading card disclose the destination. On macOS, configurations that retain local OCR use Apple Vision plus bundled formula models before sending recognized text for translation; explicit cloud formula re-recognition separately discloses its image transfer. Windows screenshot reading requires enabled image reading and does not run the macOS OCR helpers. Local endpoint configuration does not establish that the compatible service itself stays offline.

`capture-overlay.js` owns the temporary screen-selection windows. The main home, setup, card-box and reference-management windows have ordinary window levels. Independent reading cards retain their intentional floating behavior. The main window has an opaque, theme-matched background and a distinct draggable header.

`reading-service.js` owns translation and lookup contracts. Model output is untrusted: professional terms must match complete source words, may be empty, and have bounded counts and lengths. Explanations are requested only after a user selects a term or phrase. `reading-document.js` retains segment progress and standalone source equations. There is no action extraction or official lookup in this path.

`reading-pin/` renders translation first, parallel source on demand, and screenshot review when an image exists. Hidden image tabs are excluded from keyboard navigation for pasted text. `reading-math.cjs` and bundled KaTeX assets render math locally. Image transcription and math-preservation checks can identify some failures but do not prove visual or semantic accuracy; the original selection remains available for comparison.

`term-card-store.js` writes explicitly saved explanations and source passages to Markdown under the system Documents folder. It uses revision checks for external edits and stores links as local Markdown links. `term-library.js` provides a separate sandboxed window for search, editing, links and backlinks; the reading home opens this same library.

`reading-reference-store.js` persists explicitly retained definitions and reading associations. On macOS, the foreground document window can supply a hashed source key for a user-selected reading; its title can become the suggested name when the user creates a reading. Raw window titles and PDF paths are not persisted as association fields. Temporary selections and unsaved definitions remain in memory.

The shared provider, credential, IPC, storage recovery, and endpoint checks remain in force. The provider readiness probe and restored historical results still use the compatibility pipeline below.

## Next preview

- The Apple silicon Next build declares one plain-text AppKit service. `scripts/ReadingSelection.m` passes a bounded copy from a service pasteboard to the main process through a nonblocking Node-API queue. `reading-mac-selection.js` checks input and application readiness. `reading-pins.js` starts in temporary reading and rechecks the backend before automatic translation. Only the bundled offline reader can start directly. Other providers require a review and explicit confirmation. A successful service launch skips the initial automatic home reveal. The native fixture compiles its separate test sender into a temporary directory.

- `local-reader/named-display.js` compares a single localized expression against two positioned views. It checks the surrounding prose on each side through `layout-agreement.js`. Indexed case disagreements require a complete matching transcript and remain flagged. Only the positioned source is used for this recovery. For an isolated, undelimited function definition, `formulas.js` can instead add delimiters around the original line after a token match. It retains the uncertainty notice. Comparison strings are never shown or sent.
- `local-reader/equation-excerpt.js` removes redundant layout spaces from an inference-only copy when a direct first question refers to an image segment containing spaced display TeX. All selection, evidence, correction and copy operations use the original. `reading-limits.cjs` supplies optional direction or equality guidance to the local translator. It also compares explicit unique endpoints in a completed translation and its source. Only the source supplies a boundary shown by `reading-pin/limit-view.js`.
- `reading-pin/comparison-view.js` lays out the stored source segment with the answer. It restores the reading position on exit and holds one temporary scroll bookmark while a child question replaces the parent. `math-controls.js` handles wide displayed equations in either view, leaving equation numbers fixed. Position changes do not enter request payloads or persisted card data.
- `reading-limits.cjs` finds a complete scalar comparison at an explicit English range. A translated selection must identify one quantity with a unique source occurrence. The card renders the matched phrase from the segment, never from a provider answer. Matching is local, skips ambiguous expressions, and does not submit a question or change a translation.
- `reading-variables.js` enables a single verbatim excerpt for short on-device translations containing only single-letter inline math, outside reference extraction. It checks case-sensitive multisets per sentence, including on the one masked retry. For Chinese prose missing every delimiter, it can delimit existing isolated letters only when multiple distinct symbols and all sentence inventories match. This cannot verify a symbol’s semantic role. Composite expressions, displays and reference extraction keep their existing protocols.
- `reading-times.js` pairs a small set of explicit source clock expressions with 24-hour readings. The result is an optional display aid on a segment. It never replaces a translation, changes the time zone or starts another request.
- English questions use exact UTF-16 coordinates within the current segment. The on-device reader gets a marked excerpt and the containing sentence on the first question. Other services receive the excerpt with the selected string and its two surroundings. A question from a term card starts from the same public selection as a fresh question. Neither a previous generated definition nor an edited personal card is used as context.
- `reading-clarification.js` resolves questions against one completed card segment. The main process reconstructs the actual source, translation and selected range. The renderer can submit coordinates and a bounded question. It displays the stored source on demand independently of the answer. The card owns cancellation, source revision, configuration generation and a bounded cache. Partial output cannot be saved as a finished explanation.
- `reading-comparison.js` retains at most one prior comparison in the card's main process. A selection in the expanded passage uses the original segment coordinates and lookup sequence. Crossing a source revision, service generation or paper invalidates the return path. Returning cancels the child request and restores the prior completed answer or composer without sending another request. Drafts and scroll positions stay in the renderer. Returning does not authorize attaching the previous answer.
- `reading-turn.js` scopes one completed answer to the card, revision, service generation and exact selection. The renderer sends only the active reply ID when the reader includes that answer. A retry can refer to the same completed exchange. Typed questions bypass the lookup cache. `questions-view.js` keeps draft text and the per-question control in the window. External backends always start unchecked.
- `ReadingImageReview.jsx` works with local pixels until confirmation. The main process validates the current destination, PNG and decoded dimensions in `reading-image-input.js`. Clipboard monitoring is text only. Explicit reads may preview an image when the clipboard has no text and image reading is enabled.
- `local-reader/` owns a separate optional Apple silicon pack. The main process checks a fixed manifest, downloads into a temporary directory and verifies hashes before installation and server launch. The verifier alternates two bounded buffers and rechecks file identity and the runtime directory before launch. It runs one offline inference process with an 8-bit key/value cache on a private Unix socket with a minimal environment. Individual requests own their abort signals. In packaged Next builds the macOS memory pressure monitor sends a boolean to the main process. A warning retires an idle worker. Active requests finish first and retain a brief handoff for the next step. The ordinary 45-second idle timer works independently, and the worker exits when the parent pipe closes. Matching high-confidence native text readings may skip visual inference for plain prose. With a full display equation, position-aware transcription can bypass visual inference when both margins support the surrounding prose in order, all math locations align and layout checks pass. This path always asks readers to check glyphs. Visual fallback shares the same row recognition if substantial omissions call for recovery.
- Mac formula inference runs in a dedicated Electron utility process. The main process owns image geometry, sends numeric buffers and verifies response IDs. The helper checks file digests before loading the detector or decoder. A single queue serializes whole images. Aborting queued work leaves active work alone. Aborting an active job retires the helper before another can start. A crash or timeout fails the current read without replay. The Next build exercises the packaged ASAR, helper, native libraries and models with three authored images.
- The stop-and-reselect command is limited to active local image reads without a rendered draft. The main process checks the card revision and destination, invalidates callbacks before abort, and keeps the original pixels. An explicit retry can reuse a complete transcription. Only a separate confirmation can consume the crop ticket and open a child card.
- Each on-device image request shares its two Vision passes with row reconstruction. Success, failure and cancellation are scoped to that image. Plain words and repeated quantities are checked outside aligned formula slots. An unusable transcript that echoes formula hints can fall back to a complete row layout only after checking the standalone equation and the ordered text around it. No fragments are spliced into the output.
- Number links require matching, spatially overlapping observations in both layouts. The card draws the original formula and printed number from their separate rectangles. A missing number can be displayed for one unambiguous display equation with matching tokens. The annotation is applied to the visible formula and the explicit copy action. Source offsets, questions and answers keep the unmodified excerpt. Manual corrections supersede that annotation.
- The reading card receives bounded formula rectangles from the on-device detector. Translations of local display images without reference extraction can use just the prose and placeholders. Inline tokens can change order inside a sentence. The translator must return the same placeholders without crossing standalone equations. If the first local translation dropped a single inline placeholder and the rest are in order, the one permitted retry can include the inline notation. A successful retry must preserve all placeholders in order. Questions and definitions retain the original excerpt.
- `ReadingDocuments.m` is a lazy Node-API module for the installed Mac preview. The stores supply absolute paths to regular files under the existing activation rules. A worker checks metadata in batches of up to 128 without reading placeholder contents. Only a library or reference window's explicit download command can request materialization. The renderer cannot provide file paths. The window checks availability with backoff, for about four minutes at most. A request is never counted as a successful read.
- The card box compares the original revision, the current draft and a freshly loaded card. Separate fields can be combined while concurrent changes to a single field require a choice. A merge only changes the draft. The next save checks the latest revision again. A reference edit checks its entry revision and the file bytes before replacement. These checks do not coordinate remote sync clients.
- `next-main.js` separates local application settings and session data from the stable Mac app. Documents remain shared. `build:next` creates a local ad hoc bundle. The GitHub source preview can publish a checked Git archive and checksum only. Public Mac installers require the existing Developer ID and notarization checks.

## Compatibility action workspace (frozen)

```text
capture → structured analysis → optional official verification → evidence-first renderer
```

This earlier workspace is frozen: it serves restored results and compatibility checks only. Its main-process code lives in `src/main/legacy/` (analysis, official verification, the action-brief service and the full-analysis compatibility probe) and its schema in `src/shared/legacy/`; the renderer keeps the old term library (and its lazily loaded import validation) in `src/renderer/legacy/`. Only `main.js`, `llm-service.js`, `store.js`, `FloatingPanel.jsx` and `SavedTermsLibrary.jsx` may load it; `test/legacy-boundary.test.mjs` enforces this, and the shared URL-safety checks stay in `src/main/url-safety.js`. Its regression checks run with `npm run test:legacy`, which CI and `check:release` also run. The contract is preserved in [docs/legacy/](legacy/action-workspace-contract.md).

## Capture

In the compatibility action workspace, clipboard text, manual text, and Apple Vision OCR become a `CaptureEnvelope` containing source kind, capture time, SHA-256, exact source text, and optional OCR confidence/blocks. This workspace's OCR runs locally. In the reading flow above, image transfer follows the enabled screenshot mode. Temporary capture files are removed after processing; an open reading card retains its selection in memory for comparison.

## Structured analysis

Cloud or local model output is untrusted. The main process requests a strict JSON candidate and normalizes it into `ActionBriefV1`. Source quotes are resolved to UTF-16 offsets by Slipstream; model-provided offsets are ignored. Unsupported actions, materials, deadlines, terms, and process claims are dropped or marked pending.

Terms distinguish ordinary language from domain terminology. Process context has bounded `whatItIs`, `whyItMatters`, and `whatToDo` fields plus a compatibility summary. A model may reference a verification candidate by array index, but the normalizer converts it to a canonical ID only when the explanation and verification share overlapping source evidence; invalid references are ignored and remain visibly pending.

Legacy prose and the free translation backend fail closed to a translation-only brief. Renderer code never interprets arbitrary Markdown as trusted actions.

## Official verification

Verification accepts only a minimal single-line query and up to three candidate HTTPS URLs. It rejects raw message fields, credentials in URLs, private/loopback destinations, unsafe redirects, oversized responses, unexpected MIME types, and timeouts. GOV.UK lookups may use its public Search API to discover up to three exact `gov.uk` pages from a minimized query; search snippets are untrusted navigation hints and never evidence.

Successful retrieval creates a bounded `retrievals` receipt and leaves the claim `pending`. Keyword overlap is not semantic proof. Only an explicitly supplied claim-support assessor may promote a claim to `verified`; the supported V1 runtime therefore presents retrieved pages neutrally for the user to inspect.

## Renderer

The sandboxed renderer receives redacted settings and JSON-safe briefs through allowlisted IPC. It displays original evidence, model explanation, pending context, retrieval receipts, and verified claims as distinct states. External links pass through main-process HTTPS, public-host, and DNS checks before opening in the system browser.

## Storage

Secrets use Electron `safeStorage` backed by the operating system. Legacy plaintext secrets are migrated when encryption is available and cleared otherwise. Compatibility saved terms retain only a bounded definition and the shortest necessary evidence excerpt. Explicitly saved reading cards also retain their source passage as described above; temporary reading sessions are not automatically written to history.
