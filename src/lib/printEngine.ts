// Unified print layout & pagination engine.
// Provides shared CSS for print-page sizing, headers/footers, and break-aware
// table row pagination. Used by all printable documents across the app.

export type PrintFormat = 'a4' | 'receipt';

export interface PrintOptions {
  format?: PrintFormat;
  /** Title shown in the browser tab and PDF metadata. */
  title?: string;
  /** Extra <style> content appended after the base pagination CSS. */
  extraStyle?: string;
  /** If true, suppresses the screen preview wrapper (pure print doc). */
  printOnly?: boolean;
}

const A4_PAGE_CSS = `
  @page {
    size: A4;
    margin: 14mm 12mm 16mm 12mm;
  }
  @media print {
    html, body {
      background: #fff !important;
      width: auto;
      margin: 0;
      padding: 0;
    }
    .doc-screen-only { display: none !important; }
    .doc-page {
      box-shadow: none !important;
      margin: 0 !important;
      width: auto !important;
      min-height: auto !important;
      border: none !important;
      border-radius: 0 !important;
      page-break-after: always;
      break-after: page;
    }
    .doc-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    /* Keep table headers and totals together — avoid breaking inside */
    tr, .doc-row {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    .doc-section {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .doc-break-before {
      page-break-before: always;
      break-before: page;
    }
    .doc-break-after {
      page-break-after: always;
      break-after: page;
    }
  }
`;

const RECEIPT_PAGE_CSS = `
  @page {
    size: 80mm 200mm;
    margin: 0;
  }
  @media print {
    html, body {
      background: #fff !important;
      width: 80mm;
      margin: 0;
      padding: 0;
    }
    .doc-screen-only { display: none !important; }
    tr, .doc-row {
      page-break-inside: avoid;
      break-inside: avoid;
    }
  }
`;

const SCREEN_WRAPPER_CSS = `
  @media screen {
    html { background: #ffffff; min-height: 100vh; }
    body {
      background: #ffffff;
      margin: 0;
      padding: 20px 0;
      font-family: 'Plus Jakarta Sans', -apple-system, 'Segoe UI', system-ui, sans-serif;
    }
    .doc-page {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 4px;
      margin: 0 auto 24px;
      max-width: 100%;
    }
    .doc-page.a4 {
      width: 210mm;
      min-height: 297mm;
      padding: 14mm 12mm 16mm 12mm;
    }
    .doc-page.receipt {
      width: 80mm;
      padding: 6mm 5mm 12mm;
    }
    .doc-screen-only {
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 100;
      display: flex;
      gap: 8px;
    }
    .doc-screen-only button {
      padding: 10px 20px;
      border: none;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity .15s;
    }
    .doc-screen-only button:hover { opacity: .85; }
    .doc-screen-only .doc-btn-print {
      background: #2563eb;
      color: #fff;
    }
    .doc-screen-only .doc-btn-close {
      background: #e5e7eb;
      color: #374151;
    }
  }
`;

const PRINT_ONLY_SCREEN_CSS = `
  @media screen {
    html, body {
      background: #ffffff !important;
      margin: 0;
      padding: 0;
      font-family: 'Plus Jakarta Sans', -apple-system, 'Segoe UI', system-ui, sans-serif;
    }
    .doc-page {
      background: #ffffff !important;
      box-shadow: none !important;
      border: none !important;
      border-radius: 0 !important;
      margin: 0 !important;
      max-width: 100%;
    }
    .doc-page.a4 {
      width: 210mm;
      padding: 10mm 10mm 12mm 10mm;
    }
    .doc-page.receipt:not(.pos80-sheet) {
      width: 80mm;
      padding: 4mm 4mm 8mm;
    }
  }
`;

/**
 * Returns the base pagination CSS for the given format, plus the screen
 * preview wrapper styles. This is the single source of truth for print CSS.
 */
export function getPrintCss(format: PrintFormat, printOnly = false): string {
  const pageCss = format === 'receipt' ? RECEIPT_PAGE_CSS : A4_PAGE_CSS;
  return pageCss + (printOnly ? PRINT_ONLY_SCREEN_CSS : SCREEN_WRAPPER_CSS);
}

/**
 * Wraps a body HTML fragment into a full `<!DOCTYPE html>` document with the
 * shared pagination CSS injected. If the caller passes an already-complete
 * document (starts with `<!DOCTYPE` or `<html`), the CSS is injected into the
 * existing `<head>` instead.
 */
