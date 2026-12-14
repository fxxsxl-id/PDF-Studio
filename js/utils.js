/* ==========================================================================
   PDFCraft Studio — Shared Utilities & Document Helpers
   ========================================================================== */
window.PDFCraftUtils = (function () {
  // Configure PDF.js worker cleanly (supports both http/https and file://)
  function initPdfJsWorker() {
    if (!window.pdfjsLib) return;
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    } else {
      // On file:// protocol, disable cross-origin worker to avoid CORS SecurityError
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    }
  }

  async function loadPdfJsDocument(uint8Array) {
    initPdfJsWorker();
    // Always pass a fresh copy because pdf.js transfers/detaches the ArrayBuffer
    const copy = new Uint8Array(uint8Array);
    const loadingTask = window.pdfjsLib.getDocument({
      data: copy,
      disableWorker: window.location.protocol === 'file:',
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
      cMapPacked: true,
    });
    return await loadingTask.promise;
  }

  // Standard paper sizes in PDF points (1 inch = 72 pt, 1 mm = 2.83464567 pt)
  const MM_TO_PT = 72 / 25.4;
  const PAPER_SIZES_PT = {
    A4: { w: 595.28, h: 841.89, label: 'A4 (210 × 297 mm)' },
    F4: { w: 215 * MM_TO_PT, h: 330 * MM_TO_PT, label: 'F4 / Folio (215 × 330 mm)' },
    A3: { w: 841.89, h: 1190.55, label: 'A3 (297 × 420 mm)' },
    A5: { w: 419.53, h: 595.28, label: 'A5 (148 × 210 mm)' },
    Letter: { w: 612, h: 792, label: 'Letter (216 × 279 mm)' },
    Legal: { w: 612, h: 1008, label: 'Legal (216 × 356 mm)' },
    B5: { w: 498.9, h: 708.66, label: 'B5 (176 × 250 mm)' },
  };

  function toPoints(value, unit) {
    const v = parseFloat(value) || 0;
    if (unit === 'mm') return v * MM_TO_PT;
    if (unit === 'cm') return v * 10 * MM_TO_PT;
    if (unit === 'in') return v * 72;
    return v;
  }

  function ptToMm(pt) {
    return Math.round(pt / MM_TO_PT);
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2) + ' ' + units[i];
  }

  function parsePageRange(input, totalPages) {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      return Array.from({ length: totalPages }, (_, i) => i);
    }
    const result = new Set();
    const parts = trimmed.split(',');
    for (const part of parts) {
      const p = part.trim();
      if (!p) continue;
      if (p.includes('-')) {
        const [aStr, bStr] = p.split('-');
        const a = Math.max(1, parseInt(aStr, 10) || 1);
        const b = Math.min(totalPages, parseInt(bStr, 10) || totalPages);
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        for (let i = start; i <= end; i++) result.add(i - 1);
      } else {
        const num = parseInt(p, 10);
        if (num >= 1 && num <= totalPages) result.add(num - 1);
      }
    }
    return Array.from(result).sort((a, b) => a - b);
  }

  function hexToRgb01(hex) {
    const clean = (hex || '#000000').replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map(c => c + c).join('')
      : clean.padEnd(6, '0');
    const num = parseInt(full, 16);
    return {
      r: ((num >> 16) & 255) / 255,
      g: ((num >> 8) & 255) / 255,
      b: (num & 255) / 255,
    };
  }

  function rgbToHex(r, g, b) {
    const toHex = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }

  /**
   * Smartly sample background color right around a bounding box on the rendered PDF canvas
   * so edited original text covers cleanly even on tinted/colored boxes or headers.
   */
  function sampleBackgroundColor(canvas, x, y, w, h) {
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const cw = canvas.width;
      const ch = canvas.height;
      const points = [
        [x - 2, y - 2],
        [x + w + 2, y - 2],
        [x - 2, y + h + 2],
        [x + w + 2, y + h + 2],
        [x + w / 2, y - 2],
        [x + w / 2, y + h + 2],
        [x - 2, y + h / 2],
        [x + w + 2, y + h / 2],
      ];
      const buckets = {};
      let bestKey = '255,255,255';
      let bestCount = -1;

      for (const [px, py] of points) {
        const cx = Math.max(0, Math.min(cw - 1, Math.round(px)));
        const cy = Math.max(0, Math.min(ch - 1, Math.round(py)));
        const d = ctx.getImageData(cx, cy, 1, 1).data;
        // Quantize slightly to group near-identical background pixels
        const qr = Math.round(d[0] / 8) * 8;
        const qg = Math.round(d[1] / 8) * 8;
        const qb = Math.round(d[2] / 8) * 8;
        const key = `${qr},${qg},${qb}`;
        buckets[key] = (buckets[key] || 0) + 1;
        if (buckets[key] > bestCount) {
          bestCount = buckets[key];
          bestKey = key;
        }
      }
      const [r, g, b] = bestKey.split(',').map(Number);
      return rgbToHex(r, g, b);
    } catch {
      return '#ffffff';
    }
  }

  function isDarkColor(hex) {
    const { r, g, b } = hexToRgb01(hex);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum < 0.5;
  }

  /**
   * Sample the dominant ink (foreground text) color inside a text bounding box
   * by picking pixels with the strongest contrast against the sampled background.
   */
  function sampleTextColor(canvas, x, y, w, h, bgHex) {
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const bg = hexToRgb01(bgHex);
      const bgR = bg.r * 255, bgG = bg.g * 255, bgB = bg.b * 255;

      const sx = Math.max(0, Math.floor(x));
      const sy = Math.max(0, Math.floor(y));
      const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil(w)));
      const sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil(h)));
      const data = ctx.getImageData(sx, sy, sw, sh).data;

      const step = Math.max(1, Math.floor((sw * sh) / 900));
      const candidates = [];
      for (let i = 0; i < sw * sh; i += step) {
        const idx = i * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
        if (dist > 65) {
          candidates.push({ r, g, b, dist });
        }
      }
      if (!candidates.length) {
        return isDarkColor(bgHex) ? '#ffffff' : '#111827';
      }
      // Average the top 30% highest-contrast ink pixels (avoids anti-aliased edge washout)
      candidates.sort((a, b) => b.dist - a.dist);
      const topN = Math.max(1, Math.ceil(candidates.length * 0.3));
      let sr = 0, sg = 0, sb = 0;
      for (let i = 0; i < topN; i++) {
        sr += candidates[i].r;
        sg += candidates[i].g;
        sb += candidates[i].b;
      }
      return rgbToHex(sr / topN, sg / topN, sb / topN);
    } catch {
      return isDarkColor(bgHex) ? '#ffffff' : '#111827';
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 300);
  }

  function downloadBytes(bytes, filename, mime = 'application/pdf') {
    const blob = new Blob([bytes], { type: mime });
    downloadBlob(blob, filename);
  }

  function showLoading(message = 'Memproses PDF...') {
    const el = document.getElementById('globalLoading');
    const txt = document.getElementById('globalLoadingText');
    if (txt) txt.textContent = message;
    if (el) el.classList.remove('hidden');
  }

  function hideLoading() {
    const el = document.getElementById('globalLoading');
    if (el) el.classList.add('hidden');
  }

  function toast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.textContent = message;
    container.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity 0.25s';
      setTimeout(() => t.remove(), 260);
    }, 3200);
  }

  function setupDropzone(zoneEl, inputEl, onFiles) {
    if (!zoneEl || !inputEl) return;
    zoneEl.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      inputEl.click();
    });
    inputEl.addEventListener('change', () => {
      if (inputEl.files && inputEl.files.length > 0) {
        onFiles(Array.from(inputEl.files));
        inputEl.value = '';
      }
    });
    zoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      zoneEl.classList.add('dragover');
    });
    zoneEl.addEventListener('dragleave', () => {
      zoneEl.classList.remove('dragover');
    });
    zoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      zoneEl.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files.length > 0) {
        onFiles(Array.from(e.dataTransfer.files));
      }
    });
  }

  function readFileAsUint8(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Generate a neat, realistic 2-page Indonesian Sample PDF using pdf-lib
   * so users can test Edit Teks Asli, Convert, and Resize immediately.
   */
  async function createSamplePdfBytes() {
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    // Page 1: Business Invoice / Proposal
    const p1 = pdfDoc.addPage([595.28, 841.89]);
    // Header Banner
    p1.drawRectangle({ x: 0, y: 740, width: 595.28, height: 102, color: rgb(0.11, 0.25, 0.56) });
    p1.drawText('PT NUSANTARA KREATIF DIGITAL', { x: 48, y: 798, size: 19, font: fontBold, color: rgb(1, 1, 1) });
    p1.drawText('Jl. Sudirman Kav. 45, Jakarta Selatan | info@nusantarakreatif.id', { x: 48, y: 774, size: 10, font: fontRegular, color: rgb(0.84, 0.9, 1) });
    p1.drawText('INVOICE #INV-2026-084', { x: 412, y: 798, size: 13, font: fontBold, color: rgb(1, 1, 1) });
    p1.drawText('Tanggal: 14 Desember 2026', { x: 412, y: 776, size: 10, font: fontRegular, color: rgb(0.84, 0.9, 1) });

    // Client Info Box
    p1.drawRectangle({ x: 48, y: 632, width: 499, height: 82, color: rgb(0.96, 0.97, 0.99), borderColor: rgb(0.85, 0.89, 0.94), borderWidth: 1 });
    p1.drawText('Ditagihkan Kepada:', { x: 64, y: 692, size: 10, font: fontBold, color: rgb(0.35, 0.42, 0.52) });
    p1.drawText('Bapak Faisal Rahman — Direktur Operasional', { x: 64, y: 672, size: 12.5, font: fontBold, color: rgb(0.08, 0.12, 0.2) });
    p1.drawText('CV Maju Bersama Teknologi, Bandung, Jawa Barat', { x: 64, y: 652, size: 10.5, font: fontRegular, color: rgb(0.28, 0.34, 0.43) });

    // Table Header
    p1.drawRectangle({ x: 48, y: 580, width: 499, height: 28, color: rgb(0.92, 0.94, 0.98) });
    p1.drawText('Deskripsi Layanan', { x: 62, y: 590, size: 10.5, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    p1.drawText('Qty', { x: 350, y: 590, size: 10.5, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    p1.drawText('Subtotal (IDR)', { x: 430, y: 590, size: 10.5, font: fontBold, color: rgb(0.1, 0.15, 0.25) });

    const rows = [
      ['Desain UI/UX & Pengembangan Website Perusahaan', '1 Paket', 'Rp 8.500.000'],
      ['Optimasi SEO, Keamanan SSL & Migrasi Server', '1 Paket', 'Rp 2.250.000'],
      ['Pelatihan Admin & Dokumentasi Lengkap', '2 Sesi', 'Rp 1.500.000'],
    ];
    let ry = 550;
    for (const [desc, qty, price] of rows) {
      p1.drawText(desc, { x: 62, y: ry, size: 10.5, font: fontRegular, color: rgb(0.15, 0.2, 0.28) });
      p1.drawText(qty, { x: 350, y: ry, size: 10.5, font: fontRegular, color: rgb(0.15, 0.2, 0.28) });
      p1.drawText(price, { x: 430, y: ry, size: 10.5, font: fontRegular, color: rgb(0.15, 0.2, 0.28) });
      p1.drawLine({ start: { x: 48, y: ry - 12 }, end: { x: 547, y: ry - 12 }, thickness: 0.6, color: rgb(0.88, 0.9, 0.93) });
      ry -= 34;
    }

    // Total Box
    p1.drawRectangle({ x: 335, y: 400, width: 212, height: 34, color: rgb(0.93, 0.96, 1) });
    p1.drawText('TOTAL TAGIHAN:', { x: 348, y: 413, size: 10.5, font: fontBold, color: rgb(0.11, 0.25, 0.56) });
    p1.drawText('Rp 12.250.000', { x: 448, y: 413, size: 11.5, font: fontBold, color: rgb(0.11, 0.25, 0.56) });

    // Notes & Signature area
    p1.drawText('Catatan Pembayaran:', { x: 48, y: 340, size: 11, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    p1.drawText('Mohon lakukan pembayaran maksimal 14 hari kerja melalui transfer Bank Mandiri.', { x: 48, y: 320, size: 10, font: fontRegular, color: rgb(0.3, 0.36, 0.45) });
    p1.drawText('Anda dapat mengedit teks di dokumen ini langsung memakai fitur Edit Teks Asli.', { x: 48, y: 302, size: 10, font: fontRegular, color: rgb(0.3, 0.36, 0.45) });

    p1.drawText('Hormat Kami,', { x: 410, y: 245, size: 10.5, font: fontRegular, color: rgb(0.2, 0.25, 0.35) });
    p1.drawLine({ start: { x: 395, y: 170 }, end: { x: 535, y: 170 }, thickness: 1, color: rgb(0.4, 0.45, 0.55) });
    p1.drawText('Andi Pratama — Finance', { x: 402, y: 154, size: 10, font: fontBold, color: rgb(0.15, 0.2, 0.3) });
    p1.drawText('Halaman 1 dari 2 • Contoh Dokumen PDFCraft Studio', { x: 180, y: 38, size: 9, font: fontRegular, color: rgb(0.55, 0.6, 0.68) });

    // Page 2: Summary / Terms
    const p2 = pdfDoc.addPage([595.28, 841.89]);
    p2.drawText('LAMPIRAN: SYARAT & KETENTUAN LAYANAN', { x: 48, y: 780, size: 15, font: fontBold, color: rgb(0.11, 0.25, 0.56) });
    p2.drawLine({ start: { x: 48, y: 768 }, end: { x: 547, y: 768 }, thickness: 1.5, color: rgb(0.15, 0.38, 0.85) });

    const paragraphs = [
      '1. Ruang Lingkup Pekerjaan',
      'Seluruh desain, kode sumber, serta aset grafis yang telah disetujui menjadi hak milik penuh klien setelah pelunasan invoice dilakukan.',
      '2. Garansi & Pemeliharaan Teknis',
      'Kami menyediakan garansi perbaikan bug selama 90 hari kalender sejak tanggal serah terima proyek secara resmi.',
      '3. Kerahasiaan Data',
      'Kedua belah pihak sepakat menjaga kerahasiaan seluruh informasi bisnis, kredensial server, dan data pelanggan sesuai peraturan berlaku.',
    ];
    let py = 730;
    for (let i = 0; i < paragraphs.length; i++) {
      const isHeading = i % 2 === 0;
      p2.drawText(paragraphs[i], {
        x: 48,
        y: py,
        size: isHeading ? 11.5 : 10.2,
        font: isHeading ? fontBold : fontRegular,
        color: isHeading ? rgb(0.1, 0.15, 0.25) : rgb(0.28, 0.34, 0.43),
        maxWidth: 495,
        lineHeight: 16,
      });
      py -= isHeading ? 22 : 46;
    }
    p2.drawText('Halaman 2 dari 2 • Contoh Dokumen PDFCraft Studio', { x: 180, y: 38, size: 9, font: fontRegular, color: rgb(0.55, 0.6, 0.68) });

    return await pdfDoc.save();
  }

  /**
   * Build a genuine, standards-compliant Word (.docx) file using JSZip (OOXML).
   */
  function xmlEscape(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  async function buildDocxBlob(pagesLines, includePageBreaks = true) {
    const zip = new window.JSZip();

    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);

    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

    zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);

    zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
        <w:sz w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
</w:styles>`);

    let bodyXml = '';
    pagesLines.forEach((lines, pageIdx) => {
      lines.forEach((line) => {
        const clean = line.trim();
        if (!clean) return;
        bodyXml += `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(clean)}</w:t></w:r></w:p>\n`;
      });
      if (includePageBreaks && pageIdx < pagesLines.length - 1) {
        bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>\n`;
      }
    });

    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`);

    return await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  }

  return {
    MM_TO_PT,
    PAPER_SIZES_PT,
    initPdfJsWorker,
    loadPdfJsDocument,
    toPoints,
    ptToMm,
    formatBytes,
    parsePageRange,
    hexToRgb01,
    rgbToHex,
    sampleBackgroundColor,
    sampleTextColor,
    isDarkColor,
    downloadBlob,
    downloadBytes,
    showLoading,
    hideLoading,
    toast,
    setupDropzone,
    readFileAsUint8,
    readFileAsDataUrl,
    createSamplePdfBytes,
    buildDocxBlob,
  };
})();
