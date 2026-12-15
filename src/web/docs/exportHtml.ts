/**
 * Exports of a document from the browser: a self-contained HTML file, a PDF through the browser's print dialog,
 * rich text on the clipboard for pasting into wikis, and Markdown with its diagram files.
 *
 * Whatever a caller passes is rendered once, statically (embeds drop their interactive parts), into a hidden
 * light-themed column of the document width inside this page, so it reads the live store like the document
 * on screen does. The HTML file carries only the CSS rules that match its markup, collected from the app's
 * stylesheets at export time, and the fonts as data, so it opens anywhere without ArchWeave running.
 */
import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { toPng } from 'html-to-image';
import { strToU8, zipSync } from 'fflate';
import plexSansUrl from '@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2?url';
import plexMonoUrl from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2?url';
import { inlineSvgPaint, plainColor } from '../lib/exportPaint.ts';
import { DOC_COLUMN, StaticRender } from './embeds/EmbedView.tsx';

/** The class of the column a document is rendered into, here and in the exported file, so its CSS matches both. */
const COLUMN_CLASS = 'doc-export';

async function withRendered<T>(node: ReactNode, use: (column: HTMLElement) => T | Promise<T>): Promise<T> {
  const column = document.createElement('div');
  column.className = COLUMN_CLASS;
  column.dataset.theme = 'light';
  column.setAttribute('aria-hidden', 'true');
  column.style.cssText = `position:fixed;left:-30000px;top:0;width:${DOC_COLUMN}px;background:#fff`;
  document.body.appendChild(column);
  const root = createRoot(column);
  try {
    flushSync(() => root.render(createElement(StaticRender.Provider, { value: true }, node)));
    return await use(column);
  } finally {
    root.unmount();
    column.remove();
  }
}

// ─── HTML file ──────────────────────────────────────────────────────────────

/** A complete HTML document of the node: no scripts, no requests, light theme, print rules. */
export async function renderStaticHtml(node: ReactNode, { title }: { title: string }): Promise<string> {
  const markup = await withRendered(node, (column) => column.innerHTML);
  const body = `<body><main class="${COLUMN_CLASS}">${markup}</main></body>`;
  const probe = new DOMParser().parseFromString(`<!doctype html><html data-theme="light"><head></head>${body}</html>`, 'text/html');
  const css = [await fontFaces(), usedRules(probe), PAGE_CSS].join('\n');
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${css}</style>
</head>
${body}
</html>
`;
}

/**
 * After the app's own rules: the page scrolls (the app's body does not), a readable column, and paper rules.
 * Wide drawings fit the column on paper (as rendered); on screen they shrink only so far that their text stays
 * readable, then scroll sideways: a diagram to 60% as in the app, a sequence (smaller text) to 80%.
 */
const PAGE_CSS = `
html,body{height:auto;overflow:visible}
body{background:var(--surface);margin:0}
.${COLUMN_CLASS}{max-width:${DOC_COLUMN + 48}px;margin:0 auto;padding:48px 24px 72px}
@media screen{
  .${COLUMN_CLASS} .embed-sequence .seq{zoom:max(var(--fit,1),.8)!important}
  .${COLUMN_CLASS} .embed-diagram.is-still{overflow-x:auto}
  .${COLUMN_CLASS} .embed-diagram.is-still svg{width:max(min(100%,var(--w)),calc(var(--w)*.6))}
}
@page{margin:14mm 12mm}
@media print{
  body{background:#fff}
  .${COLUMN_CLASS}{padding:0;zoom:.9}
  .page-head,.page-static-embed,blockquote,pre,tr,img,svg{break-inside:avoid}
  .page-head,.page-static-block:has(> :is(h1,h2,h3,h4,h5,h6):last-child){break-after:avoid}
  p,li{orphans:3;widows:3}
  .page-prose,.embed-cap{print-color-adjust:exact}
  thead{display:table-header-group}
  h1,h2,h3,h4,h5,h6{break-after:avoid}
}`;

/** Pseudo-classes and pseudo-elements left out when asking whether a selector matches the markup. */
const DYNAMIC = /::?(?:hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder|selection|marker|-webkit-[\w-]+|-moz-[\w-]+)/g;

/** The app's style rules whose selectors match something in the document, inside the at-rules that hold them. */
function usedRules(doc: Document): string {
  const matches = (selectors: string) =>
    splitSelectors(selectors).some((selector) => {
      try {
        return !!doc.querySelector(selector.replace(DYNAMIC, '').trim() || '*');
      } catch {
        return false;
      }
    });
  const walk = (rules: CSSRuleList): string[] => {
    const out: string[] = [];
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        if (matches(rule.selectorText)) out.push(rule.cssText);
      } else if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule || (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule)) {
        const inner = walk(rule.cssRules);
        if (inner.length) out.push(`${rule.cssText.slice(0, rule.cssText.indexOf('{'))}{${inner.join('\n')}}`);
      }
      // Font faces point at the app's server and are replaced by embedded fonts; nothing in an export animates.
    }
    return out;
  };
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      out.push(...walk(sheet.cssRules));
    } catch {
      /* a stylesheet from another origin cannot be read */
    }
  }
  return out.join('\n');
}

/** Splits a selector list at its top-level commas, leaving those inside :is(), :not() and :has() alone. */
function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

let fonts: Promise<string> | undefined;

/** IBM Plex Sans (variable, Latin) and Plex Mono as data, about 80 kB; without them the file falls back to system fonts. */
function fontFaces(): Promise<string> {
  const face = async (family: string, url: string, weight: string) => {
    const data = await (await fetch(url)).arrayBuffer();
    return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${base64(data)}) format('woff2')}`;
  };
  fonts ??= Promise.all([face('IBM Plex Sans Variable', plexSansUrl, '100 700'), face('IBM Plex Mono', plexMonoUrl, '400')])
    .then((faces) => faces.join('\n'))
    .catch(() => ((fonts = undefined), ''));
  return fonts;
}

