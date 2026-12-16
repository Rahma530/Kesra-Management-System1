import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ArabicFontBundle, EmbeddedImageAsset, buildReportDoc } from './pdfExport';
import { extractLinks, reattachLinks } from './textLinks';

// Ported from scripts/checkPdfLinkAnnotations.ts and scripts/checkPdfEmbeddedImages.ts, as part of
// the project's testing-strategy plan. These build a REAL PDF via the actual exported
// buildReportDoc (with real Noto Naskh Arabic font files read off disk, the same files the app
// ships) and inspect the raw PDF bytes for /Subtype /Link and /Subtype /Image annotation/object
// markers, rather than mocking jsPDF — the same render-and-inspect approach the original scripts
// used. This exercises buildReportDoc's link-drawing and image-embedding logic directly, which was
// previously the single largest source of untested statements in src/lib/pdfExport.ts (269
// statements, only ~29% covered).

function loadFontBundle(): ArabicFontBundle {
  const normal = fs.readFileSync('public/fonts/NotoNaskhArabic-Regular.ttf').toString('base64');
  const bold = fs.readFileSync('public/fonts/NotoNaskhArabic-Bold.ttf').toString('base64');
  return { name: 'NotoNaskhArabic', normal, bold };
}

function countMatches(pdfBytes: Uint8Array, pattern: RegExp): number {
  // jsPDF emits plain, uncompressed PDF object streams for annotation/XObject dictionaries (never
  // inside a /FlateDecode content stream), so a literal substring count from the raw bytes is a
  // reliable, dependency-free way to count them.
  const matches = Buffer.from(pdfBytes).toString('latin1').match(pattern);
  return matches ? matches.length : 0;
}

const fontBundle = loadFontBundle();

describe('buildReportDoc — link annotations', () => {
  const LONG_GOOGLE_DOC_URL =
    'https://docs.google.com/document/d/1AbCDeFGhIJKlmNOPqrSTUvWXyz0123456789-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz/edit?usp=sharing';
  const LONG_GOOGLE_SHEET_URL =
    'https://docs.google.com/spreadsheets/d/1zyxWVUtsrqpONMLkjiHGFedCBA9876543210-ZYXWVUTSRQPONMLKJIHGFEDCBA/edit#gid=0';

  it('a long paragraph link and a long bullet link each produce exactly one /Subtype /Link annotation (short fixed label, never wrapped)', () => {
    const doc = buildReportDoc(fontBundle, {
      filename: 'test.pdf',
      title: 'عميل تجريبي',
      subtitle: 'من 2026-10-01 إلى 2026-10-18',
      paragraphs: [
        {
          heading: 'Final Report',
          body: `راجع ملف الحملة على الرابط ${LONG_GOOGLE_DOC_URL} ثم أرسل ملاحظاتك.`,
        },
      ],
      bulletLists: [
        {
          heading: 'Evidence',
          items: [`تم رفع تقرير الأداء هنا: ${LONG_GOOGLE_SHEET_URL}`, 'بند عادي بلا أي رابط.'],
        },
      ],
    });
    const pdfBytes = new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
    // 2 links total (one from the paragraph body, one from the first bullet item — the second
    // bullet has no link and must not add one). Each link contributes exactly one annotation
    // (short fixed label like "View attachment" never wraps to a second sub-line), never one per
    // wrapped sub-line of the raw printed URL.
    expect(countMatches(pdfBytes, /\/Subtype\s*\/Link/g)).toBe(2);
  });
});

describe('extractLinks / reattachLinks round-trip', () => {
  it('pulls out exactly the one URL present and strips it from the clean text', () => {
    const original = 'أنهى سارة رفع الملف هنا https://docs.google.com/document/d/abc123/edit وأغلقت المهمة.';
    const { cleanText, links } = extractLinks(original);
    expect(links).toEqual(['https://docs.google.com/document/d/abc123/edit']);
    expect(cleanText.includes('https://')).toBe(false);
  });

  it('brings the original link back unchanged even after the clean text is completely rewritten', () => {
    const original = 'أنهى سارة رفع الملف هنا https://docs.google.com/document/d/abc123/edit وأغلقت المهمة.';
    const { links } = extractLinks(original);
    const rephrasedCleanText = 'قامت سارة بتحميل الملف وأتمّت إغلاق المهمة بنجاح.';
    const finalText = reattachLinks(rephrasedCleanText, links);
    expect(finalText).toContain('https://docs.google.com/document/d/abc123/edit');
    expect(finalText.startsWith(rephrasedCleanText)).toBe(true);
  });

  it('is a no-op (no links field, no stray line) for text with no link at all', () => {
    const { cleanText, links } = extractLinks('نص عادي بلا أي رابط إطلاقاً.');
    expect(links).toEqual([]);
    expect(reattachLinks(cleanText, links)).toBe(cleanText);
  });
});

describe('buildReportDoc — embedded images', () => {
  // A real, valid, minimal 1x1 transparent PNG — jsPDF decodes the actual bytes (to confirm it's a
  // real PNG) even though the asset's own widthPx/heightPx (not re-derived from these bytes) are
  // what buildReportDoc actually draws at, matching the real pipeline.
  const ONE_PX_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const IMAGE_URL = 'https://example-storage.test/task-attachments/abc/photo.jpg';
  const NON_IMAGE_URL = 'https://example-storage.test/task-attachments/abc/notes.pdf';

  it('a link resolved to an embeddable image gets a real embedded image object AND keeps its clickable link line', () => {
    const asset: EmbeddedImageAsset = { format: 'PNG', dataUrl: ONE_PX_PNG, widthPx: 1000, heightPx: 500 };
    const doc = buildReportDoc(
      fontBundle,
      {
        filename: 'test.pdf',
        title: 'عميل تجريبي',
        paragraphs: [{ heading: 'Work logs (primary source)', body: `Sara: رفعت التصميم ${IMAGE_URL}` }],
      },
      new Map([[IMAGE_URL, asset]])
    );
    const pdfBytes = new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
    expect(countMatches(pdfBytes, /\/Subtype\s*\/Image/g)).toBeGreaterThanOrEqual(1);
    expect(countMatches(pdfBytes, /\/Subtype\s*\/Link/g)).toBeGreaterThanOrEqual(1);
  });

  it('a link with no resolved image asset (or no imageAssets map at all) renders exactly as a plain link, never an embedded image', () => {
    const doc = buildReportDoc(fontBundle, {
      filename: 'test.pdf',
      title: 'عميل تجريبي',
      paragraphs: [{ heading: 'Work logs (primary source)', body: `Sara: رفعت الملف ${NON_IMAGE_URL}` }],
    }); // no imageAssets argument at all
    const pdfBytes = new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
    expect(countMatches(pdfBytes, /\/Subtype\s*\/Image/g)).toBe(0);
    expect(countMatches(pdfBytes, /\/Subtype\s*\/Link/g)).toBeGreaterThanOrEqual(1);
  });
});