export function wrapDocument(bodyHtml: string, opts: PrintOptions = {}): string {
  const format = opts.format ?? 'a4';
  const baseCss = getPrintCss(format, Boolean(opts.printOnly));
  const extra = opts.extraStyle ?? '';
  const title = opts.title ?? 'Document';
  const fullCss = baseCss + '\n' + extra;

  const trimmed = bodyHtml.trimStart();
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
    // Already a full document — inject CSS before </head> or after <head>
    if (/<\/head>/i.test(bodyHtml)) {
      return bodyHtml.replace(/<\/head>/i, `<style>\n${fullCss}\n</style>\n</head>`);
    }
    if (/<head[^>]*>/i.test(bodyHtml)) {
      return bodyHtml.replace(/<head([^>]*)>/i, `<head$1>\n<style>\n${fullCss}\n</style>`);
    }
    // No <head> — inject after <html>
    return bodyHtml.replace(/<html([^>]*)>/i, `<html$1>\n<head>\n<meta charset="UTF-8">\n<title>${title}</title>\n<style>\n${fullCss}\n</style>\n</head>`);
  }

  // Fragment — wrap it
  const screenBtns = opts.printOnly ? '' : `
  <div class="doc-screen-only">
    <button class="doc-btn-print" onclick="window.print()">Imprimer / PDF</button>
    <button class="doc-btn-close" onclick="window.close()">Fermer</button>
  </div>`;

  return `<!DOCTYPE html>
<html lang="fr"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<style>
${fullCss}
</style>
</head>
<body>
${screenBtns}
<div class="doc-page ${format}">
${bodyHtml}
</div>
</body></html>`;
}

const DIRECT_PRINT_ROOT_ID = 'stocklite-direct-print-root';
const DIRECT_PRINT_STYLE_ID = 'stocklite-direct-print-style';

let activePrintCleanup: (() => void) | null = null;

/** Find the matching closing brace index for an opening '{' at `openIndex`. */
function findMatchingBrace(css: string, openIndex: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = openIndex; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return css.length - 1;
}

/**
 * Processes top-level CSS at-rules matching `headerRegex`.
 * - 'strip': removes matching blocks.
 * - 'unwrap': replaces matching blocks with their inner CSS rules.
 * - 'extract': removes matching blocks and collects them.
 */
function processAtRuleBlocks(
  css: string,
  headerRegex: RegExp,
  mode: 'strip' | 'unwrap' | 'extract',
): { css: string; extracted: string[] } {
  const extracted: string[] = [];
  let result = '';
  let cursor = 0;

  while (cursor < css.length) {
    headerRegex.lastIndex = cursor;
    const match = headerRegex.exec(css);
    if (!match) {
      result += css.slice(cursor);
      break;
    }
    const startIdx = match.index;
    const openBraceIdx = css.indexOf('{', startIdx);
    if (openBraceIdx === -1) {
      result += css.slice(cursor);
      break;
    }
    const closeBraceIdx = findMatchingBrace(css, openBraceIdx);
    result += css.slice(cursor, startIdx);
    const fullBlock = css.slice(startIdx, closeBraceIdx + 1);
    const innerContent = css.slice(openBraceIdx + 1, closeBraceIdx);

    if (mode === 'unwrap') {
      result += '\n' + innerContent + '\n';
    } else if (mode === 'extract') {
      extracted.push(fullBlock);
    }
    cursor = closeBraceIdx + 1;
  }

  return { css: result, extracted };
}

