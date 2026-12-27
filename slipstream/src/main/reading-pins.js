'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { assessOcrReview } = require('./ocr-review');
const { updateReferenceEdit } = require('./reference-edit');
const { mathAssetUrls } = require('./reading-math-assets');
const { mathRanges, firstInvalidMathDelimiter, needsMathReview, isMathOnly, firstBareFontCommand,
  withEquationNumber } = require('../shared/reading-math.cjs');
const { formulaRecognitionAvailable } = require('./formula-recognition');
const { imageReadingAvailable } = require('./reading-image');
const ink = require('./handwriting-card');
const { imageDestination, imageForReading, cropForReading } = require('./reading-image-input');
const { canRenderMath } = require('./formula-document');
const { formulaMessage } = require('./formula-errors');
const { DEFAULTS } = require('../shared/constants.cjs');
const { processingLocationForSettings } = require('../shared/endpoint-location.cjs');
const { validateEndpointUrl, validateOllamaEndpointUrl } = require('./validation');
const { readingTextFromOcr, readingSegments, isIsolatedNumericRow, isCodeOnly, deduplicateReadingTerms } = require('./reading-document');
const { referenceKey, referenceCandidateKey, referenceCandidateCovered, preferExplicitReferenceCandidates, referenceOccurrences, isNotation } = require('./reading-references');
const { captureSource, paperForCapture, titleForCapture } = require('./reading-capture-source');
const { createTaskSettlement } = require('./task-cancellation');
const { selectionRangeForSegments } = require('./reading-selection');
const { clockReadings } = require('./reading-times');
const { lookupStage, sizeLookup, fitEntry } = require('./reading-window-size');
const { resolveCardQuestion } = require('./reading-clarification');
const { formulaFact } = require('./reading-formula-question');
const { resolveTurn, withReplyOption } = require('./reading-turn');
const comparison = require('./reading-comparison');
const { createReferenceReader } = require('./reference-reader');
const { createReadingLevels, followReadingWindow } = require('./reading-window-levels');

const ENTRY = path.join(__dirname, 'reading-pin', 'index.html');
const ENTRY_URL = pathToFileURL(ENTRY).href;
// The entire session is local. Resolve the exact resource URLs once, including
// the shared math renderer, instead of rebuilding this list on every request.
const CARD_FILES = ['index.html', '../../shared/reader-theme.css', '../../shared/folder-state.js', '../../shared/reading-notation.cjs',
  'style.css', 'view.js', 'question.svg', 'questions-view.js', 'window-controls.js', 'window-controls.css',
  'point-word.js', 'lookup-marker.js', 'references-view.js', 'references.css',
  'math-controls.js', 'comparison-view.js', 'limit-view.js', '../../shared/reading-limits.cjs',
  'entry.css', '../../shared/reading-entry.cjs',
  'piecewise-view.js', 'piecewise.css', '../../shared/piecewise.cjs',
  'sentence-cues.js', 'sentence-view.js', 'progress.js', 'progress.css', 'expression-check.js', 'expression-check.css', 'handwriting.css',
  'ink-editor.js', 'ink-lens.js', 'ink-note-preview.js', 'ink-editor.css', 'ink-palette.js', 'ink-palette.css', '../../shared/ink-symbols.cjs', '../../shared/ink-note.cjs',
  'formula-glyphs.js', 'matrix-position.js', 'formula-parts.js', 'formula-parts.css',
  'formula-viewer.js', 'formula-viewer.css', 'recrop.css', 'recrop.mjs', 'ink-region.mjs', '../../shared/image-preview.css', '../../shared/image-selection.mjs',
  ...['PushPin', 'Minus', 'X', 'Copy', 'MagnifyingGlass', 'ArrowClockwise', 'GearSix', 'ArrowsOutSimple'].map((name) => `icons/${name}.svg`)]
  .map(file => pathToFileURL(path.join(__dirname, 'reading-pin', file)).href);
const CARD_URLS = new Set([...CARD_FILES, ...mathAssetUrls]);
const MAX_PINS = 12;
const MIN_READING_HEIGHT = 184;
const FIRST_CAPTURE = '检测到新文档。这张截图先作为临时阅读。选择或新建阅读后，下次截图会自动找回。';
const UNKNOWN_CAPTURE = '未识别当前文档来源。这张截图先作为临时阅读，避免混入上一篇的局部定义。';

function looksLikeOwnReadingUi(text) {
  return /\b(?:Option|Alt)\s*\+\s*Shift\s*\+\s*S\b/iu.test(text)
    || (/(?:截图阅读|读懂原文[，,]?留下概念)/u.test(text)
      && /(?:卡片盒|本文速查|屏幕旁|术语卡片)/u.test(text));
}

