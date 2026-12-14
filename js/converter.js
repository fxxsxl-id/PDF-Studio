/* ==========================================================================
   PDFCraft Studio — Convert PDF Multi-Format Module
   1. PDF -> Images (PNG/JPG/WEBP + ZIP)
   2. Images -> PDF (Reorderable, A4/F4/Letter/Fit)
   3. PDF -> Word (.docx) & TXT
   4. Word (.docx) / Text -> PDF
   5. Merge & Split PDF
   ========================================================================== */
window.PDFConverter = (function () {
  const U = window.PDFCraftUtils;

  const state = {
    p2iBytes: null,
    p2iName: 'dokumen.pdf',
    p2iResults: [],      // [{ name, blob, url }]
    i2pItems: [],        // [{ id, name, dataUrl, width, height, size }]
    p2wBytes: null,
    p2wName: 'dokumen.pdf',
    p2wPagesLines: [],   // string[][]
    mergeFiles: [],      // [{ name, bytes, pageCount }]
    splitBytes: null,
    splitName: 'dokumen.pdf',
    splitTotalPages: 0,
  };

  function initSubTabs() {
    const tabWrap = document.getElementById('convertSubTabs');
    tabWrap.querySelectorAll('.subtool-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const sub = btn.dataset.sub;
        tabWrap.querySelectorAll('.subtool-tab').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('#tab-convert .subtool-panel').forEach(p => {
          p.classList.toggle('active', p.id === 'conv-' + sub);
        });
      });
    });
  }

  /* ==================== 1. PDF -> IMAGES ==================== */
  function initPdfToImg() {
    const dropzone = document.getElementById('p2iDropzone');
    const fileInput = document.getElementById('p2iFileInput');
    const meta = document.getElementById('p2iFileMeta');
    const runBtn = document.getElementById('p2iRunBtn');
    const sampleBtn = document.getElementById('p2iSampleBtn');
    const gallery = document.getElementById('p2iGallery');
    const zipBtn = document.getElementById('p2iDownloadZipBtn');

    async function setPdf(bytes, name) {
      try {
        const doc = await U.loadPdfJsDocument(bytes);
        state.p2iBytes = new Uint8Array(bytes);
        state.p2iName = name;
        meta.textContent = `${name} (${doc.numPages} halaman · ${U.formatBytes(bytes.byteLength)})`;
        runBtn.disabled = false;
        U.toast(`File "${name}" siap dikonversi ke gambar.`, 'success');
      } catch (e) {
        U.toast('File PDF tidak valid.', 'error');
      }
    }

    U.setupDropzone(dropzone, fileInput, async (files) => {
      const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!f) return U.toast('Pilih file PDF.', 'error');
      setPdf(await U.readFileAsUint8(f), f.name);
    });

    sampleBtn.addEventListener('click', async () => {
      setPdf(await U.createSamplePdfBytes(), 'Contoh-Invoice-PDFCraft.pdf');
    });

    runBtn.addEventListener('click', async () => {
      if (!state.p2iBytes) return;
      try {
        U.showLoading('Merender halaman PDF ke gambar...');
        const format = document.getElementById('p2iFormat').value;
        const scale = parseFloat(document.getElementById('p2iScale').value) || 2;
        const rangeStr = document.getElementById('p2iRange').value;
        const ext = format === 'image/jpeg' ? 'jpg' : format === 'image/webp' ? 'webp' : 'png';
        const baseName = state.p2iName.replace(/\.pdf$/i, '');

        const pdfDoc = await U.loadPdfJsDocument(state.p2iBytes);
        const indices = U.parsePageRange(rangeStr, pdfDoc.numPages);
        if (!indices.length) {
          U.toast('Rentang halaman tidak valid.', 'error');
          return;
        }

        // Revoke old URLs
        state.p2iResults.forEach(r => URL.revokeObjectURL(r.url));
        state.p2iResults = [];
        gallery.innerHTML = '';

        for (const pageIdx of indices) {
          const page = await pdfDoc.getPage(pageIdx + 1);
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(vp.width);
          canvas.height = Math.round(vp.height);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          const blob = await new Promise(res => canvas.toBlob(res, format, 0.92));
          const url = URL.createObjectURL(blob);
          const fileName = `${baseName}-hal-${pageIdx + 1}.${ext}`;
          state.p2iResults.push({ name: fileName, blob, url });

          const card = document.createElement('div');
          card.className = 'gallery-card';
          card.innerHTML = `
            <img src="${url}" alt="Halaman ${pageIdx + 1}" />
            <div class="gallery-card-foot">
              <span>Hal. ${pageIdx + 1}</span>
              <button class="btn btn-outline btn-xs">Unduh</button>
            </div>
          `;
          card.querySelector('button').addEventListener('click', () => U.downloadBlob(blob, fileName));
          gallery.appendChild(card);
        }

        zipBtn.classList.toggle('hidden', state.p2iResults.length < 1);
        U.toast(`Berhasil mengonversi ${state.p2iResults.length} halaman ke ${ext.toUpperCase()}!`, 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal mengonversi PDF ke gambar.', 'error');
      } finally {
        U.hideLoading();
      }
    });

    zipBtn.addEventListener('click', async () => {
      if (!state.p2iResults.length) return;
      U.showLoading('Membuat arsip ZIP...');
      try {
        const zip = new window.JSZip();
        state.p2iResults.forEach(r => zip.file(r.name, r.blob));
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const baseName = state.p2iName.replace(/\.pdf$/i, '');
        U.downloadBlob(zipBlob, `${baseName}-images.zip`);
        U.toast('Arsip ZIP berhasil diunduh!', 'success');
      } finally {
        U.hideLoading();
      }
    });
  }

  /* ==================== 2. IMAGES -> PDF ==================== */
  function initImgToPdf() {
    const dropzone = document.getElementById('i2pDropzone');
    const fileInput = document.getElementById('i2pFileInput');
    const listEl = document.getElementById('i2pList');
    const countEl = document.getElementById('i2pCount');
    const clearBtn = document.getElementById('i2pClearBtn');
    const runBtn = document.getElementById('i2pRunBtn');

    function renderList() {
      countEl.textContent = state.i2pItems.length;
      runBtn.disabled = state.i2pItems.length === 0;
      clearBtn.classList.toggle('hidden', state.i2pItems.length === 0);

      if (!state.i2pItems.length) {
        listEl.innerHTML = `<div class="placeholder-empty"><i data-lucide="layout-grid"></i><p>Unggah gambar untuk mengatur urutan sebelum digabung menjadi PDF</p></div>`;
        if (window.lucide) window.lucide.createIcons({ root: listEl });
        return;
      }

      listEl.innerHTML = '';
      state.i2pItems.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'queue-item';
        row.innerHTML = `
          <img src="${item.dataUrl}" alt="${item.name}" />
          <div class="queue-item-info">
            <strong>${idx + 1}. ${item.name}</strong>
            <span>${item.width} × ${item.height} px · ${U.formatBytes(item.size)}</span>
          </div>
          <div class="btn-row">
            <button class="icon-btn-sm" data-act="up" title="Naik"><i data-lucide="arrow-up"></i></button>
            <button class="icon-btn-sm" data-act="down" title="Turun"><i data-lucide="arrow-down"></i></button>
            <button class="icon-btn-sm" data-act="del" title="Hapus"><i data-lucide="trash-2"></i></button>
          </div>
        `;
        row.querySelector('[data-act="up"]').addEventListener('click', () => {
          if (idx > 0) {
            [state.i2pItems[idx - 1], state.i2pItems[idx]] = [state.i2pItems[idx], state.i2pItems[idx - 1]];
            renderList();
          }
        });
        row.querySelector('[data-act="down"]').addEventListener('click', () => {
          if (idx < state.i2pItems.length - 1) {
            [state.i2pItems[idx + 1], state.i2pItems[idx]] = [state.i2pItems[idx], state.i2pItems[idx + 1]];
            renderList();
          }
        });
        row.querySelector('[data-act="del"]').addEventListener('click', () => {
          state.i2pItems.splice(idx, 1);
          renderList();
        });
        listEl.appendChild(row);
      });
      if (window.lucide) window.lucide.createIcons({ root: listEl });
    }

    U.setupDropzone(dropzone, fileInput, async (files) => {
      const imgs = files.filter(f => /^image\//i.test(f.type));
      if (!imgs.length) return U.toast('Mohon pilih file gambar (PNG/JPG/WEBP).', 'error');
      for (const f of imgs) {
        const dataUrl = await U.readFileAsDataUrl(f);
        const dims = await new Promise((res) => {
          const im = new Image();
          im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
          im.src = dataUrl;
        });
        state.i2pItems.push({
          id: Math.random().toString(36).slice(2),
          name: f.name,
          dataUrl,
          width: dims.w,
          height: dims.h,
          size: f.size,
        });
      }
      renderList();
      U.toast(`${imgs.length} gambar ditambahkan.`, 'success');
    });

    clearBtn.addEventListener('click', () => {
      state.i2pItems = [];
      renderList();
    });

    runBtn.addEventListener('click', async () => {
      if (!state.i2pItems.length) return;
      try {
        U.showLoading('Menyusun gambar menjadi PDF rapi...');
        const { PDFDocument } = window.PDFLib;
        const pdfDoc = await PDFDocument.create();
        const pageSizeKey = document.getElementById('i2pPageSize').value;
        const orientation = document.getElementById('i2pOrientation').value;
        const margin = parseFloat(document.getElementById('i2pMargin').value) || 0;

        for (const item of state.i2pItems) {
          // Render through canvas to guarantee clean JPEG/PNG compatibility (handles WEBP cleanly)
          const imgObj = await new Promise((res) => {
            const im = new Image();
            im.onload = () => res(im);
            im.src = item.dataUrl;
          });
          const c = document.createElement('canvas');
          c.width = imgObj.naturalWidth;
          c.height = imgObj.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(imgObj, 0, 0);
          const jpgBlob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          const embedded = await pdfDoc.embedJpg(jpgBytes);

          let pw, ph;
          if (pageSizeKey === 'fit') {
            pw = item.width * 0.75;
            ph = item.height * 0.75;
          } else {
            const base = U.PAPER_SIZES_PT[pageSizeKey] || U.PAPER_SIZES_PT.A4;
            const isLandscape = orientation === 'landscape' ||
              (orientation === 'auto' && item.width > item.height);
            pw = isLandscape ? base.h : base.w;
            ph = isLandscape ? base.w : base.h;
          }

          const page = pdfDoc.addPage([pw, ph]);
          const availW = Math.max(10, pw - margin * 2);
          const availH = Math.max(10, ph - margin * 2);
          const ratio = Math.min(availW / item.width, availH / item.height);
          const drawW = item.width * ratio;
          const drawH = item.height * ratio;
          const x = (pw - drawW) / 2;
          const y = (ph - drawH) / 2;

          page.drawImage(embedded, { x, y, width: drawW, height: drawH });
        }

        const outBytes = await pdfDoc.save();
        U.downloadBytes(outBytes, 'Gambar-ke-PDF.pdf');
        U.toast('PDF dari gambar berhasil dibuat dan diunduh!', 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal membuat PDF dari gambar.', 'error');
      } finally {
        U.hideLoading();
      }
    });
  }

  /* ==================== 3. PDF -> WORD (.docx) & TXT ==================== */
  function initPdfToWord() {
    const dropzone = document.getElementById('p2wDropzone');
    const fileInput = document.getElementById('p2wFileInput');
    const meta = document.getElementById('p2wFileMeta');
    const sampleBtn = document.getElementById('p2wSampleBtn');
    const previewEl = document.getElementById('p2wPreview');
    const statsEl = document.getElementById('p2wStats');
    const docxBtn = document.getElementById('p2wDownloadDocxBtn');
    const txtBtn = document.getElementById('p2wDownloadTxtBtn');

    async function extractPdfText(bytes, name) {
      try {
        U.showLoading('Mengekstrak teks & struktur paragraf PDF...');
        const pdfDoc = await U.loadPdfJsDocument(bytes);
        state.p2wBytes = new Uint8Array(bytes);
        state.p2wName = name;
        state.p2wPagesLines = [];

        let previewText = '';
        for (let i = 1; i <= pdfDoc.numPages; i++) {
          const page = await pdfDoc.getPage(i);
          const content = await page.getTextContent();
          // Group text items by vertical Y line cleanly
          const items = content.items
            .filter(it => it.str && it.str.trim())
            .map(it => ({
              str: it.str,
              x: it.transform[4],
              y: it.transform[5],
              h: Math.abs(it.transform[3]) || 12,
            }));

          items.sort((a, b) => {
            if (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.45) return b.y - a.y;
            return a.x - b.x;
          });

          const lines = [];
          let curLine = null;
          for (const it of items) {
            if (curLine && Math.abs(it.y - curLine.y) <= Math.min(it.h, curLine.h) * 0.45) {
              curLine.parts.push(it.str);
            } else {
              if (curLine) lines.push(curLine.parts.join(' ').replace(/\s+/g, ' ').trim());
              curLine = { y: it.y, h: it.h, parts: [it.str] };
            }
          }
          if (curLine) lines.push(curLine.parts.join(' ').replace(/\s+/g, ' ').trim());

          state.p2wPagesLines.push(lines);
          previewText += `--- Halaman ${i} ---\n` + lines.join('\n') + '\n\n';
        }

        meta.textContent = `${name} (${pdfDoc.numPages} halaman)`;
        statsEl.textContent = `${pdfDoc.numPages} halaman`;
        previewEl.textContent = previewText.trim() || '(Tidak ada teks yang dapat diekstrak dari PDF ini — kemungkinan berupa hasil scan gambar)';
        docxBtn.disabled = false;
        txtBtn.disabled = false;
        U.toast('Teks berhasil diekstrak dan siap diunduh sebagai Word (.docx)!', 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal mengekstrak teks dari PDF.', 'error');
      } finally {
        U.hideLoading();
      }
    }

    U.setupDropzone(dropzone, fileInput, async (files) => {
      const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!f) return U.toast('Mohon pilih file PDF.', 'error');
      extractPdfText(await U.readFileAsUint8(f), f.name);
    });

    sampleBtn.addEventListener('click', async () => {
      extractPdfText(await U.createSamplePdfBytes(), 'Contoh-Invoice-PDFCraft.pdf');
    });

    docxBtn.addEventListener('click', async () => {
      if (!state.p2wPagesLines.length) return;
      U.showLoading('Membuat dokumen Word (.docx)...');
      try {
        const useBreaks = document.getElementById('p2wPageBreaks').checked;
        const blob = await U.buildDocxBlob(state.p2wPagesLines, useBreaks);
        const baseName = state.p2wName.replace(/\.pdf$/i, '');
        U.downloadBlob(blob, `${baseName}.docx`);
        U.toast('File Word (.docx) berhasil diunduh!', 'success');
      } finally {
        U.hideLoading();
      }
    });

    txtBtn.addEventListener('click', () => {
      if (!state.p2wPagesLines.length) return;
      const content = state.p2wPagesLines.map((ls, i) => `=== Halaman ${i + 1} ===\n` + ls.join('\n')).join('\n\n');
      const baseName = state.p2wName.replace(/\.pdf$/i, '');
      U.downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), `${baseName}.txt`);
      U.toast('File TXT berhasil diunduh!', 'success');
    });
  }

  /* ==================== 4. WORD (.docx) / TEXT -> PDF ==================== */
  function initDocToPdf() {
    const dropzone = document.getElementById('d2pDropzone');
    const fileInput = document.getElementById('d2pFileInput');
    const meta = document.getElementById('d2pFileMeta');
    const textArea = document.getElementById('d2pTextArea');
    const titleInput = document.getElementById('d2pTitle');
    const runBtn = document.getElementById('d2pRunBtn');

    U.setupDropzone(dropzone, fileInput, async (files) => {
      const f = files[0];
      if (!f) return;
      try {
        U.showLoading('Membaca dokumen...');
        if (/\.docx$/i.test(f.name) && window.mammoth) {
          const ab = await f.arrayBuffer();
          const res = await window.mammoth.extractRawText({ arrayBuffer: ab });
          textArea.value = res.value || '';
        } else {
          textArea.value = await f.text();
        }
        meta.textContent = `${f.name} (${U.formatBytes(f.size)})`;
        if (!titleInput.value) titleInput.value = f.name.replace(/\.(docx|txt|md)$/i, '');
        U.toast(`Dokumen "${f.name}" berhasil dimuat!`, 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal membaca file. Pastikan file berformat .docx atau .txt.', 'error');
      } finally {
        U.hideLoading();
      }
    });

    runBtn.addEventListener('click', async () => {
      const text = textArea.value.trim();
      if (!text) {
        U.toast('Tulis teks atau unggah file .docx / .txt terlebih dahulu.', 'error');
        return;
      }
      try {
        U.showLoading('Menyusun dokumen menjadi PDF rapi...');
        const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
        const pdfDoc = await PDFDocument.create();
        const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

        const sizeKey = document.getElementById('d2pPageSize').value;
        const fontSize = parseInt(document.getElementById('d2pFontSize').value, 10) || 11;
        const docTitle = titleInput.value.trim();
        const paper = U.PAPER_SIZES_PT[sizeKey] || U.PAPER_SIZES_PT.A4;
        const margin = 52;
        const maxWidth = paper.w - margin * 2;
        const lineHeight = fontSize * 1.5;

        const cleanStr = (s) => String(s || '')
          .replace(/[\u2018\u2019]/g, "'")
          .replace(/[\u201C\u201D]/g, '"')
          .replace(/\u2013|\u2014/g, '-')
          .replace(/\u2026/g, '...')
          .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');

        let page = pdfDoc.addPage([paper.w, paper.h]);
        let y = paper.h - margin;

        if (docTitle) {
          page.drawText(cleanStr(docTitle), {
            x: margin, y, size: fontSize + 5, font: fontBold, color: rgb(0.08, 0.12, 0.2),
          });
          y -= (fontSize + 14);
          page.drawLine({
            start: { x: margin, y: y + 6 }, end: { x: paper.w - margin, y: y + 6 },
            thickness: 1, color: rgb(0.82, 0.86, 0.92),
          });
          y -= 10;
        }

        const paragraphs = text.split(/\r?\n/);
        for (const rawPara of paragraphs) {
          const para = cleanStr(rawPara);
          if (!para.trim()) {
            y -= lineHeight * 0.7;
            if (y < margin + 20) {
              page = pdfDoc.addPage([paper.w, paper.h]);
              y = paper.h - margin;
            }
            continue;
          }
          const words = para.split(' ');
          let line = '';
          for (const w of words) {
            const test = line ? line + ' ' + w : w;
            if (fontReg.widthOfTextAtSize(test, fontSize) <= maxWidth || !line) {
              line = test;
            } else {
              if (y < margin + 20) {
                page = pdfDoc.addPage([paper.w, paper.h]);
                y = paper.h - margin;
              }
              page.drawText(line, { x: margin, y, size: fontSize, font: fontReg, color: rgb(0.12, 0.16, 0.23) });
              y -= lineHeight;
              line = w;
            }
          }
          if (line) {
            if (y < margin + 20) {
              page = pdfDoc.addPage([paper.w, paper.h]);
              y = paper.h - margin;
            }
            page.drawText(line, { x: margin, y, size: fontSize, font: fontReg, color: rgb(0.12, 0.16, 0.23) });
            y -= lineHeight;
          }
        }

        // Add subtle page numbering
        const total = pdfDoc.getPageCount();
        for (let i = 0; i < total; i++) {
          const p = pdfDoc.getPage(i);
          const numText = `${i + 1} / ${total}`;
          const tw = fontReg.widthOfTextAtSize(numText, 9);
          p.drawText(numText, { x: (paper.w - tw) / 2, y: 24, size: 9, font: fontReg, color: rgb(0.55, 0.6, 0.68) });
        }

        const outBytes = await pdfDoc.save();
        const fileName = (docTitle || 'Dokumen-PDFCraft').replace(/[^\w\- ]+/g, '') + '.pdf';
        U.downloadBytes(outBytes, fileName);
        U.toast('Dokumen berhasil dikonversi ke PDF!', 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal membuat PDF.', 'error');
      } finally {
        U.hideLoading();
      }
    });
  }

  /* ==================== 5. MERGE & SPLIT PDF ==================== */
  function initMergeSplit() {
    // Merge
    const mDrop = document.getElementById('mergeDropzone');
    const mInput = document.getElementById('mergeFileInput');
    const mList = document.getElementById('mergeFileList');
    const mRun = document.getElementById('mergeRunBtn');

    function renderMergeList() {
      mRun.disabled = state.mergeFiles.length < 2;
      mList.innerHTML = '';
      state.mergeFiles.forEach((f, idx) => {
        const row = document.createElement('div');
        row.className = 'queue-item';
        row.innerHTML = `
          <div class="queue-item-info">
            <strong>${idx + 1}. ${f.name}</strong>
            <span>${f.pageCount} halaman · ${U.formatBytes(f.bytes.byteLength)}</span>
          </div>
          <div class="btn-row">
            <button class="icon-btn-sm" data-act="up"><i data-lucide="arrow-up"></i></button>
            <button class="icon-btn-sm" data-act="down"><i data-lucide="arrow-down"></i></button>
            <button class="icon-btn-sm" data-act="del"><i data-lucide="trash-2"></i></button>
          </div>
        `;
        row.querySelector('[data-act="up"]').addEventListener('click', () => {
          if (idx > 0) {
            [state.mergeFiles[idx - 1], state.mergeFiles[idx]] = [state.mergeFiles[idx], state.mergeFiles[idx - 1]];
            renderMergeList();
          }
        });
        row.querySelector('[data-act="down"]').addEventListener('click', () => {
          if (idx < state.mergeFiles.length - 1) {
            [state.mergeFiles[idx + 1], state.mergeFiles[idx]] = [state.mergeFiles[idx], state.mergeFiles[idx + 1]];
            renderMergeList();
          }
        });
        row.querySelector('[data-act="del"]').addEventListener('click', () => {
          state.mergeFiles.splice(idx, 1);
          renderMergeList();
        });
        mList.appendChild(row);
      });
      if (window.lucide) window.lucide.createIcons({ root: mList });
    }

    U.setupDropzone(mDrop, mInput, async (files) => {
      const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      for (const f of pdfs) {
        try {
          const bytes = await U.readFileAsUint8(f);
          const doc = await window.PDFLib.PDFDocument.load(bytes);
          state.mergeFiles.push({ name: f.name, bytes, pageCount: doc.getPageCount() });
        } catch {
          U.toast(`File "${f.name}" gagal dibaca.`, 'error');
        }
      }
      renderMergeList();
    });

    mRun.addEventListener('click', async () => {
      if (state.mergeFiles.length < 2) return;
      try {
        U.showLoading('Menggabungkan file PDF...');
        const { PDFDocument } = window.PDFLib;
        const merged = await PDFDocument.create();
        for (const f of state.mergeFiles) {
          const src = await PDFDocument.load(f.bytes);
          const copied = await merged.copyPages(src, src.getPageIndices());
          copied.forEach(p => merged.addPage(p));
        }
        const outBytes = await merged.save();
        U.downloadBytes(outBytes, 'Gabungan-PDFCraft.pdf');
        U.toast('PDF berhasil digabungkan!', 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal menggabungkan PDF.', 'error');
      } finally {
        U.hideLoading();
      }
    });

    // Split
    const sDrop = document.getElementById('splitDropzone');
    const sInput = document.getElementById('splitFileInput');
    const sMeta = document.getElementById('splitFileMeta');
    const sRange = document.getElementById('splitRangeInput');
    const sRun = document.getElementById('splitRunBtn');

    U.setupDropzone(sDrop, sInput, async (files) => {
      const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!f) return U.toast('Mohon pilih file PDF.', 'error');
      try {
        const bytes = await U.readFileAsUint8(f);
        const doc = await window.PDFLib.PDFDocument.load(bytes);
        state.splitBytes = bytes;
        state.splitName = f.name;
        state.splitTotalPages = doc.getPageCount();
        sMeta.textContent = `${f.name} (${state.splitTotalPages} halaman)`;
        sRange.placeholder = `Contoh: 1-${Math.min(2, state.splitTotalPages)}`;
        sRun.disabled = false;
      } catch {
        U.toast('File PDF tidak valid.', 'error');
      }
    });

    sRun.addEventListener('click', async () => {
      if (!state.splitBytes) return;
      const indices = U.parsePageRange(sRange.value, state.splitTotalPages);
      if (!indices.length) return U.toast('Masukkan rentang halaman yang valid.', 'error');
      try {
        U.showLoading('Mengekstrak halaman terpilih...');
        const { PDFDocument } = window.PDFLib;
        const src = await PDFDocument.load(state.splitBytes);
        const out = await PDFDocument.create();
        const copied = await out.copyPages(src, indices);
        copied.forEach(p => out.addPage(p));
        const outBytes = await out.save();
        const base = state.splitName.replace(/\.pdf$/i, '');
        U.downloadBytes(outBytes, `${base}-ekstrak.pdf`);
        U.toast(`Berhasil mengekstrak ${indices.length} halaman!`, 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal memisah PDF.', 'error');
      } finally {
        U.hideLoading();
      }
    });
  }

  function init() {
    initSubTabs();
    initPdfToImg();
    initImgToPdf();
    initPdfToWord();
    initDocToPdf();
    initMergeSplit();
  }

  return { init };
})();