/** Split a CSS selector list by top-level commas (ignoring commas inside () or []). */
function splitSelectors(selectorList: string): string[] {
  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

/** Scopes CSS rules inside `rootSelector` so print styles apply exclusively to the print container. */
function scopePrintCss(css: string, rootSelector: string): string {
  let out = '';
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++;
    if (i >= len) break;

    if (css[i] === '@') {
      const nextBrace = css.indexOf('{', i);
      const nextSemi = css.indexOf(';', i);
      if (nextSemi !== -1 && (nextBrace === -1 || nextSemi < nextBrace)) {
        out += css.slice(i, nextSemi + 1) + '\n';
        i = nextSemi + 1;
        continue;
      }
      if (nextBrace !== -1) {
        const closeBrace = findMatchingBrace(css, nextBrace);
        out += css.slice(i, closeBrace + 1) + '\n';
        i = closeBrace + 1;
        continue;
      }
      break;
    }

    const openBrace = css.indexOf('{', i);
    if (openBrace === -1) break;
    const closeBrace = findMatchingBrace(css, openBrace);
    const selectorText = css.slice(i, openBrace).trim();
    const declarations = css.slice(openBrace + 1, closeBrace);

    if (selectorText) {
      const scopedSet = new Set<string>();
      for (const rawSel of splitSelectors(selectorText)) {
        const sel = rawSel.trim();
        if (!sel) continue;
        if (/^(html|body|:root)$/i.test(sel)) {
          scopedSet.add(rootSelector);
        } else if (sel === '*') {
          scopedSet.add(`${rootSelector} *`);
        } else if (/^(html|body)\s+/i.test(sel)) {
          scopedSet.add(`${rootSelector} ${sel.replace(/^(html|body)\s+/i, '')}`);
        } else if (/^(html|body)([.:#\[])/i.test(sel)) {
          scopedSet.add(`${rootSelector}${sel.replace(/^(html|body)/i, '')}`);
        } else {
          scopedSet.add(`${rootSelector} ${sel}`);
        }
      }
      if (scopedSet.size > 0) {
        out += `${Array.from(scopedSet).join(', ')} {${declarations}}\n`;
      }
    }

    i = closeBrace + 1;
  }

  return out;
}

/**
 * Triggers direct browser printing for a wrapped HTML document.
 */
export function printDocument(bodyHtml: string, opts: PrintOptions = {}): void {
  const fullHtml = wrapDocument(bodyHtml, { ...opts, printOnly: true });
  printInIframe(fullHtml);
}

/**
 * Prints an HTML document directly via the main window (`window.print()`) using
 * a temporary `@media print` container (`#stocklite-direct-print-root`).
 * Avoids nested iframe print suppression and popup blockers while preserving
 * pure-white print output and synchronous user gesture activation.
 */
export function printInIframe(html: string): void {
  void printInIframeAsync(html);
}

/**
 * Same as `printInIframe`, but returns a Promise that resolves once the browser
 * print job completes (`afterprint`), allowing sequential dispatch of multiple
 * 80mm station tickets to their respective printers.
 */
export function printInIframeAsync(html: string): Promise<void> {
  return new Promise<void>(resolve => {
    // Clean up any previous print container before starting a new print job
    if (activePrintCleanup) {
      activePrintCleanup();
    }

    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const docTitle = parsed.title?.trim() || '';
    const rawCss = Array.from(parsed.querySelectorAll('style'))
      .map(el => el.textContent ?? '')
      .join('\n');

    const isPos80Sheet = Boolean(parsed.querySelector('.pos80-sheet'));
    const isReceipt =
      isPos80Sheet || /80mm/i.test(rawCss) || Boolean(parsed.querySelector('.doc-page.receipt'));

    // Remove style, script, and screen-only controls from body before cloning into print root
    parsed.body.querySelectorAll('style, script, .doc-screen-only').forEach(el => el.remove());
    const bodyHtml = parsed.body.innerHTML;

    // Prepare print-only CSS: drop comments & @media screen, unwrap @media print, extract @page
    let cleanedCss = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
    cleanedCss = processAtRuleBlocks(cleanedCss, /@media\s+screen\b[^{]*/gi, 'strip').css;
    cleanedCss = processAtRuleBlocks(cleanedCss, /@media\s+print\b[^{]*/gi, 'unwrap').css;
    const pageExtraction = processAtRuleBlocks(cleanedCss, /@page\b[^{]*/gi, 'extract');
    cleanedCss = pageExtraction.css;

    const extractedPageRule =
      pageExtraction.extracted.length > 0
        ? pageExtraction.extracted[pageExtraction.extracted.length - 1]
        : '';

    const defaultPageRule = isReceipt
      ? '@page { size: 80mm 200mm; margin: 0; }'
      : extractedPageRule || '@page { size: A4; margin: 14mm 12mm 16mm 12mm; }';

    const scopedDocCss = scopePrintCss(cleanedCss, `#${DIRECT_PRINT_ROOT_ID}`);
    const receiptRootPadding = isPos80Sheet ? '0' : '2mm 4mm 5mm';

    const buildPrintStyle = (resolvedPageRule: string): string => `
#${DIRECT_PRINT_ROOT_ID} {
  display: none !important;
}
${scopedDocCss}
#${DIRECT_PRINT_ROOT_ID}[data-measuring="true"] {
  display: block !important;
  position: fixed !important;
  left: -9999px !important;
  top: 0 !important;
  width: 80mm !important;
  max-width: 80mm !important;
  margin: 0 !important;
  padding: ${receiptRootPadding} !important;
  background: #ffffff !important;
  box-sizing: border-box !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
#${DIRECT_PRINT_ROOT_ID}[data-measuring="true"] .doc-page.receipt:not(.pos80-sheet) {
  width: 100% !important;
  max-width: 80mm !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  box-shadow: none !important;
}
${resolvedPageRule}
@media print {
  ${resolvedPageRule}
  html, body {
    background: #ffffff !important;
    color: #000000 !important;
    margin: 0 !important;
    padding: 0 !important;
    width: ${isReceipt ? '80mm' : 'auto'} !important;
    max-width: ${isReceipt ? '80mm' : 'none'} !important;
    height: auto !important;
    min-height: 0 !important;
    overflow: visible !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body > *:not(#${DIRECT_PRINT_ROOT_ID}) {
    display: none !important;
    visibility: hidden !important;
  }
  #${DIRECT_PRINT_ROOT_ID} {
    display: block !important;
    visibility: visible !important;
    position: static !important;
    width: ${isReceipt ? '80mm' : '100%'} !important;
    max-width: ${isReceipt ? '80mm' : 'none'} !important;
    margin: 0 !important;
    padding: ${isReceipt ? receiptRootPadding : '0'} !important;
    background: #ffffff !important;
    box-sizing: border-box !important;
  }
  #${DIRECT_PRINT_ROOT_ID} .doc-page.receipt:not(.pos80-sheet) {
    width: 100% !important;
    max-width: 80mm !important;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    box-shadow: none !important;
  }
  #${DIRECT_PRINT_ROOT_ID} * {
    visibility: visible !important;
  }
  #${DIRECT_PRINT_ROOT_ID} .doc-screen-only {
    display: none !important;
  }
}
`;

    const styleEl = document.createElement('style');
    styleEl.id = DIRECT_PRINT_STYLE_ID;
    styleEl.textContent = buildPrintStyle(defaultPageRule);

    const rootEl = document.createElement('div');
    rootEl.id = DIRECT_PRINT_ROOT_ID;
    rootEl.setAttribute('aria-hidden', 'true');
    rootEl.innerHTML = bodyHtml;

    const previousTitle = document.title;
    document.head.appendChild(styleEl);
    document.body.appendChild(rootEl);
    if (docTitle) {
      document.title = docTitle;
    }

    const applyExactReceiptPageSize = () => {
      if (!isReceipt) return;
      rootEl.setAttribute('data-measuring', 'true');
      const measuredPx = Math.max(
        rootEl.scrollHeight,
        Math.ceil(rootEl.getBoundingClientRect().height),
      );
      rootEl.removeAttribute('data-measuring');
      // CSS Paged Media requires two explicit lengths (`80mm <height>mm`); `80mm auto` is discarded by Chromium.
      const heightMm = Math.max(80, Math.min(2000, Math.ceil((measuredPx * 25.4) / 96) + 12));
      styleEl.textContent = buildPrintStyle(`@page { size: 80mm ${heightMm}mm; margin: 0; }`);
    };

    let cleaned = false;
    let resolved = false;
    let fallbackTimer: number | null = null;

    const finish = (delayMs = 0) => {
      if (resolved) return;
      resolved = true;
      if (delayMs > 0) {
        window.setTimeout(resolve, delayMs);
      } else {
        resolve();
      }
    };

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      window.removeEventListener('afterprint', onAfterPrint);
      styleEl.remove();
      rootEl.remove();
      if (docTitle && document.title === docTitle) {
        document.title = previousTitle;
      }
      if (activePrintCleanup === cleanup) {
        activePrintCleanup = null;
      }
      finish(0);
    };

    const onAfterPrint = () => {
      if (!cleaned) {
        cleaned = true;
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        window.removeEventListener('afterprint', onAfterPrint);
        styleEl.remove();
        rootEl.remove();
        if (docTitle && document.title === docTitle) {
          document.title = previousTitle;
        }
        if (activePrintCleanup === cleanup) {
          activePrintCleanup = null;
        }
      }
      finish(250);
    };

    activePrintCleanup = cleanup;
    window.addEventListener('afterprint', onAfterPrint, { once: true });

    const executePrint = () => {
      applyExactReceiptPageSize();
      // Force style/layout flush before invoking the native browser print dialog
      void rootEl.offsetHeight;
      try {
        window.focus();
        window.print();
      } catch {
        cleanup();
        return;
      }
      // Generous fallback cleanup in case afterprint does not fire
      fallbackTimer = window.setTimeout(cleanup, 60000);
    };

    const pendingImages = Array.from(rootEl.querySelectorAll('img')).filter(img => !img.complete);
    if (pendingImages.length === 0) {
      executePrint();
    } else {
      let triggered = false;
      const triggerOnce = () => {
        if (triggered) return;
        triggered = true;
        executePrint();
      };
      let remaining = pendingImages.length;
      const onDone = () => {
        remaining--;
        if (remaining <= 0) triggerOnce();
      };
      for (const img of pendingImages) {
        img.addEventListener('load', onDone, { once: true });
        img.addEventListener('error', onDone, { once: true });
      }
      window.setTimeout(triggerOnce, 400);
    }
  });
}

/**
 * CSS class constants for use in document HTML.
 */
export const BREAK = {
  row: 'doc-row',
  section: 'doc-section',
  breakBefore: 'doc-break-before',
  breakAfter: 'doc-break-after',
  screenOnly: 'doc-screen-only',
  page: 'doc-page',
} as const;