function looksLikeCodeCapture(ocr) {
  // Pseudocode often has comments and assignments but no conventional
  // for/def anchor. Keep it in review: OCR can turn l2 into 12 while still
  // reporting high confidence, and a wider crop cannot repair that glyph.
  const lines = (ocr?.blocks || []).flatMap((block) =>
    typeof block?.text === 'string' ? block.text.split(/\n/u) : []);
  const assignments = lines.filter((line) => /^\s*[A-Za-z_]\w*\s*=\s*\S/u.test(line));
  const calls = assignments.filter((line) => /\b[A-Za-z_]\w*\s*\(/u.test(line));
  const comments = lines.filter((line) => /^\s*#\s*[A-Za-z_]/u.test(line));
  return assignments.length >= 3 && calls.length >= 2
    && (comments.length >= 1 || assignments.length >= 5);
}

function suspiciousCodeIdentifier(text) {
  // A digit cannot begin a Python-like function name. Show the exact OCR
  // token for inspection rather than guessing whether the glyph is l or I.
  return /\b\d+[A-Za-z_]\w*(?=\s*\()/u.exec(text)?.[0] || null;
}

function looksLikeClippedProse(ocr, text = ocr?.text || '') {
  // Text touching a selection edge can be read as a plausible fragment.
  // The reader should inspect the screenshot before sending that text.
  const blocks = ocr?.blocks || [];
  if (blocks.filter((block) => block?.text?.trim().length >= 25
    && Number.isFinite(block.boundingBox?.x) && Number.isFinite(block.boundingBox?.w)
    && block.boundingBox.x + block.boundingBox.w >= 0.985).length >= 2) return 'right';
  if (blocks.filter((block) => block?.text?.trim().length >= 25
    && Number.isFinite(block.boundingBox?.x) && block.boundingBox.x <= 0.015).length >= 2) return 'left';
  // A complete first line can sit a few pixels from the selection edge.
  // Only a line actually touching the top is strong enough to block reading.
  if (blocks.some((block) => block?.text?.trim().length >= 20
    && Number.isFinite(block.boundingBox?.y) && Number.isFinite(block.boundingBox?.h)
    && block.boundingBox.y + block.boundingBox.h >= 0.985)) return 'top';
  // Vision coordinates start at the bottom. A final, unfinished line pressed
  // against the lower edge means the reader may miss the rest of that sentence.
  // A colon can deliberately end the selected lead-in to the next equation or
  // claim; source pixels still catch an actual line cut through the bottom.
  if (blocks.some((block) => block?.text?.trim().length > 0
    && !/^\([A-Za-z]?\d+(?:[.-]\d+)*[a-z]?\)$/u.test(block.text.trim())
    && !/^\d{1,3}$/u.test(block.text.trim())
    && Number.isFinite(block.boundingBox?.y) && block.boundingBox.y <= 0.08)
    && !/[.!?。！？:：]$/u.test(text.trim())) return 'bottom';
  return null;
}

function looksLikeLeadingSentenceTail(text) {
  // A selection can begin with the intact tail of an earlier sentence even
  // when no ink touches the image edge. Do not silently translate that tail
  // as the start of a new paragraph; keep this cue narrow to prose followed
  // by a distinct sentence, not formulas or lower-case abbreviations.
  return /^[a-z]{2,}\b[^.!?\n]{0,150}[.!?]\s+[A-Z]/u.test(text.trimStart());
}

function looksLikeUnfinishedTail(text) {
  const value = text.trim();
  return value.length > 80 && !/[.!?。！？]$/u.test(value)
    && (/\b(?:[A-Za-z]|and|or|of|to|for|with|from|the|an|a)$/iu.test(value)
      || /[,;，；-]$/u.test(value));
}

function suspiciousTimesGlyph(text) {
  let prose = text;
  for (const range of mathRanges(text).reverse()) {
    prose = prose.slice(0, range.start) + ' '.repeat(range.end - range.start) + prose.slice(range.end);
  }
  return /\b[A-Za-z]{3,}\s+×\s+(?=(?:are|is|was|were|be|has|have|can|will|should|would|denotes?|represents?|refers?|means?)\b)/iu.test(prose);
}

function suspiciousCyrillicGlyph(text) {
  const latinLookalikes = new Map([['а', 'a'], ['е', 'e'], ['о', 'o'], ['р', 'p'],
    ['с', 'c'], ['у', 'y'], ['х', 'x'], ['і', 'i'], ['ј', 'j'],
    ['А', 'A'], ['В', 'B'], ['Е', 'E'], ['К', 'K'], ['М', 'M'], ['Н', 'H'],
    ['О', 'O'], ['Р', 'P'], ['С', 'C'], ['Т', 'T'], ['Х', 'X']]);
  let prose = text;
  for (const range of mathRanges(text).reverse()) {
    prose = prose.slice(0, range.start) + ' '.repeat(range.end - range.start) + prose.slice(range.end);
  }
  const match = /(?:^|[\s([{])([аеорсухіјАВЕКМНОРСТХ])(?=$|[\s.,;:!?)}\]])/u.exec(prose);
  return match ? { glyph: match[1], latin: latinLookalikes.get(match[1]) } : null;
}

function captureEdgeInk(imagePath) {
  // OCR can omit glyphs cut by any selection edge. On a light page, the
  // original pixels distinguish a genuinely cut line from an OCR box that
  // merely sits close to a complete line. Keep OCR geometry as the fallback
  // when the background is not light enough to make this check meaningful.
  const edges = { top: null, right: null, bottom: null, left: null };
  try {
    const image = typeof imagePath === 'string' ? require('electron').nativeImage.createFromPath(imagePath) : imagePath;
    if (image.isEmpty()) return edges;
    const { width, height } = image.getSize();
    if (width < 100 || height < 40 || width * height > 12_000_000) return edges;
    const pixels = image.toBitmap();
    if (pixels.length !== width * height * 4) return edges;
    for (const edge of Object.keys(edges)) {
      const horizontal = edge === 'top' || edge === 'bottom';
      const length = horizontal ? width : height;
      // PDF page frames can run down the selection edge. Skip their corner
      // intersections when looking for a line cut along another edge.
      const corner = Math.max(6, Math.min(24, Math.floor(length * .02)));
      const sampledLength = length - corner * 2;
      if (sampledLength < 40) continue;
      // A clipped formula subscript can occupy only four dark pixels per
      // bottom row. Require agreement across two rows below, so a lone pixel
      // artifact is not enough to pause the reader.
      const minInk = Math.max(edge === 'bottom' ? 4 : 6, Math.ceil(sampledLength * .004));
      let lightStrips = 0, touchingStrips = 0, frameStrips = 0;
      for (let strip = 0; strip < 3; strip++) {
        let light = 0, ink = 0;
        for (let position = corner; position < length - corner; position++) {
          const x = horizontal ? position : edge === 'left' ? strip : width - strip - 1;
          const y = horizontal ? edge === 'top' ? strip : height - strip - 1 : position;
          const offset = (y * width + x) * 4;
          const a = pixels[offset], b = pixels[offset + 1], c = pixels[offset + 2];
          if (Math.min(a, b, c) > 220) light += 1;
          if (Math.max(a, b, c) < 160) ink += 1;
        }
        // A cut printed line can cover more than 20% of a narrow PDF crop's
        // edge. It is still a light page, and its dark strokes are exactly
        // the evidence this check must retain.
        if (light >= sampledLength * .6) {
          lightStrips += 1;
          if (ink >= minInk) touchingStrips += 1;
          if (ink >= sampledLength * .75) frameStrips += 1;
        }
      }
      // A continuous dark rule is framing, not evidence of clipped glyphs.
      // Leave OCR geometry available as fallback if the frame hides a cut.
      if (lightStrips >= 2 && frameStrips < 2) edges[edge] = touchingStrips >= 2;
    }
  } catch { /* OCR geometry remains the fallback */ }
  return edges;
}

function looksLikeBrokenBrackets(text) {
  let open = 0;
  for (const char of text) {
    if (char === '[') open += 1;
    else if (char === ']') {
      if (open === 0) return true;
      open -= 1;
    }
  }
  return open !== 0;
}

function looksLikeBrokenMathBraces(text) {
  let open = 0, backslashes = 0;
  for (const char of text) {
    if (char === '\\') { backslashes += 1; continue; }
    if (backslashes % 2 === 1) { backslashes = 0; continue; }
    backslashes = 0;
    if (char === '{') open += 1;
    else if (char === '}') {
      if (open === 0) return true;
      open -= 1;
    }
  }
  return open !== 0;
}

function looksLikeMissingQuotedCharacter(text) {
  return /(?:^|[^\p{L}\p{N}])(?:""|“”|‘’)(?=\s|$)/u.test(text);
}

function looksLikeAiAlConfusion(text) {
  // Vision can report full confidence for both readings of this glyph pair.
  // A mixed capture is worth checking, but neither reading proves the other.
  return /\bAI\b/u.test(text) && /\bAl\b/u.test(text);
}

function suspiciousDimensionToken(text) {
  // A pointer or small glyph can turn the numeral in 1D into a letter while
  // Vision still reports full confidence. Keep the printed token for review.
  return /\b([IY]D)\b(?=\s+(?:sequence|images?|position|embeddings?)\b)/u.exec(text)?.[1] || null;
}

function ambiguousMultiplierToken(text) {
  // Vision reads the printed multiplication glyph as X even when enlarged.
  // A comparison word makes the use worth checking, but does not prove which
  // character was printed. Keep the OCR spelling until the reader verifies it.
  return /\b\d+(?:\.\d+)?[Xx]\b(?=\s+(?:faster|slower|larger|smaller|higher|lower|speedup|improvement)\b)/iu.exec(text)?.[0] || null;
}

function suspiciousRegularizerSubscript(text) {
  // A formula decoder can confidently substitute the coefficient subscript
  // of one quadratic penalty with the previous term's subscript. This is a
  // cue to inspect the printed formula, not a license to rewrite its maths.
  for (const range of mathRanges(text)) {
    const compact = range.tex.replace(/\s+/gu, '');
    for (const match of compact.matchAll(/\\frac\{\\lambda_\{([A-Za-z])\}\}\{2\}\\sum[^+]{0,100}?\\parallel([A-Za-z])_/gu)) {
      if (match[1] !== match[2]) return { coefficient: match[1], variable: match[2] };
    }
  }
  return null;
}

function conflictingProperNames(text) {
  // A repeated long name with one different initial is more likely to be an
  // OCR glyph swap than two unrelated concepts. Ask the reader; do not choose
  // a spelling from frequency or an English word list.
  const bySuffix = new Map();
  for (const match of text.matchAll(/\b[A-Z][a-z]{7,}\b/gu)) {
    const name = match[0], suffix = name.slice(1);
    const earlier = bySuffix.get(suffix);
    if (earlier && earlier !== name) return [earlier, name];
    bySuffix.set(suffix, name);
  }
  return null;
}

function cardBounds(point, workArea) {
  const width = Math.min(460, workArea.width);
  const height = Math.min(540, workArea.height);
  const proposedX = point.x + width + 18 <= workArea.x + workArea.width
    ? point.x + 18 : point.x - width - 18;
  return {
    width, height,
    x: Math.max(workArea.x, Math.min(proposedX, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(point.y - 80, workArea.y + workArea.height - height)),
  };
}

function readingDestination(settings) {
  if (settings.activeBackend === 'custom') validateEndpointUrl(settings.customEndpointUrl);
  if (settings.activeBackend === 'ollama') validateOllamaEndpointUrl(settings.ollamaBaseUrl);
  const location = processingLocationForSettings(settings);
  if (location === 'unknown') throw new Error('reading-unknown-destination');
  const image = settings.screenshotReadingMode === 'image' && imageReadingAvailable(settings);
  if (settings.activeBackend === 'free_translate') {
    return '文字发送至 Google Translate；必要时使用 MyMemory。截图留在本机。';
  }
  if (settings.activeBackend === 'on_device') return '仅在这台 Mac 上处理图片、原文与提问。';
  if (settings.activeBackend === 'ollama') return image ? '选区图片与文字由本机 Ollama 处理。' : '文字由本机 Ollama 处理。截图留在本机。';
  if (location === 'local-loopback') return image ? '选区图片与文字交给本机兼容服务；该服务可能继续联网。' : '文字交给本机兼容服务；该服务可能继续联网。截图留在本机。';
  const provider = { anthropic: 'Anthropic', openai: 'OpenAI', deepseek: 'DeepSeek', custom: '已配置的在线服务' }[settings.activeBackend];
  if (!provider) throw new Error('reading-unknown-destination');
  return image ? `选区图片与文字发送至 ${provider}，共用当前配置。` : `文字发送至 ${provider}。截图留在本机。`;
}

// A delayed system dialog has no cancellation API. Stop waiting immediately
// on cancellation and never allow a late answer to start the selector.
async function captureStep(operation, signal, timeoutMs, fallback) {
  signal.throwIfAborted();
  let timer, cancel;
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const result = await Promise.race([operation(), limit]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

function createReadingPins({ BrowserWindow, ipcMain, screen, getSettings, getMainWindow, readerTheme,
  confirmReferenceDiscard = () => false,
  captureRegion, getCaptureWindow = async () => null, performOCR, processReadingText, readScreenshot,
  readHandwriting, handwritingAvailable, formulaInkAvailable, nativeImage, recognizeReadingFormulas, requestCapturePermission, canCapture = () => true,
  captureAppName = 'Slipstream', onCaptureBlocked, captureSupported = true, localOcrSupported = true,
  onOpenHome, onReadingCount = () => {}, copyText = () => {}, saveTermCard, findTermCard, referenceStore, onOpenLibrary = () => {}, onOpenSettings = () => {}, onError = () => {}, classifyError = () => '处理没有完成，请重试或检查设置。' }) {
  const pins = new Map();
  const handwritingCards = ink.createHandwritingCards({ readHandwriting, handwritingAvailable, nativeImage });
  const levels = createReadingLevels({ pins, getFocusedWindow: () => BrowserWindow.getFocusedWindow?.() });
  const recent = new Set();
  function remember(pin) {
    recent.delete(pin);
    recent.add(pin);
  }
  let selecting = null;
  const captureTasks = new Map();
  let generation = 0;
  let disposed = false;
  let referenceData = { papers: [], activePaperId: null };
  let referenceError = '';
  let referenceSequence = 0;
  let referencesLoaded = !referenceStore;
  const referenceReader = createReferenceReader(referenceStore, syncReferences,
    () => [...pins.values()].some(pin => pin.view.referenceOnly));

  const paperFor = (pin) => referenceData.papers.find((paper) => paper.id === pin.view.paperId);
  function candidatesFor(pin) {
    if (!pin.view.paperId) return [];
    const saved = paperFor(pin)?.entries || [];
    const candidates = new Map();
    for (const other of pins.values()) {
      if (other.view.paperId !== pin.view.paperId) continue;
      for (const entry of [...(other.referenceCandidates || []), ...other.view.segments.flatMap((segment) => segment.referenceCandidates || [])]) {
        const key = referenceCandidateKey(entry);
        if (!saved.some((item) => referenceCandidateCovered(entry, item))) candidates.set(key, { ...entry, key });
      }
    }
    return preferExplicitReferenceCandidates([...candidates.values()]);
  }

  function syncReferences(data) {
    if (disposed) return;
    if (data) referenceData = data;
    referenceError = referenceReader.status === 'error' ? '本文速查未能读取。请检查本地文件后重试，已有文件会保留。' : '';
    for (const pin of pins.values()) {
      const previousPaperId = pin.view.paperId;
      if (data && !referencesLoaded && !pin.paperChosen) {
        pin.view.paperId = pin.fromScreen ? paperForCapture(referenceData, pin.captureSource) : referenceData.activePaperId;
        // The originating card and its viewer can both start before the file
        // arrives. Keep their binding when they acquire their first paper.
        if (pin.referenceOrigin && pin.referenceOrigin.paperId === previousPaperId) {
          pin.referenceOrigin.paperId = pin.view.paperId;
        }
        if (pin.fromScreen && pin.view.paperId) pin.referenceNotice = '';
      }
      if (pin.view.paperId && !paperFor(pin)) pin.view.paperId = null;
      if (pin.view.paperId !== previousPaperId) pin.comparison = null;
      if (pin.view.lookup?.reference) pin.view.lookup = referenceLookup(pin, pin.view.lookup.quote);
      publish(pin);
    }
    if (data) referencesLoaded = true;
  }
  const { load: loadReferences, refresh: refreshReferences } = referenceReader;
  function preloadReferences() {
    if (referenceStore?.allowAutomaticRead?.() === false) return;
    void loadReferences();
  }

  const alive = (pin) => pins.get(pin.id) === pin && !pin.window.isDestroyed();
  function editableSource(pin) {
    const retained = pin.imageTranscription;
    return pin.view.sourceText || (retained && retained.generation === generation
      && retained.image === pin.view.image ? retained.text : '');
  }
  function canStopForCrop(pin) {
    return Boolean(pin.localImageRevision === pin.revision && pin.generation === generation
      && pin.controller && !pin.controller.signal.aborted && pin.view.imageReading && pin.view.image
      && ['recognizing', 'translating'].includes(pin.view.phase) && !pin.view.segments.length && !pin.view.sourceText);
  }
  // Progress is independent for text and a simultaneous lookup. Keep the
  // current stage for late windows without resending the screenshot on every
  // transition. Only the fixed stage name and request identity cross IPC.
  function localStage(pin, lookup = false) {
    const status = lookup ? pin.lookupProgress : pin.readingProgress;
    if (status?.revision !== pin.revision) return '';
    if (lookup ? status.sequence !== pin.lookupSequence || pin.view.lookupStatus !== 'loading'
      : !['recognizing', 'translating', 'explaining'].includes(pin.view.phase)) return '';
    return status.stage === 'ready' ? '' : status.stage;
  }
  function trackLocal(pin, active, lookup = false) {
    const revision = pin.revision;
    const identity = lookup ? { revision, sequence: pin.lookupSequence } : { revision };
    return stage => {
      if (!active() || !['queued', 'verifying', 'starting', 'ready'].includes(stage)) return;
      const key = lookup ? 'lookupProgress' : 'readingProgress';
      const previous = pin[key];
      if (previous?.revision === revision && previous.sequence === identity.sequence && previous.stage === stage) return;
      pin[key] = { ...identity, stage };
      if (pin.ready) pin.window.webContents.send('reading-pin:stage', pin[key]);
    };
  }
  const state = (pin) => {
    const paper = paperFor(pin);
    const entries = paper?.entries || [];
    return { ...pin.view, viewSequence: pin.viewSequence,
      revision: pin.revision, canEditSource: Boolean(editableSource(pin)), canStopForCrop: canStopForCrop(pin),
      localStage: localStage(pin), localLookupStage: localStage(pin, true),
      homeShortcut: onOpenHome && !pin.view.referenceOnly ? (process.platform === 'darwin' ? '⌘1' : 'Ctrl+1') : '',
      lookupSequence: pin.lookupSequence, canReturnToComparison: Boolean(comparison.current(pin, generation)),
      segments: deduplicateReadingTerms(pin.view.segments).map((segment) => {
        const seen = new Set();
        const referenceHits = entries.flatMap((entry) => {
          const key = referenceKey(entry.symbol);
          if (seen.has(key)) return [];
          const hit = referenceOccurrences(segment.source, entry.symbol)[0];
          if (!hit) return [];
          seen.add(key);
          return [{ ...hit, symbol: entry.symbol }];
        });
        return { ...segment, referenceHits };
      }),
      references: { enabled: Boolean(referenceStore), paper: paper ? { ...paper, entries: entries.map((entry) => ({ ...entry,
        sameSymbolCount: entries.filter((other) => referenceKey(other.symbol) === referenceKey(entry.symbol)).length })) } : null,
        papers: referenceData.papers.map(({ id, title, entries: saved }) => ({ id, title, count: saved.length })),
        activePaperId: referenceData.activePaperId, candidates: candidatesFor(pin),
        firstCapture: !referenceError && [FIRST_CAPTURE, UNKNOWN_CAPTURE].includes(pin.referenceNotice),
        notice: referenceError || pin.referenceNotice, editNotice: pin.referenceEditNotice, status: pin.referenceStatus || '',
        availability: referenceReader.status,
        undoAvailable: Boolean(pin.referenceUndo), draft: pin.referenceDraft || null } };
  };
  function showPendingCards() {
    if (selecting || disposed) return;
    for (const pin of pins.values()) {
      // Native first paint can precede the renderer's IPC listeners.
      // Deliver its position before exposing the navigation controls.
      if (pin.pendingShow && pin.ready && pin.windowReady && alive(pin)) {
        pin.pendingShow = false;
        if (pin.view.referenceOnly || pin.focusOnOpen) {
          pin.window.show();
          pin.window.focus();
        } else pin.window.showInactive();
      }
    }
  }
  function publish(pin) {
    // Action replies and pushes can cross within one request. Reading a
    // snapshot, even after a dismissal, must not create a new version.
    pin.viewSequence += 1;
    if (alive(pin) && pin.ready) pin.window.webContents.send('reading-pin:state', state(pin));
  }
  function update(pin, patch) {
    if (!alive(pin)) return;
    const previousStage = lookupStage(pin.view);
    if (Object.hasOwn(patch, 'sourceText') && patch.sourceText !== pin.view.sourceText) {
      if (!Object.hasOwn(patch, 'formulaUncertainStarts')) pin.view.formulaUncertainStarts = [];
      if (!Object.hasOwn(patch, 'formulaRegions')) pin.view.formulaRegions = [];
    }
    Object.assign(pin.view, patch);
    if (pin.comparison && (!pin.view.lookup || !comparison.current(pin, generation))) pin.comparison = null;
    sizeLookup(pin, previousStage, screen);
    if (patch.phase === 'review' && patch.formulaStatus === 'local'
      && !pin.manuallyResized && !pin.reviewFitted) {
      pin.reviewFitted = true;
      const bounds = pin.window.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
      const height = Math.min(720, area.height);
      pin.window.setBounds({ ...bounds, height, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)) });
    }
    publish(pin);
    if (patch.segments || patch.phase) {
      for (const other of pins.values()) if (other !== pin && other.view.referenceOnly) publish(other);
    }
  }
  function setCollapsed(pin, collapsed) {
    if (collapsed) {
      pin.expandedBounds = pin.window.getBounds();
      pin.window.setMinimumSize(Math.min(280, pin.expandedBounds.width), 46);
      pin.window.setSize(pin.expandedBounds.width, 46);
      pin.window.setResizable(false);
    } else {
      const bounds = pin.window.getBounds();
      const area = screen.getDisplayMatching(bounds).workArea;
      const height = Math.min(pin.expandedBounds.height, area.height);
      pin.window.setResizable(true);
      pin.window.setMinimumSize(Math.min(280, area.width), Math.min(pin.view.referenceOnly ? 220 : MIN_READING_HEIGHT, area.height));
      pin.window.setBounds({ ...bounds, height, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)) });
    }
    update(pin, { collapsed });
  }

  // Switching follows opening order. Returning from home follows focus order.
  // Neither sends a source preview or forces a re-render of the reading text.
  const readers = () => [...pins.values()].filter(pin => !pin.view.referenceOnly && alive(pin));
  function publishPositions() {
    const open = readers();
    open.forEach(({ window, ready }, index) => {
      if (ready && !window.webContents.isDestroyed()) {
        window.webContents.send('reading-pin:position', { index: index + 1, total: open.length });
      }
    });
  }

  function switchReader(pin, step) {
    const open = readers();
    const current = open.indexOf(pin);
    if (current < 0 || open.length < 2) return false;
    return showReader(open[(current + step + open.length) % open.length]);
  }

  function showReader(pin) {
    if (disposed || selecting || !pin || !alive(pin)) return false;
    remember(pin);
    pin.focusOnOpen = true;
    if (pin.pendingShow) return true;
    if (pin.window.isMinimized()) pin.window.restore();
    if (pin.view.collapsed) setCollapsed(pin, false);
    pin.window.show();
    pin.window.focus();
    levels.arrange(pin.window, { gainedFocus: true });
    return true;
  }

  function canDiscard(pin, reason) {
    if (!pin.referenceEdit?.dirty && !pin.referenceSaving) return true;
    if (pin.window.isMinimized()) pin.window.restore();
    pin.window.show();
    pin.window.focus();
    if (pin.referenceSaving) return false;
    return confirmReferenceDiscard(pin.window, reason);
  }

  function close(pin) {
    if (!pins.delete(pin.id)) return;
    if (pin.view.referenceOnly) referenceReader.closeViewer();
    recent.delete(pin);
    if (!pin.view.referenceOnly) {
      onReadingCount(recent.size);
      publishPositions();
    }
    pin.imageTranscription = null;
    pin.imageCorrection = null; pin.reviewReturn = null;
    pin.controller?.abort();
    pin.lookupController?.abort();
    pin.referenceController?.abort();
    pin.lookupCache?.clear();
    pin.revision += 1;
    pin.view = {};
    if (!pin.window.isDestroyed()) pin.window.destroy();
    for (const other of pins.values()) if (other.view.referenceOnly) publish(other);
  }

  function yieldToUtility(pin) {
    // Opening settings, the library or references is an explicit handoff.
    // Let that ordinary window cover this card, retaining the reader's pin
    // choice so it takes effect again as soon as they return to the card.
    if (pin && alive(pin) && pin.view.topmost) pin.window.setAlwaysOnTop(false);
  }

  function createPin(image, referenceOnly = false, paperId = referenceData.activePaperId, source = null) {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const window = new BrowserWindow({
      ...cardBounds(point, display.workArea),
      minWidth: Math.min(280, display.workArea.width),
      minHeight: Math.min(referenceOnly ? 220 : MIN_READING_HEIGHT, display.workArea.height),
      title: referenceOnly ? 'Slipstream · 本文速查' : 'Slipstream · 阅读卡片',
      frame: false, resizable: true, show: false, alwaysOnTop: !referenceOnly,
      skipTaskbar: true, backgroundColor: readerTheme?.background || '#f7f9fc',
      webPreferences: {
        preload: path.join(__dirname, 'reading-pin', 'preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        partition: 'reading-pins', spellcheck: false,
      },
    });
    readerTheme?.watch(window);
    const pin = { id: window.webContents.id, window, ready: false, windowReady: false, pendingShow: true,
      revision: 0, viewSequence: 0, generation, controller: null,
      captureSource: source, referenceNotice: source && !paperId ? FIRST_CAPTURE : '',
      lookupController: null, lookupCache: new Map(), lookupSequence: 0, manuallyResized: false, readingFit: null,
      imageTranscription: null, imageCorrection: null, imageUncertain: [], imageEdgeNotice: '', reviewReturn: null,
      view: { phase: referenceOnly ? 'references' : 'ocr', referenceOnly, paperId, image, sourceText: '', translation: '', explanations: null,
        segments: [], lookup: null, lookupStatus: '', lookupNotice: '', saveStatus: '', savedCardId: null, collapsed: false,
        notice: '', destination: '', correctionText: null, topmost: !referenceOnly, explainSupported: false,
        formulaSupported: Boolean(recognizeReadingFormulas && formulaRecognitionAvailable(getSettings())),
        formulaStatus: '', formulaNotice: '', formulaUncertainStarts: [], formulaRegions: [], imageSent: false, imageReading: false, imageTextReady: false } };
    pins.set(pin.id, pin);
    if (!referenceOnly) {
      remember(pin);
      onReadingCount(recent.size);
      publishPositions();
    }
    window.setAlwaysOnTop(pin.view.topmost, 'floating');
    window.setVisibleOnAllWorkspaces(pin.view.topmost, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !CARD_URLS.has(details.url)
        && !details.url.startsWith('data:image/png;base64,') });
    });
    if (referenceOnly) window.on('close', event => {
      if (alive(pin) && !canDiscard(pin, 'close')) event.preventDefault();
    });
    window.on('closed', () => close(pin));
    followReadingWindow(window, levels.arrange);
    window.on('focus', () => {
      if (alive(pin) && !pin.view.referenceOnly) remember(pin);
    });
    window.on('page-title-updated', (event) => event.preventDefault());
    window.on('will-resize', () => { pin.manuallyResized = true; });
    window.webContents.on('render-process-gone', (_event, details) => {
      if (disposed || !alive(pin) || window.webContents.isDestroyed()) return;
      if (details?.reason === 'clean-exit' && window.webContents.isLoadingMainFrame()) return;
      const now = Date.now();
      if (!pin.ready || now - (pin.recoveredAt || 0) < 30_000) {
        close(pin);
        onError(pin.recoveredAt ? '阅读窗口多次中断，已停止自动恢复。请重新打开这一小段。' : '阅读窗口加载中断，请重新打开这一小段。');
        return;
      }
      // Only the view was lost. Translation, lookup, source and cancellation
      // belong to this pin in the main process. Never replay a provider call.
      pin.ready = false;
      pin.crop = null;
      pin.recoveredAt = now;
      setImmediate(() => {
        if (disposed || !alive(pin) || window.webContents.isDestroyed()) return;
        window.loadFile(ENTRY).catch(() => {
          if (!disposed && alive(pin)) {
            close(pin);
            onError('未能恢复阅读窗口。请重新打开这一小段。');
          }
        });
      });
    });
    window.once('ready-to-show', () => {
      pin.windowReady = true;
      showPendingCards();
    });
    window.loadFile(ENTRY).catch(() => {
      // A renderer can request work before the page finishes loading. Its
      // abandoned navigation must not close a newer recovery navigation.
      if (alive(pin) && !pin.recoveredAt) {
        const message = pin.view.serviceText ? '阅读卡片加载失败，请重新选中文字。' : '阅读卡片加载失败，请重新截图。';
        close(pin);
        onError(message);
      }
    });
    return pin;
  }

  function referenceLookup(pin, quote) {
    const saved = (paperFor(pin)?.entries || []).filter((entry) => referenceKey(entry.symbol) === referenceKey(quote));
    const pending = candidatesFor(pin).filter((entry) => referenceKey(entry.symbol) === referenceKey(quote)
      && pin.view.sourceText.includes(entry.evidence)).map((entry) => ({ ...entry, pending: true }));
    const definitions = [...saved, ...pending];
    const only = definitions.length === 1 && !definitions[0].pending ? definitions[0] : null;
    return { quote, kind: 'concept', contextual: true, reference: true, definitions,
      meaning: only?.meaning || '', note: only?.scope || '', referenceSource: only?.source || '' };
  }

  async function openReferences(paperId, draft, source = null, origin = null) {
    if (!referenceStore || disposed || !canCapture()) return false;
    await referenceReader.open();
    if (disposed || (origin && !alive(origin))) return false;
    const selectedPaper = origin && alive(origin) ? origin.view.paperId
      : paperId === undefined ? referenceData.activePaperId : paperId;
    let pin = [...pins.values()].find((item) => item.view.referenceOnly && item.view.paperId === selectedPaper);
    if (!pin) {
      if (pins.size >= MAX_PINS) { onError('请先关闭一张不用的卡片，再打开本文速查。'); return false; }
      pin = createPin(null, true, selectedPaper, source);
      pin.paperChosen = referencesLoaded || Boolean(origin?.paperChosen || selectedPaper);
      pin.fromScreen = Boolean(origin?.fromScreen);
    }
    if (pin.referenceEdit || pin.referenceDraft) {
      // A second card must not steal the first one's draft or attribution.
      if (draft) pin.referenceEditNotice = '正在编辑一条定义。请先留下或取消，再从阅读卡片记入。';
    } else {
      pin.referenceOrigin = origin && alive(origin)
        ? { id: origin.id, paperId: origin.view.paperId, sourceKey: origin.captureSource?.key || null } : null;
      pin.captureSource = source;
      if (draft) pin.referenceDraft = { ...draft, token: ++referenceSequence };
    }
    publish(pin);
    if (origin !== pin) yieldToUtility(origin);
    if (pin.ready) {
      if (pin.window.isMinimized()) pin.window.restore();
      pin.window.show();
      pin.window.focus();
    }
    return true;
  }

  async function referenceAction(pin, action, payload = {}) {
    if (!referenceStore || disposed) return false;
    if (!alive(pin)) return false;
    try {
      if (pin.referenceEdit && ['paper-undo', 'paper-remove', 'paper-select', 'paper-rename'].includes(action)) return false;
      if (action === 'reference-open') return openReferences(pin.view.paperId, null, pin.captureSource, pin);
      if (action === 'reference-draft') {
        const lookup = pin.view.lookup;
        if (lookup?.kind === 'clarification') return false;
        return openReferences(pin.view.paperId, { symbol: lookup?.quote || '', meaning: lookup?.meaning || '',
          source: pin.view.sourceText,
          evidence: lookup?.quote && pin.lookupEvidence?.includes(lookup.quote) ? pin.lookupEvidence : '',
          scope: '', origin: 'manual' }, pin.captureSource, pin);
      }
      if (action === 'reference-refresh') {
        pin.referenceNotice = '';
        if (['denied', 'waiting', 'error'].includes(referenceReader.status)) await referenceReader.open();
        else if (referenceReader.status !== 'opening') await refreshReferences();
        return true;
      }
      if (action === 'reference-download') {
        if (!pin.view.referenceOnly || !['deferred', 'retry'].includes(referenceReader.status)) return false;
        await refreshReferences(true);
        return true;
      }
      if (referenceReader.status === 'opening') return false;
      await loadReferences();
      if (!alive(pin) || ['denied', 'waiting', 'error'].includes(referenceReader.status)) return false;
      if (action === 'paper-undo') {
        if (!pin.referenceUndo) return false;
        await referenceStore.restorePaper(pin.referenceUndo);
        pin.view.paperId = pin.referenceUndo.id;
        pin.referenceUndo = null;
        pin.referenceNotice = '已恢复本文速查。';
        await refreshReferences();
        return { state: state(pin), success: true };
      }
      if (action === 'paper-create' || action === 'paper-select') {
        if (action === 'paper-create') {
          const name = payload.title || titleForCapture(pin.captureSource);
          const paper = await referenceStore.create(name, pin.captureSource?.key);
          pin.view.paperId = paper.id;
          if (pin.referenceEdit && !pin.referenceEdit.paperId) pin.referenceEdit.paperId = paper.id;
        } else {
          await referenceStore.select(payload.paperId || null, pin.captureSource?.key);
          pin.view.paperId = payload.paperId || null;
        }
        pin.paperChosen = true;
        pin.referenceController?.abort();
        pin.referenceCandidates = [];
        for (const segment of pin.view.segments) delete segment.referenceCandidates;
        pin.lookupController?.abort();
        pin.lookupSequence += 1;
        pin.lookupCache.clear();
        pin.comparison = null;
        pin.view.lookup = null;
        pin.view.lookupStatus = '';
        pin.referenceNotice = pin.view.paperId
          ? pin.captureSource ? '同一文档之后的截图会自动找回这篇阅读；已打开的其他卡片保留各自归属。'
            : '已选为当前阅读。无法识别文档来源时，新截图仍从临时阅读开始。'
          : '这张卡片已切换为临时阅读。';
        const linked = pin.view.referenceOnly && pin.referenceOrigin && pins.get(pin.referenceOrigin.id);
        if (linked && alive(linked) && linked.view.paperId === pin.referenceOrigin.paperId
          && (linked.captureSource?.key || null) === pin.referenceOrigin.sourceKey) {
          linked.view.paperId = pin.view.paperId;
          linked.paperChosen = true;
          linked.referenceController?.abort();
          linked.referenceCandidates = [];
          for (const segment of linked.view.segments) delete segment.referenceCandidates;
          linked.lookupController?.abort();
          linked.lookupSequence += 1;
          linked.lookupCache.clear();
          linked.comparison = null;
          linked.view.lookup = null;
          linked.view.lookupStatus = '';
          linked.referenceNotice = linked.view.paperId
            ? linked.captureSource ? '这张卡片已归入本文速查；同一文档之后的截图会自动找回。'
              : '这张卡片已归入本文速查；无法识别文档来源时，新截图仍从临时阅读开始。'
            : '这张卡片已切换为临时阅读。';
          pin.referenceOrigin.paperId = linked.view.paperId;
          pin.referenceNotice = linked.referenceNotice;
        }
      } else {
        const paperId = pin.view.paperId;
        if (payload.paperId !== paperId || !paperId) throw new Error('reference-paper-changed');
        if (action === 'reference-copy') {
          const entry = paperFor(pin)?.entries.find((item) => item.id === payload.id);
          if (!entry) return false;
          copyText(`${entry.symbol} — ${entry.meaning}${entry.scope ? `\n适用位置：${entry.scope}` : ''}${entry.evidence ? `\n\n${entry.evidence}` : ''}`);
          pin.referenceNotice = '已复制定义，公式保留 LaTeX 源格式。';
        } else if (action === 'reference-extract') {
          if (!pin.view.sourceText || !['done', 'partial'].includes(pin.view.phase) || pin.referenceStatus === 'loading') return false;
          const configuration = settingsForReading(pin);
          if (configuration.settings.activeBackend === 'free_translate') { yieldToUtility(pin); onOpenSettings(); return false; }
          const controller = new AbortController();
          pin.referenceController = controller;
          pin.referenceStatus = 'loading';
          pin.referenceNotice = '正在从这段原文查找明确的定义…';
          const revision = pin.revision;
          const requestGeneration = generation;
          publish(pin);
          try {
            const result = await processReadingText({ text: pin.view.sourceText, kind: 'references', settingsSnapshot: configuration.settings, signal: controller.signal });
            if (!alive(pin) || controller.signal.aborted || pin.view.paperId !== paperId || pin.revision !== revision || generation !== requestGeneration) return false;
            pin.referenceCandidates = result.references || [];
            const saved = paperFor(pin)?.entries || [];
            const unsaved = pin.referenceCandidates.filter((entry) => !saved.some((item) => referenceCandidateCovered(entry, item)));
            pin.referenceNotice = unsaved.length ? '已找到定义，请对照原文后留下。'
              : pin.referenceCandidates.length ? '识别出的定义已在本文速查，可直接点文中的符号查看。'
                : '这段没有找到明确的符号定义。可以截取定义所在段落，或手动记一条。';
          } finally {
            if (pin.referenceController === controller) { pin.referenceController = null; pin.referenceStatus = ''; }
          }
        } else if (action === 'reference-accept') {
          const entry = candidatesFor(pin).find((item) => item.key === payload.key);
          if (!entry) throw new Error('reference-candidate-changed');
          const input = { ...entry };
          delete input.key;
          await referenceStore.add(paperId, input);
          pin.referenceNotice = '已留在本文速查。';
        } else if (action === 'reference-save') {
          const input = payload.entry;
          if (!input || input.origin !== 'manual') throw new Error('reference-invalid-entry');
          if (payload.id) await referenceStore.edit(paperId, payload.id, input, payload.revision);
          else await referenceStore.add(paperId, input);
          pin.referenceDraft = null;
          pin.referenceEdit = null;
          pin.referenceEditNotice = '';
          pin.referenceNotice = '已保存在本机，下次继续阅读时仍可使用。';
        } else if (action === 'reference-remove') {
          await referenceStore.removeEntry(paperId, payload.id, payload.revision);
          pin.referenceNotice = '已移除这条速查。';
        } else if (action === 'paper-rename') {
          await referenceStore.rename(paperId, payload.title);
        } else if (action === 'paper-remove') {
          if (payload.confirm !== true) return false;
          pin.referenceUndo = await referenceStore.removePaper(paperId);
          pin.referenceNotice = '本文速查已删除。关闭窗口前可以撤销。';
        } else return false;
      }
      await refreshReferences();
      return { state: state(pin), success: true };
    } catch (error) {
      if (alive(pin)) {
        pin.referenceStatus = '';
        if (referenceReader.interrupted(error)) return false;
        pin.referenceNotice = error?.message === 'reference-conflict'
          ? '本文速查在别处有改动，未覆盖已有内容。你的输入已保留，请刷新后核对。'
          : error?.message === 'reference-evidence-mismatch'
            ? '原文依据与截图识别文字对不上。请核对引句或重新框选；已输入内容不会丢失。'
          : '这次操作未完成，输入和已保存的定义会保留。请重试。';
        publish(pin);
      }
      return false;
    }
  }

  function settingsForReading(pin) {
    const settings = getSettings();
    // Recheck at the point of use, including later edits, queries, retries
    // and reference extraction. A provider change cannot export handwriting.
    if (pin?.view.handwriting && !ink.localDestination(settings)) throw new Error('reading-destination-changed');
    if (!settings || !['full', 'translation-only'].includes(settings.setupMode)) {
      throw new Error('reading-setup-required');
    }
    return { settings, destination: readingDestination(settings) };
  }

  function textDestination(settings) {
    if (settings.activeBackend === 'on_device') return '仅在这台 Mac 上处理原文与提问。';
    return readingDestination({ ...settings, screenshotReadingMode: undefined }).replace('截图留在本机。', '');
  }

  function lookupDestinationFor(settings) {
    return `后续词句查询：${textDestination(settings)}`;
  }

  function sourceMathNotice(source) {
    const bare = firstBareFontCommand(source);
    if (bare) return `公式中的“${bare}”缺少 LaTeX 反斜杠，排版会把它当成字母。请对照截图校正后再翻译。`;
    const delimiter = firstInvalidMathDelimiter(source);
    if (delimiter) return `公式标记“${delimiter}”未正确闭合或内容为空。请对照截图补全后再翻译。`;
    if (mathRanges(source).some(range => !canRenderMath(range.tex, range.display))) {
      return '公式仍无法排版。请对照截图校正 LaTeX 后再翻译；原文已保留。';
    }
    return '';
  }

  function imageCorrectionNotice(pin, notice) {
    return [pin.imageEdgeNotice, notice].filter(Boolean).join(' ');
  }

  function confirmImageCorrection(pin, payload) {
    if (pin.view.phase !== 'review' || payload.revision !== pin.revision) return false;
    const source = payload.text.trim();
    const notice = !source || source.length > DEFAULTS.MAX_TEXT_LENGTH
      ? `请保留 1–${DEFAULTS.MAX_TEXT_LENGTH} 个字符后继续。`
      : /[\b\f\r\t\v]/u.test(source) ? '文字中含有无法显示的控制字符，请校正后继续。' : sourceMathNotice(source);
    const issue = notice || ink.correctionNotice(pin.view.handwriting, source);
    if (issue) { update(pin, { notice: imageCorrectionNotice(pin, issue) }); return false; }
    let configuration;
    try { configuration = settingsForReading(pin); } catch {
      update(pin, { notice: imageCorrectionNotice(pin, pin.view.handwriting ? ink.switchNotice
        : '校正内容已保留，请在设置中完成专业阅读配置后继续。') }); return false;
    }
    if (!imageReadingAvailable(configuration.settings)) {
      update(pin, { notice: imageCorrectionNotice(pin, '校正内容已保留；请在设置中启用专业阅读，再翻译这段含原图信息的文字。') }); return false;
    }
    pin.imageCorrection = source;
    pin.controller?.abort();
    pin.reviewReturn = null;
    update(pin, { sourceText: source, correctionText: null });
    void readImage(pin, { configuration });
    return true;
  }

  async function processCard(pin, kind, payload = {}, automatic = false) {
    if (!alive(pin) || disposed || ['translating', 'explaining', 'ocr', 'recognizing'].includes(pin.view.phase)) return;
    if (!automatic && payload.revision !== pin.revision) return;
    if (!automatic && pin.generation !== generation) {
      pin.generation = generation;
      pin.revision += 1;
      let destination = '';
      try { destination = settingsForReading(pin).destination; } catch { /* settings can be repaired from this card */ }
      update(pin, { phase: 'review', destination, notice: '处理服务已经改变。请核对新的处理位置后继续。' });
      return;
    }
    let configuration;
    try { configuration = settingsForReading(pin); } catch {
      update(pin, { phase: 'error', notice: '请先在设置中选择并配置处理方式。' });
      return;
    }
    // The system service is also callable by other applications. It may
    // start only the built-in offline reader, including while opening a card.
    if (pin.view.serviceText) {
      configuration.destination = textDestination(configuration.settings);
      if ((automatic && configuration.settings.activeBackend !== 'on_device')
        || (!automatic && kind === 'translate' && configuration.destination !== pin.view.destination)) {
        pin.revision += 1;
        update(pin, { phase: 'review', destination: configuration.destination, notice: '处理方式已改变，请先核对这段文字。' });
        return;
      }
    }
    if (kind === 'explain' && !pin.view.translation) return;
    if (kind === 'explain' && configuration.settings.activeBackend === 'free_translate') {
      yieldToUtility(pin);
      onOpenSettings();
      return;
    }
    const source = typeof payload.text === 'string' ? payload.text.trim() : pin.view.sourceText;
    if (!source || source.length > DEFAULTS.MAX_TEXT_LENGTH) {
      update(pin, { notice: `请保留 1–${DEFAULTS.MAX_TEXT_LENGTH} 个字符后继续。` });
      return;
    }
    const sourceIssue = kind === 'translate' ? sourceMathNotice(source) : '';
    if (sourceIssue) {
      update(pin, { ...(pin.reviewReturn ? {} : { sourceText: source }), phase: 'review', notice: sourceIssue }); return;
    }
    const controller = new AbortController();
    pin.lookupController?.abort();
    pin.referenceController?.abort();
    pin.referenceCandidates = [];
    pin.referenceStatus = '';
    pin.lookupCache.clear();
    pin.reviewReturn = null;
    pin.controller = controller;
    const revision = ++pin.revision;
    const requestGeneration = generation;
    const requestPaperId = pin.view.paperId;
    update(pin, { phase: kind === 'translate' ? 'translating' : 'explaining',
      sourceText: source, correctionText: null, destination: configuration.destination, lookupDestination: '', notice: '',
      explainSupported: configuration.settings.activeBackend !== 'free_translate',
      ...(kind === 'translate' ? { translation: '', explanations: null, lookup: null, lookupStatus: '', lookupNotice: '' } : {}) });
    try {
      if (kind === 'translate') {
        const segments = payload.retryFailed && pin.view.segments.length
          ? pin.view.segments.map((segment) => ({ ...segment, status: segment.status === 'done' ? 'done' : 'pending' }))
          : readingSegments(source);
        const active = () => alive(pin) && !controller.signal.aborted
          && pin.revision === revision && generation === requestGeneration;
        const report = () => {
          if (active()) update(pin, { segments: segments.map((segment) => ({ ...segment })),
            translation: segments.filter((segment) => segment.status === 'done').map((segment) => segment.translation).join('\n\n') });
        };
        const queue = segments.filter((segment) => segment.status !== 'done');
        const termReviews = [];
        report();
        const worker = async () => {
          while (active() && queue.length) {
            const segment = queue.shift();
            if (isMathOnly(segment.source)) {
              segment.translation = segment.source;
              segment.terms = [];
              segment.status = 'done';
              segment.error = '';
              report();
              continue;
            }
            if (isCodeOnly(segment.source)) {
              segment.translation = segment.source;
              segment.terms = [];
              segment.status = 'done';
              segment.error = '';
              report();
              continue;
            }
            if (isIsolatedNumericRow(segment.source)) {
              segment.translation = '这行数字请以截图为准。';
              segment.terms = [];
              segment.status = 'done';
              segment.error = '';
              report();
              continue;
            }
            segment.status = 'translating';
            segment.preview = '';
            report();
            try {
              const result = await processReadingText({ text: segment.source, kind: 'translate', withTerms: true,
                partOfText: segments.length > 1, deferTermReview: true, onLocalStage: trackLocal(pin, active),
                withReferences: Boolean(referenceStore && requestPaperId),
                settingsSnapshot: configuration.settings, signal: controller.signal,
                onPreview: early => {
                  if (!active()) return;
                  segment.preview = early.translation;
                  report();
                },
                onTranslation: (early) => {
                  if (!active()) return;
                  Object.assign(segment, { translation: early.translation, scopeNotice: early.scopeNotice || '',
                    times: clockReadings(segment.source, early.translation),
                    terms: [], termsStatus: 'reviewing', status: 'done', error: '' });
                  report();
                } });
              if (!active()) return;
              segment.translation = result.translation;
              segment.times = clockReadings(segment.source, result.translation);
              segment.preview = '';
              segment.scopeNotice = result.scopeNotice || '';
              segment.terms = result.terms || [];
              segment.termsStatus = result.termsStatus || 'ready';
              segment.referenceCandidates = pin.view.paperId === requestPaperId ? result.references || [] : [];
              segment.status = 'done';
              segment.error = '';
              if (result.reviewTerms) termReviews.push({ segment, review: result.reviewTerms });
            } catch (error) {
              if (!active()) return;
              segment.status = 'error';
              segment.preview = '';
              segment.error = error?.message === 'reading-untranslated' ? '这段没有译成中文。请重试，或选取更短的一句。'
                : error?.message === 'reading-symbol-role-mismatch'
                ? '这段译文把输入、输出与公式符号的对应关系弄反了。请对照原文后重试。'
                : error?.message === 'reading-invalid-output'
                  ? '这一段的译文不完整，请重试。' : classifyError(error, configuration.settings.activeBackend);
            }
            report();
          }
        };
        await Promise.all([worker(), worker()]);
        // Optional suggestions use the same bounded concurrency after prose is readable.
        const reviewWorker = async () => {
          while (active() && termReviews.length) {
            const { segment, review } = termReviews.shift();
            try {
              const result = await review();
              if (!active()) return;
              segment.terms = result.terms;
              segment.termsStatus = result.termsStatus || 'ready';
            } catch {
              if (!active()) return;
              segment.termsStatus = 'unavailable';
            }
            report();
          }
        };
        await Promise.all([reviewWorker(), reviewWorker()]);
        if (!active()) return;
        const failed = segments.filter((segment) => segment.status === 'error').length;
        update(pin, { phase: failed ? (pin.view.translation ? 'partial' : 'error') : 'done',
          notice: failed ? `${failed} 段翻译未完成。已完成的译文会保留。` : '' });
        return;
      }
      const result = await processReadingText({ text: source, kind,
        settingsSnapshot: configuration.settings, signal: controller.signal });
      if (!alive(pin) || controller.signal.aborted || pin.revision !== revision || generation !== requestGeneration) return;
      update(pin, { ...result, phase: 'done' });
    } catch (error) {
      if (!alive(pin) || controller.signal.aborted || pin.revision !== revision) return;
      update(pin, { phase: pin.view.translation ? 'done' : 'error',
        notice: error?.message === 'reading-invalid-output' || error instanceof SyntaxError
          ? '返回内容不完整或引用无法匹配原文，请重试。'
          : classifyError(error, configuration.settings.activeBackend) });
    } finally {
      if (pin.controller === controller) pin.controller = null;
    }
  }

  function resolveEnglishSelection(pin, segment, payload) {
    if (!segment || !Number.isSafeInteger(payload.start) || !Number.isSafeInteger(payload.end)
      || payload.start < 0 || payload.end <= payload.start || payload.end > segment.source.length
      || payload.end - payload.start > 1500) throw new Error('Invalid reading selection');
    const quote = segment.source.slice(payload.start, payload.end);
    if (!quote.trim()) return;
    const selectionRange = selectionRangeForSegments(pin.view.sourceText, pin.view.segments, payload);
    if (!selectionRange) throw new Error('Invalid reading selection');
    let symbol = quote;
    if (payload.referenceSymbol !== undefined) {
      const entry = (paperFor(pin)?.entries || []).find((item) => item.symbol === payload.referenceSymbol);
      if (!entry || !referenceOccurrences(segment.source, entry.symbol).some((hit) => hit.start === payload.start && hit.end === payload.end)) {
        throw new Error('Invalid reading selection');
      }
      symbol = entry.symbol;
    }
    return { symbol, quote, selectionRange };
  }

  async function lookup(pin, payload) {
    if (!alive(pin) || disposed || !['done', 'partial', 'translating'].includes(pin.view.phase)
      || payload.revision !== pin.revision) return;
    const segment = pin.view.segments.find((item) => item.id === payload.segmentId);
    const clarify = payload.target !== undefined && payload.target !== 'source';
    const task = clarify ? resolveCardQuestion(segment, payload) : null;
    if (payload.compose !== undefined && (payload.compose !== true || !clarify
      || task?.question || payload.replyTo !== undefined)) throw new Error('reading-invalid-input');
    const previousTurn = resolveTurn(pin.view.lookup, pin.view.lookupStatus, payload, generation);
    if (previousTurn) task.previous = previousTurn.exchange;
    if (task && pin.view.captionOnly) task.captionOnly = true;
    if (task && pin.view.imageReading && !segment.code) task.imageReading = true;
    const english = clarify ? null : resolveEnglishSelection(pin, segment, payload);
    if (!clarify && !english) return;
    const { focus, question } = task || {};
    const focusText = focus?.original ? segment.source : focus?.translation;
    const quote = english?.quote ?? (focus ? focusText.slice(focus.start, focus.end) : '');
    const selectionRange = english?.selectionRange;
    const target = { segmentId: segment.id, quote, ...(clarify ? { kind: 'clarification', question } : {}) };
    // The card renders this paragraph. selectionRange points into the whole
    // source for saving a definition, so the two positions can differ.
    if (english) target.originalRange = { start: payload.start, end: payload.end };
    else if (focus?.original) target.originalRange = { start: focus.start, end: focus.end };
    else if (focus) target.translationRange = { start: focus.start, end: focus.end };
    if (previousTurn) target.previousTurn = previousTurn;
    pin.comparison = comparison.forRequest(pin, payload, generation);
    pin.lookupEvidence = english ? segment.source : '';
    // Retain only validated coordinates for a possible renderer replacement.
    pin.resumeLookup = { segmentId: segment.id, start: payload.start, end: payload.end,
      ...(clarify ? { target: payload.target, question } : {}) };
    if (english) {
      const local = referenceLookup(pin, english.symbol);
      if (paperFor(pin) && (local.definitions.length || isNotation(english.symbol))) {
        pin.lookupController?.abort();
        pin.lookupSequence += 1;
        update(pin, { lookup: { ...local, segmentId: segment.id, originalRange: target.originalRange }, lookupPreview: null,
          lookupStatus: 'done', lookupNotice: '', saveStatus: '', savedCardId: null });
        return;
      }
    }
    let configuration;
    try { configuration = settingsForReading(pin); } catch {
      pin.lookupController?.abort();
      pin.lookupSequence += 1;
      update(pin, { lookup: target, lookupPreview: null, lookupStatus: 'error', lookupNotice: '请先在设置中完成处理方式配置，再重试这一处。' });
      return;
    }
    if (clarify && configuration.settings.activeBackend === 'free_translate') return false;
    const configurationChanged = pin.generation !== generation;
    if (configurationChanged) {
      pin.controller?.abort(); pin.controller = null;
      pin.lookupController?.abort(); pin.referenceController?.abort();
      pin.referenceStatus = '';
      pin.lookupCache.clear();
      pin.generation = generation;
      pin.revision += 1;
    }
    pin.lookupController?.abort();
    const sequence = ++pin.lookupSequence;
    const revision = pin.revision, requestGeneration = generation, requestSource = pin.view.sourceText;
    const key = JSON.stringify([payload.target || 'source', segment.id, payload.start, payload.end, question]);
    // Answers to a typed question are transient. A repeated question may refer
    // to a different prior answer, even with identical text and coordinates.
    const cached = !question && pin.lookupCache.get(key);
    const complete = result => withReplyOption(result, { ...payload, revision }, requestGeneration,
      configuration.settings.activeBackend);
    const fact = configuration.settings.activeBackend === 'on_device' && formulaFact(pin.view, task);
    const destination = configurationChanged || pin.view.lookupDestination
      ? { lookupDestination: lookupDestinationFor(configuration.settings) } : {};
    if (fact) {
      const result = complete({ ...target, ...fact, sourceQuote: segment.source, formulaFact: true });
      update(pin, { ...destination, explainSupported: true, lookup: result, lookupPreview: null,
        lookupStatus: 'done', lookupNotice: '', saveStatus: '', savedCardId: null });
      return true;
    }
    update(pin, { ...destination,
      explainSupported: configuration.settings.activeBackend !== 'free_translate',
      lookup: target, lookupPreview: null, lookupStatus: payload.compose ? 'composing' : 'loading',
      lookupNotice: '', saveStatus: '', savedCardId: null });
    if (payload.compose) return true;
    const controller = new AbortController();
    pin.lookupController = controller;
    const active = () => alive(pin) && !controller.signal.aborted
      && sequence === pin.lookupSequence && pin.revision === revision
      && generation === requestGeneration && pin.generation === requestGeneration;
    try {
      let localNotice = '', localStatus = '';
      if (english && findTermCard) {
        let card;
        try { card = await findTermCard({ term: quote, source: requestSource, kind: 'concept', selectionRange }); }
        catch (error) {
          localStatus = error?.message === 'card-not-downloaded' ? 'pending' : 'inaccessible';
          localNotice = localStatus === 'pending'
            ? '部分旧卡还没下载。这里先显示本次解释。'
            : '本地卡片未能读取。这里先显示本次解释。';
        }
        if (!active()) return;
        if (card) {
          update(pin, { lookup: { ...target, meaning: card.meaning, note: card.context, kind: card.kind || 'concept', selectionRange, contextual: true, localCard: true },
            lookupStatus: 'done', saveStatus: 'saved', savedCardId: card.id });
          return;
        }
      }
      if (cached) { update(pin, { lookup: complete(cached), lookupStatus: 'done', lookupNotice: localNotice, saveStatus: localStatus }); return; }
      const result = await processReadingText({ ...(task || { text: requestSource, kind: 'lookup', selection: quote, selectionRange }),
        settingsSnapshot: configuration.settings, signal: controller.signal, onLocalStage: trackLocal(pin, active, true),
        onPreview: early => { if (active()) update(pin, { lookupPreview: early.lookup }); } });
      if (!active()) return;
      // Keep the completed result's type tied to this request, including legacy processor replies.
      const lookup = clarify ? { ...target, meaning: result.lookup.meaning, sourceQuote: segment.source,
        ...(result.lookup.conditionFact && { conditionFact: result.lookup.conditionFact }) }
        : { ...result.lookup, ...target, selectionRange, kind: configuration.settings.activeBackend === 'free_translate' ? 'translation' : 'concept' };
      if (!question) pin.lookupCache.set(key, lookup);
      if (pin.lookupCache.size > 30) pin.lookupCache.delete(pin.lookupCache.keys().next().value);
      update(pin, { lookup: complete(lookup), lookupPreview: null, lookupStatus: 'done', lookupNotice: localNotice, saveStatus: localStatus });
    } catch (error) {
      if (!active()) return;
      if (clarify && error?.message === 'reading-invalid-output' && error.fragmentRange
        && configuration.settings.activeBackend === 'on_device') {
        const { start, end } = error.fragmentRange;
        const fragment = segment.source.slice(start, end);
        update(pin, { lookup: { ...target, fragment }, lookupPreview: null, lookupStatus: 'error',
          lookupNotice: '模型没有解释这个片段。可以换个问法再问。' });
        return;
      }
      update(pin, { lookupPreview: null, lookupStatus: 'error', lookupNotice: error?.message === 'reading-invalid-output' || error instanceof SyntaxError
        ? clarify ? '这次讲解不完整，请重试。' : '这次解释未能匹配所选原文，请重试。'
        : error?.message === 'reading-invalid-math'
          ? '这次解释的公式格式不完整，已停止展示。请重试。'
          : classifyError(error, configuration.settings.activeBackend) });
    } finally {
      if (pin.lookupController === controller) pin.lookupController = null;
    }
  }

  function maybeStart(pin) {
    if (pin.ready && pin.view.phase === 'waiting') void processCard(pin, 'translate', {}, true);
  }

  function imageEdgeNotice(image) {
    const edges = captureEdgeInk(image);
    const names = { top: '上边', right: '右边', bottom: '下边', left: '左边' };
    const touching = Object.keys(edges).filter(edge => edges[edge] === true);
    return touching.length ? `选区${touching.map(edge => names[edge]).join('、')}可能截断了文字。请再框完整这一段。` : '';
  }

  function noteTools(pin) {
    return pin.generation === generation && pin.view.phase === 'review' && pin.view.handwritingDraft
      && pin.view.handwriting === 'note' && pin.view.canRecheckFormula && Boolean(formulaInkAvailable?.());
  }

  // The renderer chooses a rectangle, never the model, destination, or
  // pixels. A result is only a suggestion. It cannot modify the note.
  async function recheckFormula(pin, crop, region) {
    const stale = { success: false, errorCode: 'reading-destination-changed' };
    if (crop.controller || pin.controller || !canCapture() || selecting) return { success: false, errorCode: 'reading-busy' };
    if (!noteTools(pin)) return stale;
    const controller = new AbortController();
    const { signal } = controller;
    pin.controller = crop.controller = controller;
    try {
      const { settings } = settingsForReading(pin);
      if (!handwritingCards.accepts('formula', settings)) return stale;
      const { image } = cropForReading({ image: pin.view.image, destination: crop.destination }, region, settings, nativeImage);
      const source = await handwritingCards.draft({ mode: 'formula', image, settings, signal, useFormulaModel: true });
      if (!alive(pin) || signal.aborted || pin.crop !== crop || pin.controller !== controller
        || crop.revision !== pin.revision || crop.generation !== generation || !noteTools(pin)
        || !handwritingCards.accepts('formula', getSettings())) return stale;
      if (!ink.comparable(source) || sourceMathNotice(source) || looksLikeOwnReadingUi(source)) {
        return { success: false, errorCode: 'formula-recheck-failed' };
      }
      return { success: true, source, image };
    } catch (error) {
      if (error.message === stale.errorCode) return stale;
      return { success: false, errorCode: error.message === 'reading-invalid-crop'
        ? 'reading-invalid-crop' : 'formula-recheck-failed' };
    } finally {
      if (pin.controller === controller) pin.controller = null;
      if (pin.crop === crop) pin.crop = null;
    }
  }

  // A one-use ticket binds a crop to this card, source revision and service.
  // Do not send endpoint configuration or other cards' pixels to the renderer.
  function cropAction(pin, action, payload) {
    const stale = { success: false, errorCode: 'reading-destination-changed' };
    if (action === 'cancel-crop') {
      if (pin.crop && payload?.ticket === pin.crop.ticket) {
        if (pin.crop.controller && pin.controller === pin.crop.controller) {
          pin.controller.abort();
          pin.controller = null;
        }
        pin.crop = null;
      }
      return true;
    }
    const stop = action === 'prepare-crop' && payload?.stop === true && canStopForCrop(pin);
    const draft = pin.view.handwritingDraft && pin.view.phase === 'review';
    if (!pin.view.imageReading || !pin.view.image || disposed
      || (!stop && !draft && !['done', 'error', 'partial', 'stopped'].includes(pin.view.phase))) return stale;
    if (action === 'prepare-crop') {
      if (payload?.revision !== pin.revision) return stale;
      try {
        const { settings, destination } = settingsForReading(pin);
        const forFormula = payload.forFormula === true;
        if (pin.crop?.controller || (forFormula && (pin.controller || selecting || !canCapture()))) {
          return { success: false, errorCode: 'reading-busy' };
        }
        if (forFormula && (payload.stop || !noteTools(pin) || !handwritingCards.accepts('formula', settings))) return stale;
        if (payload.stop && (pin.generation !== generation || settings.activeBackend !== 'on_device')) return stale;
        const ticket = require('node:crypto').randomUUID(), target = imageDestination(settings);
        if (stop) {
          // Invalidate callbacks before aborting. Keep a clean transcription for explicit retry.
          pin.revision += 1;
          pin.controller.abort();
          pin.controller = null;
          update(pin, { phase: 'stopped', notice: pin.view.imageTextReady
            ? '原图和识别出的文字已保留。可以继续翻译或重选范围。'
            : '原图已保留，可以重选范围或重新读图。' });
        }
        pin.crop = { ticket, destination: target, revision: pin.revision, generation, forFormula };
        if (forFormula) return { success: true, ticket, description: '用本机公式增强包识别，核对后再替换。' };
        return { success: true, ticket: pin.crop.ticket, description: destination };
      } catch { return stale; }
    }
    const crop = pin.crop;
    if (!crop || crop.ticket !== payload?.ticket || crop.revision !== pin.revision
      || crop.generation !== generation) return stale;
    if (crop.forFormula) return recheckFormula(pin, crop, payload.region);
    const result = openImage({ image: pin.view.image, destination: crop.destination }, pin, payload.region);
    if (result.success || result.errorCode === stale.errorCode) pin.crop = null;
    return result;
  }

  function openImage(payload, parent, region) {
    if (disposed || !canCapture() || !readScreenshot) return { success: false, errorCode: 'reading-busy' };
    if (selecting) return { success: false, errorCode: 'reading-capture-pending' };
    if (pins.size >= MAX_PINS) return { success: false, errorCode: 'reading-card-limit' };
    let configuration, image, decoded;
    const handwriting = parent ? parent.view.handwriting : payload?.handwriting;
    try {
      configuration = settingsForReading(parent);
      if (handwriting !== undefined && !handwritingCards.accepts(handwriting, configuration.settings)) {
        return { success: false, errorCode: 'handwriting-unavailable' };
      }
      ({ image, decoded } = parent ? cropForReading(payload, region, configuration.settings, nativeImage)
        : imageForReading(payload, configuration.settings, nativeImage));
    } catch (error) {
      const errorCode = ['reading-image-too-large', 'reading-invalid-image', 'reading-invalid-crop'].includes(error.message)
        ? error.message : 'reading-destination-changed';
      return { success: false, errorCode };
    }
    return openImageCard({ image, configuration, parent, edgeNotice: imageEdgeNotice(decoded), handwriting });
  }

  function openImageCard({ image, configuration, parent, edgeNotice, handwriting }) {
    preloadReferences();
    const pin = createPin(image, false, parent?.view.paperId, parent?.captureSource);
    if (handwriting) pin.view.handwriting = handwriting;
    if (parent) {
      pin.view.importedImage = parent.view.importedImage;
      pin.fromScreen = parent.fromScreen;
      pin.paperChosen = parent.paperChosen;
      pin.focusOnOpen = true;
    } else {
      pin.view.importedImage = true;
      const main = getMainWindow();
      if (main && !main.isDestroyed()) {
        pin.focusOnOpen = main.isFocused?.();
        main.hide();
      }
    }
    void readImage(pin, { configuration, edgeNotice });
    return { success: true, pinned: true };
  }

  // This action selects a mode, never an image or a model path. Keep the
  // printed reading when it has already returned something useful.
  function asHandwriting(pin, payload) {
    const stale = { success: false, errorCode: 'handwriting-unavailable' };
    if (disposed || !canCapture() || selecting || !pin.view.imageReading || !pin.view.image
      || !pin.view.handwritingAvailable || payload?.revision !== pin.revision) return stale;
    let configuration;
    try { configuration = settingsForReading(pin); } catch { return stale; }
    const mode = payload.mode;
    if (!handwritingCards.accepts(mode, configuration.settings)) return stale;
    if (canStopForCrop(pin) && !pin.imageTranscription && !pin.imageCorrection) {
      pin.controller.abort();
      pin.crop = null;
      pin.view.handwriting = mode;
      void readImage(pin, { configuration });
      return { success: true, replaced: true };
    }
    if (!['done', 'partial', 'error', 'stopped', 'review'].includes(pin.view.phase)) return stale;
    if (pins.size >= MAX_PINS) return { success: false, errorCode: 'reading-card-limit' };
    return openImageCard({ parent: pin, image: pin.view.image, configuration, edgeNotice: pin.imageEdgeNotice, handwriting: mode });
  }

  // A different model needs a cold start. Only the reader can request it,
  // and the only available pixels are the ones already on this card.
  async function compareHandwriting(pin, payload) {
    const { revision, view } = pin;
    if (disposed || selecting || !view.imageReading || !view.image || !view.handwritingDraft
      || !['formula', 'note'].includes(view.handwriting) || payload?.revision !== revision) return false;
    const status = view.handwritingComparison;
    if (payload.cancel === true) {
      if (status !== 'pending' || !pin.controller) return false;
      pin.controller.abort();
      pin.controller = null;
      update(pin, { handwritingComparison: 'ready' });
      return true;
    }
    if (pin.controller) return false;
    let configuration;
    try { configuration = settingsForReading(pin); } catch { return false; }
    const mode = view.handwriting;
    if (!handwritingCards.accepts(mode, configuration.settings)) return false;
    if (mode === 'formula' && view.phase === 'error' && status === 'fallback') return readImage(pin, { configuration, originalInk: true });
    if (view.phase !== 'review' || !['ready', 'failed'].includes(status)) return false;

    const controller = new AbortController();
    const active = () => alive(pin) && pin.controller === controller && !controller.signal.aborted
      && pin.revision === revision && pin.view.phase === 'review' && pin.view.handwritingDraft;
    pin.controller = controller;
    update(pin, { handwritingComparison: 'pending' });
    try {
      const image = mode === 'note' ? handwritingCards.reducedNote(view.image) : view.image;
      const other = await handwritingCards.draft({ mode, image,
        settings: configuration.settings, signal: controller.signal });
      if (!active()) return false;
      if (looksLikeOwnReadingUi(other) || sourceMathNotice(other)) throw new Error('handwriting-incomplete');
      update(pin, ink.comparison(view.sourceText, other, mode));
      return true;
    } catch {
      if (active()) update(pin, { handwritingComparison: 'failed' });
      return false;
    } finally {
      if (pin.controller === controller) pin.controller = null;
    }
  }

  function openText(text, serviceText = false) {
    if (disposed || !canCapture()) return { success: false, errorCode: 'reading-busy' };
    if (selecting) return { success: false, errorCode: 'reading-capture-pending' };
    if (typeof text !== 'string' || !text.trim() || text.length > DEFAULTS.MAX_TEXT_LENGTH) {
      return { success: false, errorCode: 'reading-invalid-input' };
    }
    if (pins.size >= MAX_PINS) return { success: false, errorCode: 'reading-card-limit' };
    let configuration;
    try { configuration = settingsForReading(); } catch {
      return { success: false, errorCode: 'reading-setup-required' };
    }
    // Document access or hydration can take seconds. Translation and
    // cancellation must still work while optional local definitions load.
    if (!serviceText) preloadReferences();
    const pin = createPin(null, false, serviceText ? null : undefined);
    if (serviceText) pin.paperChosen = true;
    const preview = serviceText && configuration.settings.activeBackend !== 'on_device';
    update(pin, { sourceText: text.trim(), serviceText, phase: preview ? 'review' : 'waiting',
      destination: serviceText ? textDestination(configuration.settings) : configuration.destination,
      formulaSupported: false, explainSupported: configuration.settings.activeBackend !== 'free_translate' });
    const main = !serviceText && getMainWindow();
    if (main && !main.isDestroyed()) {
      pin.focusOnOpen = main.isFocused?.();
      main.hide();
    }
    maybeStart(pin);
    return { success: true, pinned: true };
  }

  async function recognizeFormulas(pin, draft) {
    if (!alive(pin) || disposed || !recognizeReadingFormulas
      || !['done', 'partial', 'error', 'review'].includes(pin.view.phase)) return false;
    if (pin.generation !== generation) {
      pin.generation = generation;
      pin.revision += 1;
      update(pin, { phase: 'review', notice: '处理服务已经改变，请核对后再次选择识别公式。' });
      return false;
    }
    const settings = getSettings();
    if (!formulaRecognitionAvailable(settings)) return false;
    const controller = new AbortController();
    pin.lookupController?.abort();
    pin.lookupSequence += 1;
    pin.lookupCache.clear();
    pin.controller = controller;
    const revision = ++pin.revision;
    const requestGeneration = generation;
    update(pin, { phase: 'recognizing', formulaStatus: 'loading', imageSent: true,
      ...(typeof draft === 'string' ? { sourceText: draft } : {}),
      lookup: null, lookupStatus: '', lookupNotice: '', notice: '',
      formulaNotice: '正在向 DeepSeek 发送本次截图，转写文字与公式…' });
    const active = () => alive(pin) && !controller.signal.aborted
      && pin.revision === revision && generation === requestGeneration;
    try {
      const result = await recognizeReadingFormulas({ image: pin.view.image, settingsSnapshot: settings, signal: controller.signal });
      if (!active()) return false;
      update(pin, { sourceText: result.text, phase: 'review', formulaStatus: 'done', formulaUncertainStarts: [], segments: [], translation: '',
        formulaNotice: result.uncertain.length ? `需要核对：${result.uncertain.join('；')}` : '转写已完成。请对照原图检查符号、上下标和公式边界。',
        notice: '公式识别结果待核对。确认后才会翻译与解释。' });
      return true;
    } catch (error) {
      if (!active()) return false;
      update(pin, { phase: 'review', formulaStatus: 'error',
        formulaNotice: error?.message === 'formula-invalid-output' || error instanceof SyntaxError
          ? '公式转写不完整，原识别文字已保留。可重试或手动校正。'
          : `公式识别未完成。${classifyError(error, 'deepseek')}` });
      return false;
    } finally {
      if (pin.controller === controller) pin.controller = null;
    }
  }

  async function capture({ owner, handwriting } = {}) {
    if (disposed || !canCapture()) return { success: false, cancelled: true };
    const started = generation;
    let inMemory = false;
    let selectedInk = handwriting;
    let onMode;
    if (!captureSupported) {
      const error = '当前系统暂不支持截图。请复制或粘贴英文开始阅读。';
      onError(error);
      return { success: false, error };
    }
    if (selecting) return { success: false, error: '框选正在进行，请先完成或按 Esc 取消。' };
    if (pins.size >= MAX_PINS) {
      onError(`已经有 ${MAX_PINS} 张阅读卡片，请关闭不用的卡片后再截图。`);
      return { success: false, cancelled: true };
    }
    try {
      const { settings } = settingsForReading();
      if (handwriting !== undefined && !handwritingCards.accepts(handwriting, settings)) {
        onError(ink.switchNotice);
        return { success: false, cancelled: true };
      }
      if (readScreenshot && handwritingCards.available(settings)) {
        onMode = mode => { selectedInk = mode === 'regular' ? undefined : mode; };
      }
      inMemory = Boolean(settings.screenshotReadingMode === 'image' && readScreenshot && imageReadingAvailable(settings));
      if (!localOcrSupported && !inMemory) {
        onError('先在设置中配置支持图片的阅读服务，完成图片试读并启用截图阅读。也可以直接粘贴英文。');
        onOpenSettings();
        return { success: false, error: 'image-reading-required' };
      }
    } catch {
      onOpenSettings();
      return { success: false, cancelled: true };
    }
    const controller = new AbortController();
    const settlement = createTaskSettlement();
    const task = { controller, settlement };
    const homeOwnsSelection = Number.isSafeInteger(owner);
    if (homeOwnsSelection) captureTasks.set(owner, task);
    selecting = controller;
    let file = null;
    let hidden = [];
    let focusedBeforeCapture = null, restoreFocus = false;
    let pin = null;
    try {
      let frontWindow = null;
      const signal = controller.signal;
      try { frontWindow = await captureStep(() => getCaptureWindow({ signal }), signal, 450, null); }
      catch { signal.throwIfAborted(); }
      const source = captureSource(frontWindow);
      const permission = await captureStep(requestCapturePermission, signal, 15000, { granted: false });
      if (!permission.granted) {
        const settings = getSettings();
        if (onCaptureBlocked) {
          void onCaptureBlocked({ name: captureAppName, status: permission.permissionStatus,
            image: imageReadingAvailable(settings) && settings.screenshotReadingMode === 'image' });
        } else onError('无法直接截图。请在系统设置中检查屏幕录制权限，或回到首页粘贴英文。');
        return { success: false, cancelled: true };
      }
      if (controller.signal.aborted || disposed) return { success: false, cancelled: true };
      hidden = [...pins.values()].map((item) => item.window);
      const main = getMainWindow();
      if (main && !main.isDestroyed()) hidden.push(main);
      hidden = hidden.filter((window) => window.isVisible());
      // A global shortcut from a book must leave the keyboard with the
      // book. Starting here should transfer it to the new card, or back
      // to the original Slipstream window when Escape cancels the crop.
      focusedBeforeCapture = hidden.find(window => window.isFocused?.());
      for (const window of hidden) window.hide();
      // Let the window server remove the cards before the native selector snapshots the screen.
      await new Promise((resolve) => setTimeout(resolve, 80));
      signal.throwIfAborted();
      const selection = await captureRegion(undefined, { signal, onMode, defaultMode: handwriting, inMemory });
      if (typeof selection === 'string') file = selection;
      if (controller.signal.aborted || disposed) return { success: false, cancelled: true };
      if (!file && !(inMemory && Buffer.isBuffer(selection))) throw new Error('reading-invalid-image');
      const size = file ? (await fs.stat(file)).size : selection.length;
      if (size > 32 * 1024 * 1024) throw new Error('reading-image-too-large');
      const bytes = file ? await fs.readFile(file) : selection;
      const image = `data:image/png;base64,${bytes.toString('base64')}`;
      if (signal.aborted || disposed || started !== generation) return { success: false, cancelled: true };
      if (selectedInk !== undefined && !handwritingCards.accepts(selectedInk, getSettings())) {
        onError(ink.switchNotice);
        return { success: false, cancelled: true };
      }
      preloadReferences();
      pin = createPin(image, false, paperForCapture(referenceData, source), source);
      if (selectedInk) pin.view.handwriting = selectedInk;
      pin.focusOnOpen = Boolean(focusedBeforeCapture && !focusedBeforeCapture.isDestroyed());
      pin.fromScreen = true;
      pin.paperChosen = referencesLoaded;
      if (!source) pin.referenceNotice = UNKNOWN_CAPTURE;
      pin.controller = controller;
      for (const window of hidden) {
        if (window !== main && !window.isDestroyed()) window.showInactive();
      }
      hidden = [];
      // The selection mutex can be released while this card performs OCR.
      if (selecting === controller) selecting = null;
      showPendingCards();
      const configuration = settingsForReading(pin);
      if (configuration.settings.screenshotReadingMode === 'image' && readScreenshot && imageReadingAvailable(configuration.settings)) {
        const edgeNotice = imageEdgeNotice(file || nativeImage.createFromBuffer(bytes));
        // After a successful handoff only this card owns cancellation.
        // The next home action must not cancel a different reading.
        // Retakes from a card have no home owner and still await the result.
        if (homeOwnsSelection) void readImage(pin, { configuration, edgeNotice });
        else await readImage(pin, { configuration, controller, edgeNotice });
        return { success: true, pinned: true };
      }
      if (!localOcrSupported || !file) throw new Error('image-reading-required');
      const ocr = await performOCR(file, { signal: controller.signal, onProgress: stage => {
        if (!alive(pin) || controller.signal.aborted) return;
        update(pin, { notice: stage === 'initializing'
          ? '正在准备本机识字，首次使用可能需要约半分钟。完成后会自动继续；关闭卡片可取消本次阅读。'
          : '' });
      } });
      if (controller.signal.aborted) {
        if (alive(pin)) close(pin);
        return { success: false, cancelled: true };
      }
      if (!alive(pin)) return { success: true, pinned: true };
      if (typeof ocr.text !== 'string' || !ocr.text.trim()) {
        update(pin, { phase: 'error', notice: '没有识别到清晰文字，请重新框选一段英文。' });
      } else if (ocr.text.length > DEFAULTS.MAX_TEXT_LENGTH) {
        update(pin, { phase: 'error', notice: '这次框选的文字太多，请缩小到一段或一页后重试。' });
      } else {
        const document = readingTextFromOcr(ocr);
        const review = assessOcrReview({ source: 'ocr', text: ocr.text, capture: ocr });
        const ownUiCapture = looksLikeOwnReadingUi(document.text);
        const codeCapture = looksLikeCodeCapture(ocr);
        const codeIdentifier = codeCapture ? suspiciousCodeIdentifier(document.text) : null;
        const edgeInk = captureEdgeInk(file);
        const geometry = looksLikeClippedProse(ocr, document.text);
        const pixelEdges = ['top', 'right', 'left', 'bottom'].filter((edge) => edgeInk[edge] === true);
        const pixelEdge = pixelEdges[0];
        const clippedProse = pixelEdge || (geometry !== 'bottom'
          && edgeInk[geometry] === false ? null : geometry);
        const otherClippedEdges = pixelEdges.filter((edge) => edge !== clippedProse);
        const edgeNames = { top: '顶部', right: '右侧', left: '左侧', bottom: '底部' };
        const otherEdgeHint = otherClippedEdges.map((edge) => `选区${edgeNames[edge]}也可能截断正文。`).join(' ');
        const leadingTail = looksLikeLeadingSentenceTail(document.text);
        const unfinishedTail = looksLikeUnfinishedTail(document.text);
        const timesGlyph = suspiciousTimesGlyph(document.text);
        const cyrillicGlyph = suspiciousCyrillicGlyph(document.text);
        const brokenBrackets = looksLikeBrokenBrackets(document.text);
        const brokenMathBraces = looksLikeBrokenMathBraces(document.text);
        const brokenGroupHint = `${brokenBrackets ? ' 方括号也可能漏识别，请校正符号。' : ''}${brokenMathBraces ? ' 花括号也可能漏识别，请校正集合或公式。' : ''}`;
        const layoutHint = document.layoutReview && !codeCapture
          ? ' 截图还可能包含并排的图与图注、多栏或表格；请核对阅读顺序，必要时只框选图注或其中一栏。' : '';
        const missingQuotedCharacter = looksLikeMissingQuotedCharacter(document.text);
        const ambiguousAiAl = looksLikeAiAlConfusion(document.text);
        const nameConflict = conflictingProperNames(document.text);
        const proseDisagreement = ocr.proseComparison?.disagree === true;
        const proseGlyphConflict = ocr.proseGlyphConflicts?.[0];
        const spellingConflict = document.proseSpellingConflicts?.[0];
        const hyphenatedName = document.hyphenationReview?.[0];
        const primeConflict = ocr.primeReviewConflicts?.[0];
        const referenceConflict = ocr.referenceReviewConflicts?.[0];
        const dimensionToken = suspiciousDimensionToken(document.text);
        const multiplierToken = ambiguousMultiplierToken(document.text);
        const regularizerMismatch = suspiciousRegularizerSubscript(document.text);
        const symbolConflict = document.proseSymbolConflicts?.[0];
        const spellingHint = spellingConflict
          ? ` 两次识别对“${spellingConflict.source}”与“${spellingConflict.alternative}”有分歧，请核对拼写。` : '';
        const hyphenationHint = hyphenatedName
          ? ` 行末专名“${hyphenatedName.source}”已拼接为“${hyphenatedName.alternative}”；请对照截图核对。` : '';
        const primeHint = primeConflict
          ? ` 符号“${primeConflict.source}”也可能是“${primeConflict.alternative}”，请对照原图核对撇号。` : '';
        const referenceHint = referenceConflict
          ? ` 图号或式号“${referenceConflict.source}”也可能是“${referenceConflict.alternative}”，局部复读无法确认。` : '';
        const dimensionHint = dimensionToken
          ? ` “${dimensionToken}”疑似维度数字或字母误识别，请对照截图核对。` : '';
        const multiplierHint = multiplierToken
          ? ` “${multiplierToken}”末尾的字母可能是倍数符号“×”，请对照截图核对。` : '';
        const regularizerHint = regularizerMismatch
          ? ` 正则项中的 λ_${regularizerMismatch.coefficient} 与后面的 ${regularizerMismatch.variable} 下标不同；可能是原文写法，也可能是公式识别错误，请对照截图。` : '';
        const proseGlyphHint = proseGlyphConflict
          ? ` 原文符号“${proseGlyphConflict.source}”与“${proseGlyphConflict.alternative}”的本地读数有分歧；${proseGlyphConflict.verified ? '独立局部复读支持后者，已作为待核对原文。' : '局部复读未能确认，请手动核对。'}确认前不会发送文字。` : '';
        pin.controller = null;
        let destination = '';
        try { destination = settingsForReading(pin).destination; } catch { /* continue through explicit review */ }
        const changed = pin.generation !== generation;
        const mathReview = needsMathReview(document.text);
        const localFormula = ocr.formulaOcr;
        const clippedBottomFormula = localFormula?.clippedBottom === true;
        const formulaIssue = localFormula?.status === 'failed' || (localFormula?.status === 'unavailable' && mathReview);
        const uncertainStarts = Array.isArray(localFormula?.uncertainStarts) ? localFormula.uncertainStarts : [];
        const markedUncertain = localFormula?.uncertain && uncertainStarts.length === localFormula.uncertain;
        const denseFormula = localFormula?.count >= 8 && localFormula?.uncertain >= 4;
        const unrenderableFormula = localFormula?.unrenderable > 0;
        const repairedCaseDelimiter = localFormula?.caseDelimiterRepairs > 0;
        const spacedOperator = document.spacedOperatorUnresolved > 0;
        const formulaNotice = localFormula?.count
          ? `已在本机识别 ${localFormula.count} 处公式${localFormula.uncertain ? `（${localFormula.uncertain} 处需留意${markedUncertain ? '，已在公式预览标出' : ''}）` : ''}。${unrenderableFormula ? `其中 ${localFormula.unrenderable} 处无法排版，保留了 LaTeX 原文；请校正后再翻译。` : ''}${repairedCaseDelimiter ? `已为 ${localFormula.caseDelimiterRepairs} 处分段公式补上仅用于排版的不可见右定界符，请与截图核对。` : ''}${spacedOperator ? '公式中的 e x p 可能是指数函数 exp，但本地读数不足以确认；请对照原图校正。' : ''}${denseFormula ? '这一框公式较密集。先点击标出的公式与截图逐一对照；若字形难辨，再缩小到一两条公式重框。' : '请对照原图核对。'}`
          : formulaIssue ? `${formulaMessage(localFormula.reason) || '本机未能读出公式。'}本次只完成了文字识别，请先对照截图校正。` : '';
        pin.generation = generation;
        update(pin, { sourceText: document.text, destination,
          formulaNotice: `${formulaNotice}${referenceHint}${dimensionHint}${primeHint}${spellingHint}${hyphenationHint}${multiplierHint}${regularizerHint}${proseGlyphHint}`.trim(),
          formulaStatus: localFormula?.count ? 'local' : '', formulaUncertainStarts: uncertainStarts,
          formulaRegions: Array.isArray(document.formulaRegions) ? document.formulaRegions : [],
          formulaSupported: Boolean(recognizeReadingFormulas && formulaRecognitionAvailable(getSettings())),
          phase: ownUiCapture || codeCapture || clippedBottomFormula || clippedProse || leadingTail || unfinishedTail || timesGlyph || cyrillicGlyph || brokenBrackets || brokenMathBraces || missingQuotedCharacter || ambiguousAiAl || nameConflict || proseDisagreement || proseGlyphConflict || spellingConflict || hyphenatedName || primeConflict || referenceConflict || dimensionToken || multiplierToken || regularizerMismatch || symbolConflict || review.required || changed || document.layoutReview || document.rowRecovered || document.proseOrderUnresolved || document.interiorUnresolved || document.edgeRecovered || mathReview || formulaIssue || unrenderableFormula || repairedCaseDelimiter || spacedOperator ? 'review' : 'waiting',
          notice: ownUiCapture ? '选区似乎包含 Slipstream 窗口。请对照截图核对，确认前不会发送文字。'
            : clippedBottomFormula ? `选区底边截断了公式，残缺的一行已略去。请在底部多留白重新框选，并核对保留的公式。${spellingHint}`
            : codeCapture ? `这是代码式或伪代码截图。OCR 可能混淆 l/1、0/O、下划线和括号${codeIdentifier ? `；“${codeIdentifier}”不是合法的函数名，尤其需要核对` : ''}。请对照原图逐行校正后再翻译；放大原文或只框几行可能更易核对。${pixelEdges.length ? `选区${edgeNames[pixelEdge]}也可能截断内容。` : ''}`
            : missingQuotedCharacter ? '引号之间可能漏识别了一个字符。请对照截图核对这一处，再确认翻译。'
            : ambiguousAiAl ? '同一选区出现 AI 和 Al；大写 I 与小写 l 可能被识错。请对照截图核对后再翻译。'
            : nameConflict ? `同一选区出现 ${nameConflict[0]} 和 ${nameConflict[1]} 两种近似专名。请对照截图核对拼写，确认前不会发送文字。`
            : clippedProse === 'right' ? `选区右侧可能截断了正文。请对照截图；如果句尾不完整，重新框选并在右侧多留一点空白。${otherEdgeHint}${layoutHint}${brokenGroupHint}${spellingHint}`
            : clippedProse === 'left' ? `选区左侧可能截断了正文。请对照截图；如果行首不完整，重新框选并在左侧多留一点空白。${otherEdgeHint}${layoutHint}${brokenGroupHint}${spellingHint}`
            : clippedProse === 'top' ? `选区顶部可能截断了正文。请对照截图；如果开头不完整，重新框选并在顶部多留一点空白。${otherEdgeHint}${layoutHint}${brokenGroupHint}${spellingHint}`
            : clippedProse === 'bottom' ? `选区底部可能截断了正文。请对照截图；如果句子不完整，重新框选并在底部多留一点空白。${otherEdgeHint}${layoutHint}${brokenGroupHint}${spellingHint}`
            : leadingTail ? '这段原文似乎从上一句的尾部开始。请对照截图核对开头，必要时从完整句子重新框选。'
            : timesGlyph ? `正文里的“×”后面直接接谓语，可能把字母 x 识成乘号。请对照原图校正，确认前不会发送文字。${unfinishedTail ? '末句也可能还在截图外或下一页。' : ''}`
            : cyrillicGlyph ? `正文中的“${cyrillicGlyph.glyph}”是西里尔字母，形似英文“${cyrillicGlyph.latin}”，可能是识别错误。请对照原图校正，确认前不会发送文字。${unfinishedTail ? '末句也可能还在截图外或下一页。' : ''}`
            : unfinishedTail ? '末句停在一个词或符号后，可能还在截图外或下一页。请对照截图核对，必要时续截。'
            : brokenBrackets ? '方括号可能漏识别，特殊 token 或公式的含义可能失真。请对照截图校正。'
            : brokenMathBraces ? '花括号可能漏识别，集合或公式的含义可能失真。请对照截图校正。'
            : referenceConflict || dimensionToken || primeConflict || spellingConflict
              ? `识别有分歧：${referenceHint}${dimensionHint}${primeHint}${spellingHint}${multiplierHint} 请对照截图核对后再翻译。`
            : hyphenatedName ? hyphenationHint.trim()
            : multiplierToken ? `${multiplierHint.trim()} 确认前不会发送文字。`
            : proseDisagreement ? ocr.proseComparison.glyphRecovered
              ? '两次本地识别对短符号有分歧，局部复读已选择有图像支持的字形。请对照截图核对后再翻译。'
              : ocr.proseComparison.recovered
                ? '两次本地识别对正文有分歧，已选较完整的候选。请对照截图核对后再翻译。'
              : '两次本地识别对正文有分歧。请对照截图核对后再翻译。'
            : symbolConflict ? `字形“${symbolConflict.source}”与“${symbolConflict.alternative}”的识别有分歧，已按同一位置的其他读数改为“${symbolConflict.alternative}”。请对照截图核对，确认前不会发送文字。`
            : unrenderableFormula ? `有 ${localFormula.unrenderable} 处公式暂时无法排版。请对照截图校正 LaTeX，确认前不会发送文字。`
            : repairedCaseDelimiter ? '分段公式缺少排版用的右定界符，已补上不可见定界符。请对照截图核对后再翻译。'
            : document.proseOrderUnresolved ? '公式旁的多行正文识别顺序有分歧，局部复读未能确认。请对照原图逐行核对或重框。'
            : spacedOperator ? '公式中的 e x p 可能是指数函数 exp，但本地读数不足以确认。请对照原图校正后再翻译。'
            : document.rowRecovered ? '正文识别有冲突，已结合原图中的独立读数修复。请对照截图核对文字和顺序。'
            : review.required ? '部分文字识别不够清楚。请对照截图核对，确认前不会发送文字。'
            : document.layoutReview ? '这张截图可能包含并排的图与图注、多栏或表格。请对照截图确认阅读顺序，必要时只框选图注或其中一栏。'
            : document.interiorUnresolved ? '两次本地识别对段落中间的文字有分歧，局部复读仍无法确认。请对照截图补齐文字，或重新框选这一段。'
            : document.interiorRecovered ? '段落中间有漏识别的正文，已在原图局部复读后补齐。请对照截图核对文字和顺序。'
            : document.edgeRecovered ? '截图上边缘的正文已补读。请对照原图核对开头文字。'
            : regularizerMismatch ? regularizerHint.trim()
            : formulaNotice || (mathReview ? '检测到数学符号。请对照原始截图核对符号、上下标和分式。'
              : changed ? '处理服务已经改变，请核对处理位置后继续。' : '') });
        maybeStart(pin);
      }
      return { success: true, pinned: true };
    } catch (error) {
      if (controller.signal.aborted || error?.isCancellation) {
        restoreFocus = !controller.signal.aborted && started === generation;
        if (pin && alive(pin)) close(pin);
        return { success: false, cancelled: true };
      }
      if (pin && alive(pin)) {
        update(pin, { phase: 'error', notice: error.code === 'ocr-initialization-failed'
          ? '本机识字准备没有完成，请再次截图重试。原图仍可在这张卡片中查看。'
          : '文字识别没有完成，请重新框选清晰的一段英文。' });
        return { success: true, pinned: true };
      }
      onError(error.code === 'capture-timeout' ? '框选等待时间较长，已结束本次截图。请按快捷键重新框选。'
        : '截图没有完成，请重试。若仍然失败，可在设置中检查屏幕录制权限。');
      return { success: false, cancelled: true };
    } finally {
      if (file) { try { await fs.unlink(file); } catch { /* temporary cleanup is retried at application exit */ } }
      for (const window of hidden) {
        if (disposed || window.isDestroyed() || (restoreFocus && window === focusedBeforeCapture)) continue;
        window.showInactive();
      }
      if (restoreFocus && !disposed && focusedBeforeCapture && !focusedBeforeCapture.isDestroyed()) {
        focusedBeforeCapture.show();
        focusedBeforeCapture.focus();
      }
      if (selecting === controller) selecting = null;
      showPendingCards();
      if (pin?.controller === controller) pin.controller = null;
      if (captureTasks.get(owner) === task) captureTasks.delete(owner);
      settlement.resolve();
    }
  }

  async function readImage(pin, { configuration, controller = new AbortController(), edgeNotice = pin.imageEdgeNotice, originalInk = false } = {}) {
    if (!alive(pin) || disposed || !readScreenshot) return false;
    const { handwriting } = pin.view;
    try { configuration ||= settingsForReading(pin); } catch {
      update(pin, { phase: 'error', notice: handwriting ? ink.switchNotice : '请先在设置中完成图片试读，再重新框选。' });
      return false;
    }
    if (handwriting && !ink.localDestination(configuration.settings)) return false;
    if (!imageReadingAvailable(configuration.settings)) {
      update(pin, { phase: 'error', notice: '原图与文字已保留，请在设置中启用专业阅读后重试。' }); return false;
    }
    pin.lookupController?.abort(); pin.referenceController?.abort(); pin.lookupSequence += 1;
    pin.lookupCache.clear(); pin.referenceCandidates = []; pin.referenceStatus = '';
    pin.controller = controller; pin.generation = generation;
    pin.imageEdgeNotice = edgeNotice;
    const retained = pin.imageTranscription;
    const transcribedText = pin.imageCorrection ?? (retained && !edgeNotice && retained.generation === generation && retained.image === pin.view.image
      ? retained.text : undefined);
    const transcribedUncertain = pin.imageCorrection === null ? [] : pin.imageUncertain;
    if (transcribedText === undefined) pin.imageTranscription = null;
    const revision = ++pin.revision, requestGeneration = generation, paperId = pin.view.paperId;
    pin.localImageRevision = configuration.settings.activeBackend === 'on_device' && transcribedText === undefined ? revision : null;
    const active = () => alive(pin) && !controller.signal.aborted && pin.revision === revision && generation === requestGeneration;
    // A source shown only because its translation failed is not an accepted reading.
    const clearFallbackSource = pin.sourceFallback ? { sourceText: '' } : {};
    pin.sourceFallback = false;
    let formulaAreas = transcribedText === undefined ? null : pin.view.formulaAreas;
    // A reader's correction takes precedence over a suggested number.
    // Keep the original crops available for comparison.
    if (formulaAreas?.annotation && pin.imageCorrection !== null) {
      const { width, height, boxes } = formulaAreas;
      formulaAreas = { width, height, boxes };
    }
    const draft = Boolean(handwriting && transcribedText === undefined);
    const useFormulaModel = draft && handwriting === 'formula' && !originalInk && Boolean(formulaInkAvailable?.());
    update(pin, { ...clearFallbackSource, phase: transcribedText === undefined ? 'recognizing' : 'translating', imageReading: true, imageSent: true,
      handwritingDraft: draft, handwritingAlternate: null, handwritingComparison: '', canRecheckFormula: false,
      handwritingAvailable: handwritingCards.available(configuration.settings),
      formulaAreas,
      imageTextReady: transcribedText !== undefined,
      captionOnly: transcribedText !== undefined && pin.view.captionOnly === true,
      destination: handwriting ? '手写内容与提问只在这台 Mac 上处理。'
        : transcribedText === undefined ? configuration.destination : pin.imageCorrection === null
        ? `此前：${configuration.destination}本次只发送已识别文字。`
        : `本次只发送校正文字。${readingDestination({ ...configuration.settings, screenshotReadingMode: undefined })}`,
      lookupDestination: '', correctionText: null,
      notice: transcribedText === undefined ? '' : pin.imageCorrection === null ? '已保留识别文字，本次只重试翻译。' : '本次只翻译已确认的校正文字。', lookup: null, lookupStatus: '', lookupNotice: '',
      translation: '', segments: [], formulaNotice: '', formulaStatus: '', explainSupported: !draft });
    const publishResult = result => {
      if (!active()) return;
      pin.imageUncertain = [...(result.uncertain || [])];
      const segment = { id: 0, start: 0, end: result.text.length, source: result.text,
        translation: result.translation, status: 'done', error: '', terms: result.terms || [],
        times: clockReadings(result.text, result.translation),
        termsStatus: result.termsStatus || 'ready', referenceCandidates: pin.view.paperId === paperId ? result.references || [] : [] };
      // Keep long technical findings accessible without burying the passage.
      const detail = pin.imageUncertain.join('\n');
      const short = detail.length <= 32 && !/[\\_$\n{}]/u.test(detail) && /[\u3400-\u9fff]/u.test(detail);
      const hint = short ? '有地方没看清。' + detail : '有些文字或符号没看清，请对照原图核对。';
      update(pin, { sourceText: result.text, translation: result.translation, segments: [segment], phase: 'done',
        captionOnly: result.captionOnly === true,
        formulaStatus: detail || edgeNotice ? 'uncertain' : '', formulaNotice: detail,
        notice: edgeNotice || (detail ? hint : '') });
    };
    try {
      if (draft) {
        const input = { mode: handwriting, image: pin.view.image, settings: configuration.settings, signal: controller.signal };
        const source = await handwritingCards.draft({ ...input, useFormulaModel, onLocalStage: trackLocal(pin, active) });
        if (!active()) return false;
        if (looksLikeOwnReadingUi(source)) throw new Error('handwriting-incomplete');
        const issue = sourceMathNotice(source) || ink.correctionNotice(handwriting, source);
        const compare = !issue && !edgeNotice && handwriting === 'formula' && ink.comparable(source);
        const note = handwriting === 'note';
        const smaller = note && !issue && handwritingCards.canReduce(pin.view.image);
        update(pin, { ...ink.review(source, edgeNotice, issue),
          canRecheckFormula: note && Boolean(formulaInkAvailable?.()),
          handwritingComparison: smaller || (compare && useFormulaModel) ? 'ready' : '' });
        if (compare && !useFormulaModel) {
          const other = await handwritingCards.alternative(source, input);
          if (other && active() && pin.view.handwritingDraft && !looksLikeOwnReadingUi(other) && !sourceMathNotice(other)) {
            update(pin, { handwritingAlternate: other });
          }
        }
        return true;
      }
      const result = await readScreenshot({ image: pin.view.image, settingsSnapshot: configuration.settings, transcribedText, transcribedUncertain,
        onLocalStage: trackLocal(pin, active),
        transcribedCaption: pin.view.captionOnly, transcribedSingleFormula: formulaAreas?.boxes.length === 1,
        withReferences: Boolean(referenceStore && paperId), signal: controller.signal,
        onFormulaAreas: areas => {
          if (active() && pin.view.phase === 'recognizing' && configuration.settings.activeBackend === 'on_device')
            update(pin, { formulaAreas: areas });
        },
        onTranslationStart: () => {
          if (active() && pin.view.phase === 'recognizing') update(pin, { phase: 'translating' });
        },
        onTranscription: (text, scope) => {
          if (!active() || looksLikeOwnReadingUi(text)) return;
          // Edge warnings prevent automatic reuse, but readers may inspect and correct this draft.
          pin.imageTranscription = { text, image: pin.view.image, generation: requestGeneration };
          update(pin, { imageTextReady: pin.imageCorrection !== null || !edgeNotice, phase: 'translating',
            captionOnly: scope?.captionOnly === true });
        }, onPreview: result => {
          if (!active() || edgeNotice || result.uncertain?.length || looksLikeOwnReadingUi(result.text)) return;
          update(pin, { sourceText: result.text, phase: 'translating', segments: [{ id: 0, start: 0,
            end: result.text.length, source: result.text, preview: result.translation, translation: '', status: 'translating', terms: [] }] });
        }, onTranslation: result => {
          if (!looksLikeOwnReadingUi(result.text)) publishResult(result);
        } });
      if (!active()) return false;
      if (looksLikeOwnReadingUi(result.text)) {
        update(pin, { phase: 'error', notice: '这张图包含 Slipstream 自己的界面。请回到原文，再框选要读的英文。' });
        return false;
      }
      publishResult(result); return true;
    } catch (error) {
      if (!active()) return false;
      if (draft) {
        const notice = useFormulaModel ? '增强包未能读出完整公式。原图已保留，可以换原手写包再试。' : ink.failure(error);
        update(pin, { phase: 'error', notice, handwritingComparison: useFormulaModel ? 'fallback' : '' });
        return false;
      }
      // The image was read cleanly and only its translation failed: keep the
      // English readable and selectable instead of leaving an empty card.
      const recognized = !edgeNotice && pin.imageTranscription?.generation === requestGeneration
        && pin.imageTranscription.image === pin.view.image ? pin.imageTranscription.text : '';
      if (recognized) {
        const sourceText = pin.view.sourceText || recognized;
        pin.sourceFallback = !pin.view.sourceText;
        update(pin, { phase: 'partial', sourceText, translation: '', notice: translationFailureNotice(error, configuration),
          segments: [{ id: 0, start: 0, end: sourceText.length, source: sourceText, translation: '', status: 'error',
            error: '这是从截图中识别出的英文原文。可以选中其中的词句查询解释，或点“重试这段文字”。',
            sourceVisible: true, terms: [], termsStatus: 'ready', referenceCandidates: [] }] });
        return false;
      }
      update(pin, { phase: 'error', segments: pin.view.segments.filter(segment => segment.status === 'done'),
        notice: error?.message === 'reading-image-no-text'
        ? '没有读出可靠的文字。请查看原图，或把图注和附近几行说明一起选进来。'
          : error?.message === 'reading-untranslated' ? '没有译成中文，原图已保留。请重试，或缩小选区。'
          : error?.message === 'reading-image-math-mismatch'
            ? '这次译文的公式未通过核对，已停止显示。原图保留在“截图”中，请重试或重新框选。'
            : error?.message === 'reading-symbol-role-mismatch'
              ? '这次结果中的数学含义未通过核对，已停止显示。原图保留在“截图”中，请重试。'
              : error?.message === 'reading-image-invalid-output' || error instanceof SyntaxError
                ? '这张图没有读完整，原图已保留。请重试，或重新框选清晰的一段英文。'
                : configuration.settings.activeBackend === 'on_device' && formulaMessage(error?.message)
                  ? `${formulaMessage(error.message)}原图保留在“截图”中。`
                  : classifyError(error, configuration.settings.activeBackend) });
      return false;
    } finally { if (pin.controller === controller) pin.controller = null; }
  }

  function translationFailureNotice(error, configuration) {
    if (error?.message === 'reading-untranslated') return '没有译成中文。已保留识别文字，可以重试。';
    if (error?.message === 'reading-image-math-mismatch') return '译文中的公式没有通过核对，为避免显示错误的公式，已隐藏译文。';
    if (error?.message === 'reading-symbol-role-mismatch') return '译文把公式符号的含义弄反了，已隐藏译文。';
    if (error?.message === 'reading-image-invalid-output' || error?.message === 'reading-invalid-output'
      || error instanceof SyntaxError) return '这次译文不完整，已隐藏。';
    return classifyError(error, configuration.settings.activeBackend);
  }

  function cancelCapture(owner) {
    const task = captureTasks.get(owner);
    if (!task) return null;
    task.controller.abort();
    return task.settlement.promise;
  }

  ipcMain.handle('reading-pin:action', (event, action, payload) => {
    const pin = pins.get(event.sender.id);
    if (!pin || event.sender !== pin.window.webContents
      || event.senderFrame !== pin.window.webContents.mainFrame
      || event.senderFrame.url !== ENTRY_URL) throw new Error('Untrusted reading card');
    if (action === 'ready') {
      const restored = !pin.ready && Boolean(pin.recoveredAt);
      const firstRender = !pin.ready;
      pin.ready = true;
      if (firstRender && !pin.view.referenceOnly) publishPositions();
      if (pin.pendingShow && pin.windowReady) showPendingCards();
      setImmediate(() => { if (alive(pin)) maybeStart(pin); });
      const snapshot = state(pin);
      if (pin.referenceEdit) snapshot.references.resumeEdit = pin.referenceEdit;
      if (restored) {
        snapshot.rendererRestored = true;
        if (pin.view.lookup) snapshot.resumeLookup = pin.resumeLookup;
      }
      return { state: snapshot };
    }
    if (action === 'close') {
      if (!canDiscard(pin, 'close')) return false;
      close(pin);
      return true;
    }
    if (action === 'reference-edit') {
      if (!pin.view.referenceOnly || pin.referenceSaving) return false;
      const edit = updateReferenceEdit(pin.referenceEdit, payload, pin.view.paperId);
      if (!edit) return false;
      if (!pin.referenceEdit) pin.referenceNotice = '';
      pin.referenceDraft = null;
      pin.referenceEdit = edit;
      return true;
    }
    if (action === 'reference-cancel') {
      if (!pin.view.referenceOnly || !canDiscard(pin, 'cancel')) return false;
      pin.referenceEdit = null;
      pin.referenceDraft = null;
      pin.referenceEditNotice = '';
      return true;
    }
    if (pin.referenceEdit && (action === 'reference-save' || action === 'paper-create')) {
      if (pin.referenceSaving || (action === 'paper-create' && pin.view.paperId)) return false;
      pin.referenceSaving = true;
      return referenceAction(pin, action, payload).finally(() => { pin.referenceSaving = false; });
    }
    if (action === 'show-home') return !selecting && !pin.view.referenceOnly && Boolean(onOpenHome?.());
    if (action === 'next-reader' || action === 'previous-reader') return switchReader(pin, action === 'next-reader' ? 1 : -1);
    if (action === 'read-handwriting') return asHandwriting(pin, payload);
    if (action === 'compare-handwriting') return compareHandwriting(pin, payload);
    if (['prepare-crop', 'apply-crop', 'cancel-crop'].includes(action)) return cropAction(pin, action, payload);
    if (action.startsWith('reference-') || action.startsWith('paper-')) return referenceAction(pin, action, payload);
    if (action === 'library') { yieldToUtility(pin); onOpenLibrary(pin.view.savedCardId); return true; }
    if (action === 'recognize-formulas') {
      if (pin.view.handwriting) return false;
      if (!payload || payload.revision !== pin.revision || payload.sendImage !== true) return false;
      if (payload.text !== undefined && (typeof payload.text !== 'string' || payload.text.length > DEFAULTS.MAX_TEXT_LENGTH)) return false;
      return recognizeFormulas(pin, payload.text);
    }
    if (action === 'save-term') {
      if (pin.view.lookup?.kind === 'clarification') return false;
      if (!saveTermCard || pin.view.lookupStatus !== 'done' || !pin.view.lookup?.meaning || pin.view.saveStatus === 'saving') return false;
      const sequence = pin.lookupSequence;
      const lookup = { ...pin.view.lookup };
      // A label is a suggestion for one occurrence. A manual selection
      // elsewhere may have an entirely different meaning.
      const paragraph = pin.view.segments.find(segment => segment.id === lookup.segmentId);
      const term = !lookup.reference && lookup.originalRange && paragraph?.terms?.find(item =>
        item.quote === lookup.quote && item.start === lookup.originalRange.start && item.end === lookup.originalRange.end);
      const source = lookup.reference ? lookup.referenceSource : pin.view.sourceText;
      const hit = lookup.reference ? referenceOccurrences(source, lookup.quote)[0] : null;
      const input = { term: hit ? source.slice(hit.start, hit.end) : lookup.quote, label: term?.label || '', meaning: lookup.meaning,
        context: lookup.note || '', source, kind: lookup.kind === 'translation' ? 'translation' : 'concept',
        ...(!lookup.reference && lookup.selectionRange ? { selectionRange: lookup.selectionRange } : {}) };
      update(pin, { saveStatus: 'saving' });
      return saveTermCard(input).then((result) => {
        if (alive(pin) && pin.lookupSequence === sequence) {
          update(pin, { saveStatus: 'saved', savedCardId: result.card.id,
            lookupNotice: result.existing ? '这处已有卡片，原来的解释和笔记都已保留。' : '' });
        }
        return true;
      }).catch(error => {
        if (alive(pin) && pin.lookupSequence === sequence) {
          update(pin, error?.message === 'card-not-downloaded'
            ? { saveStatus: 'deferred', lookupNotice: '为免重复保存，请先从卡片盒下载旧卡，再重试。' }
            : error?.message === 'card-status-unavailable'
            ? { saveStatus: 'inaccessible', lookupNotice: '有旧卡暂时无法读取。请到卡片盒检查原文件，再重试保存。' }
            : { saveStatus: 'error', lookupNotice: '卡片未能保存到本地，请重试。' });
        }
        return false;
      });
    }
    if (action === 'collapse') {
      setCollapsed(pin, !pin.view.collapsed);
      return { state: state(pin) };
    }
    if (action === 'fit') {
      if (payload?.entry === true) return fitEntry(pin, payload, screen);
      const note = payload?.note === true;
      const eligible = note ? pin.view.phase === 'review' && pin.view.handwritingDraft
        && pin.view.handwriting === 'note' && pin.fittedNote !== pin.revision : pin.view.phase === 'done';
      if (pin.manuallyResized || pin.view.collapsed || pin.view.lookup || pin.view.lookupNotice || !eligible
        || payload?.revision !== pin.revision || !Number.isFinite(payload.height)) return false;
      if (note) pin.fittedNote = pin.revision;
      const bounds = pin.window.getBounds();
      const display = screen.getDisplayMatching(bounds);
      const area = display.workArea;
      // The compact card can use the window's actual minimum height. The
      // renderer reports layout pixels, native bounds use display points.
      const contentHeight = Math.ceil(payload.height * pin.window.webContents.getZoomFactor());
      const height = Math.min(area.height, 720, Math.max(MIN_READING_HEIGHT, contentHeight));
      // When expansion nudges a card up at the bottom edge, keep its original
      // top for the return trip, unless the reader has since moved the card.
      const previous = pin.readingFit;
      const top = previous && previous.display === display.id && previous.y === bounds.y ? previous.top : bounds.y;
      const y = Math.max(area.y, Math.min(top, area.y + area.height - height));
      pin.readingFit = { display: display.id, top, y };
      if (height !== bounds.height || y !== bounds.y) pin.window.setBounds({ ...bounds, height, y });
      return true;
    }
    if (action === 'copy') {
      if (!['done', 'translating'].includes(pin.view.phase) || !pin.view.translation
        || !pin.view.segments.length || pin.view.segments.some((segment) => segment.status !== 'done')) return false;
      copyText(withEquationNumber(pin.view.translation, pin.view.formulaAreas?.annotation));
      return true;
    }
    if (action === 'review') {
      if (!['done', 'partial', 'error', 'stopped'].includes(pin.view.phase)) return false;
      const source = editableSource(pin);
      if (!source) {
        update(pin, { notice: '尚无可校正的文字，请重新读这张图或重新框选。' }); return false;
      }
      pin.reviewReturn = { phase: pin.view.phase, notice: pin.view.notice, generation,
        destination: pin.view.destination, lookupDestination: pin.view.lookupDestination };
      pin.controller?.abort(); pin.controller = null;
      pin.lookupController?.abort();
      pin.referenceController?.abort();
      pin.lookupSequence += 1; pin.revision += 1;
      pin.referenceStatus = '';
      update(pin, { phase: 'review', correctionText: source, lookup: null, lookupStatus: '', lookupNotice: '', notice: pin.imageEdgeNotice,
        segments: pin.view.segments.map(segment => segment.termsStatus === 'reviewing' ? { ...segment, termsStatus: 'unavailable' } : segment) });
      return { state: state(pin) };
    }
    if (action === 'cancel-review') {
      if (pin.view.phase === 'review' && pin.view.handwritingDraft && !pin.reviewReturn) {
        const source = pin.view.sourceText;
        update(pin, ink.review(source, pin.imageEdgeNotice, sourceMathNotice(source) || ink.correctionNotice(pin.view.handwriting, source)));
        return { state: state(pin) };
      }
      if (pin.view.phase !== 'review' || !pin.reviewReturn) return false;
      const previous = pin.reviewReturn; pin.reviewReturn = null;
      const changed = previous.generation !== generation;
      let destination = previous.destination, lookupDestination = previous.lookupDestination;
      let explainSupported = pin.view.explainSupported;
      if (changed) {
        const hasResult = ['done', 'partial'].includes(previous.phase);
        try {
          const configuration = settingsForReading(pin);
          explainSupported = configuration.settings.activeBackend !== 'free_translate';
          if (hasResult) lookupDestination = lookupDestinationFor(configuration.settings);
          else {
            destination = pin.imageCorrection === null ? configuration.destination
              : `重试只发送校正文字。${readingDestination({ ...configuration.settings, screenshotReadingMode: undefined })}`;
            lookupDestination = '';
          }
        } catch {
          explainSupported = false;
          if (hasResult) lookupDestination = '后续词句查询：请先在设置中完成处理方式配置。';
          else destination = '请先在设置中完成处理方式配置。';
        }
      }
      update(pin, { phase: previous.phase, correctionText: null, destination, lookupDestination, explainSupported,
        notice: changed ? (pin.view.sourceText ? '处理服务已改变；后续操作使用当前设置。' : '处理服务已改变，请重新读这张图。') : previous.notice });
      return { state: state(pin) };
    }
    if (action === 'return-comparison') {
      const back = comparison.current(pin, generation);
      if (!back || payload?.revision !== pin.revision || payload.lookupSequence !== pin.lookupSequence) return false;
      pin.lookupController?.abort();
      pin.lookupSequence += 1;
      pin.comparison = null;
      pin.lookupEvidence = '';
      pin.resumeLookup = back.request;
      // Returning does not attach either answer to a new question. If the
      // reader opts in again, only this restored exchange may be included.
      const lookup = withReplyOption(back.lookup, { ...back.request, revision: pin.revision },
        generation, back.lookup.reply?.local ? 'on_device' : '');
      if (lookup.reply) lookup.reply.enabled = false;
      update(pin, { lookup, lookupStatus: back.lookupStatus, lookupDestination: back.lookupDestination,
        lookupPreview: null, lookupNotice: '', saveStatus: '', savedCardId: null });
      return { state: { ...state(pin), resumeLookup: pin.resumeLookup, returnedComparison: true } };
    }
    if (action === 'dismiss-lookup') {
      pin.resumeLookup = null;
      pin.lookupController?.abort();
      pin.lookupSequence += 1;
      update(pin, { lookup: null, lookupPreview: null, lookupStatus: '', lookupNotice: '' });
      return true;
    }
    if (action === 'lookup') {
      if (pin.view.handwriting && (pin.view.handwritingDraft || !ink.localDestination(getSettings()))) return false;
      if (!payload || typeof payload !== 'object') throw new Error('Invalid reading selection');
      return lookup(pin, payload);
    }
    if (action === 'toggle-top') {
      pin.window.setAlwaysOnTop(!pin.view.topmost, 'floating');
      pin.window.setVisibleOnAllWorkspaces(!pin.view.topmost, { visibleOnFullScreen: true });
      update(pin, { topmost: !pin.view.topmost });
      if (pin.window.isFocused()) levels.arrange(pin.window);
      return { state: state(pin) };
    }
    if (action === 'translate' || action === 'explain') {
      if (!payload || typeof payload !== 'object' || !Number.isSafeInteger(payload.revision)
        || (payload.text !== undefined && (typeof payload.text !== 'string' || payload.text.length > DEFAULTS.MAX_TEXT_LENGTH))) {
        throw new Error('Invalid reading request');
      }
      if (action === 'translate' && pin.view.imageReading && payload.text !== undefined) return confirmImageCorrection(pin, payload);
      if (pin.view.handwriting && (action !== 'translate' || payload.revision !== pin.revision || !payload.retryFailed
        || !['stopped', 'error', 'partial'].includes(pin.view.phase))) return false;
      if (action === 'translate' && payload.retryFailed && pin.view.imageReading
        && payload.revision === pin.revision) void readImage(pin);
      else void processCard(pin, action, payload);
      return true;
    }
    if (action === 'retake') {
      if (pin.view.serviceText) return false;
      if (pin.view.importedImage) {
        // A pasted crop does not grant access to the desktop or to pixels
        // outside the submitted image. Leave it open while choosing another.
        const home = getMainWindow();
        if (!home || home.isDestroyed()) return false;
        yieldToUtility(pin);
        if (home.isMinimized()) home.restore();
        home.show();
        home.focus();
        return true;
      }
      void capture({ handwriting: pin.view.handwriting }).then((result) => { if (result.pinned && alive(pin)) close(pin); });
      return true;
    }
    if (action === 'settings') { yieldToUtility(pin); onOpenSettings(); return true; }
    throw new Error('Unsupported reading action');
  });

  function invalidateProcessing() {
    generation += 1;
    selecting?.abort();
    for (const pin of pins.values()) {
      if (pin.view.referenceOnly) continue;
      pin.imageTranscription = null;
      pin.crop = null;
      if (pin.view.lookup?.kind === 'clarification') {
        delete pin.view.lookup.reply;
        delete pin.view.lookup.previousTurn;
      }
      update(pin, { imageTextReady: false, handwritingAvailable: false, handwritingComparison: '', canRecheckFormula: false, formulaSupported: Boolean(!pin.view.handwriting
        && recognizeReadingFormulas && formulaRecognitionAvailable(getSettings())) });
      pin.lookupController?.abort();
      pin.referenceController?.abort();
      pin.referenceStatus = '';
      pin.lookupSequence += 1;
      pin.lookupCache.clear();
      if (pin.view.imageReading) {
        pin.controller?.abort();
        pin.controller = null;
        // Settings are saved synchronously after invalidation. Do not expose a
        // local-only action until we know the newly selected destination.
        setImmediate(() => {
          if (alive(pin)) update(pin, { handwritingAvailable: handwritingCards.available(getSettings()) });
        });
      }
      if (pin.view.lookupStatus === 'loading') update(pin, { lookupStatus: 'error', lookupPreview: null, lookupNotice: '处理服务已改变，请重试这一处。' });
      if (pin.view.phase === 'done' || pin.view.phase === 'partial') {
        // Settings are persisted synchronously after invalidation. Refresh the
        // visible destination then, but only an explicit lookup sends content.
        const sourceRevision = pin.revision;
        setImmediate(() => {
          if (!alive(pin) || (pin.revision !== sourceRevision && !pin.view.lookupDestination)) return;
          try {
            const configuration = settingsForReading(pin);
            update(pin, { lookupDestination: lookupDestinationFor(configuration.settings),
              explainSupported: configuration.settings.activeBackend !== 'free_translate' });
          } catch { update(pin, { lookupDestination: pin.view.handwriting ? ink.switchNotice
            : '后续词句查询：请先在设置中完成处理方式配置。', explainSupported: false }); }
        });
      }
      if (pin.view.phase === 'ocr' || pin.view.phase === 'done' || pin.view.phase === 'partial') continue;
      pin.controller?.abort();
      pin.controller = null;
      pin.revision += 1;
      const needsImageRetry = pin.view.imageReading && !pin.view.sourceText && !pin.reviewReturn;
      const phase = needsImageRetry ? 'error' : 'review';
      update(pin, { phase, notice: needsImageRetry
        ? '处理服务已改变，请重新读这张图。'
        : imageCorrectionNotice(pin, '处理服务已经改变；继续前请重新核对处理位置。') });
      setImmediate(() => {
        if (!alive(pin) || pin.view.phase !== phase) return;
        let destination = '';
        try {
          const configuration = settingsForReading(pin);
          destination = pin.reviewReturn && pin.view.imageReading
            ? imageReadingAvailable(configuration.settings)
              ? `确认后只发送校正文字。${readingDestination({ ...configuration.settings, screenshotReadingMode: undefined })}`
              : '当前尚未启用专业阅读；校正文字已保留，暂不发送。'
            : pin.view.serviceText ? textDestination(configuration.settings) : configuration.destination;
        } catch { destination = pin.view.handwriting ? ink.switchNotice : '请先在设置中完成处理方式配置；校正文字已保留，暂不发送。'; }
        pin.generation = generation;
        update(pin, { destination });
      });
    }
  }

  function clear() {
    generation += 1;
    selecting?.abort();
    for (const task of captureTasks.values()) task.controller.abort();
    for (const pin of [...pins.values()]) close(pin);
  }
  return { capture, cancelCapture, openText, openImage, openReferences, invalidateProcessing, clear,
    confirmQuit: () => [...pins.values()].every(pin => canDiscard(pin, 'quit')),
    showLatest: () => showReader([...recent].at(-1)),
    arrange: levels.arrange,
    get readerCount() { return recent.size; },
    openSelection: text => openText(text, true),
    dispose() { disposed = true; referenceReader.dispose(); clear(); ipcMain.removeHandler('reading-pin:action'); },
  };
}

module.exports = { createReadingPins, cardBounds, readingDestination, looksLikeClippedProse, looksLikeCodeCapture,
  looksLikeUnfinishedTail, suspiciousTimesGlyph, suspiciousCyrillicGlyph,
  suspiciousDimensionToken, ambiguousMultiplierToken, suspiciousRegularizerSubscript };