function base64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Saves a page as `<id>.html`: named by the stable id, which is what links between exported pages point at. */
export function downloadHtml(id: string, html: string): void {
  save(new Blob([html], { type: 'text/html;charset=utf-8' }), `${id}.html`);
}

let printing: HTMLIFrameElement | undefined;

/**
 * Prints an HTML document from a hidden frame, so the human can save it as PDF from the browser's dialog.
 * The frame stays until printing ends (some browsers return from print() before the dialog closes).
 */
export function printHtml(html: string): void {
  printing?.remove();
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0';
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.addEventListener('afterprint', () => frame.remove());
    void win.document.fonts.ready.then(() => {
      win.focus();
      win.print();
    });
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
  printing = frame;
}

// ─── Clipboard ──────────────────────────────────────────────────────────────

/** Computed properties written inline for paste targets, which drop stylesheets. */
const INLINE = [
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'text-align',
  'vertical-align',
  'white-space',
  'border-collapse',
  'border-radius',
  ...['top', 'right', 'bottom', 'left'].flatMap((side) => [`padding-${side}`, `margin-${side}`, `border-${side}-width`, `border-${side}-style`, `border-${side}-color`]),
];

/** Values that are what an unstyled element has anyway; leaving them out keeps the pasted HTML small. */
const RESTING = new Set(['0px', 'none', 'normal', 'start', 'baseline', 'separate', 'rgba(0, 0, 0, 0)', 'transparent']);

/**
 * Puts the node on the clipboard as HTML and as plain text, for pasting into Confluence and similar editors.
 * Diagrams and sequence views (marked `data-raster`) become PNG images, everything else carries inline styles.
 */
export async function copyRichText(node: ReactNode): Promise<void> {
  // The clipboard item is created right away, inside the click, and filled when the content is ready;
  // browsers refuse a clipboard write that comes after a long wait otherwise.
  const content = withRendered(node, async (column) => {
    await document.fonts.ready;
    for (const el of Array.from(column.querySelectorAll<HTMLElement>('[data-raster]'))) {
      const { width, height } = el.getBoundingClientRect();
      inlineSvgPaint(el);
      const img = document.createElement('img');
      img.src = await toPng(el, { pixelRatio: 2, backgroundColor: '#ffffff' });
      img.width = Math.round(width);
      img.height = Math.round(height);
      img.alt = el.closest('figure')?.querySelector('.embed-name')?.textContent ?? '';
      el.replaceWith(img);
    }
    inlineStyles(column);
    return { html: column.innerHTML, text: column.innerText };
  });
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': content.then((c) => new Blob([c.html], { type: 'text/html' })),
      'text/plain': content.then((c) => new Blob([c.text], { type: 'text/plain' })),
    }),
  ]);
}

function inlineStyles(column: HTMLElement) {
  const elements = Array.from(column.querySelectorAll<HTMLElement>('*'));
  const styles = elements.map((el) => {
    const cs = getComputedStyle(el);
    return INLINE.map((prop) => [prop, cs.getPropertyValue(prop)] as const).filter(([prop, value]) => {
      if (!value || RESTING.has(value)) return false;
      const side = /^border-(\w+)-(?:width|color)$/.exec(prop)?.[1];
      return !side || cs.getPropertyValue(`border-${side}-style`) !== 'none';
    });
  });
  elements.forEach((el, i) => {
    el.setAttribute('style', styles[i]!.map(([prop, value]) => `${prop}:${prop.endsWith('color') ? plainColor(value) : value}`).join(';'));
    el.removeAttribute('class');
  });
  // Line icons are inline SVG, which paste targets drop or show as boxes.
  for (const svg of Array.from(column.querySelectorAll('svg'))) svg.remove();
}

// ─── Markdown ───────────────────────────────────────────────────────────────

/**
 * A plain `<id>.md` file, or with assets (diagram files from `embedMarkdown`) a zip of the document and its `assets/`.
 * Named by the page id, like the links between exported pages.
 */
export function downloadMarkdown(id: string, markdown: string, assets: Record<string, string>): void {
  const base = id;
  if (!Object.keys(assets).length) return save(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), `${base}.md`);
  const files: Record<string, Uint8Array> = { [`${base}.md`]: strToU8(markdown) };
  for (const [path, content] of Object.entries(assets)) files[path] = strToU8(content);
  save(new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${base}.zip`);
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
