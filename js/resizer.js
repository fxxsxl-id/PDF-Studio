/* ==========================================================================
   PDFCraft Studio — Resize Paper & Compress PDF File Size Module
   ========================================================================== */
window.PDFResizer = (function () {
  const U = window.PDFCraftUtils;

  const state = {
    paperBytes: null,
    paperName: 'dokumen.pdf',
    origW: 595.28,
    origH: 841.89,
    paperPages: 0,

    compBytes: null,
    compName: 'dokumen.pdf',
    compPreset: 'balanced',
    compOutBytes: null,
  };

  function initSubTabs() {
    const wrap = document.getElementById('resizeSubTabs');
    wrap.querySelectorAll('.subtool-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.rsub;
        wrap.querySelectorAll('.subtool-tab').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('#tab-resize .subtool-panel').forEach(p => {
          p.classList.toggle('active', p.id === 'resize-' + key);
        });
      });
    });
  }

  /* ==================== 1. RESIZE PAPER DIMENSIONS ==================== */
  function getTargetDimsPt(srcW, srcH) {
    const preset = document.getElementById('rsTargetPreset').value;
    const orient = document.getElementById('rsOrientation').value;
    let tw, th;

    if (preset === 'custom') {
      const unit = document.getElementById('rsCustomUnit').value;
      tw = Math.max(40, U.toPoints(document.getElementById('rsCustomW').value, unit));
      th = Math.max(40, U.toPoints(document.getElementById('rsCustomH').value, unit));
    } else {
      const p = U.PAPER_SIZES_PT[preset] || U.PAPER_SIZES_PT.A4;
      tw = p.w;
      th = p.h;
    }

    const srcIsLandscape = srcW > srcH;
    const targetIsLandscape =
      orient === 'landscape' || (orient === 'keep' && srcIsLandscape);

    if (targetIsLandscape && tw < th) [tw, th] = [th, tw];
    if (!targetIsLandscape && tw > th) [tw, th] = [th, tw];

    return { w: tw, h: th };
  }

  function updatePaperComparisonVisual() {
    const origBox = document.getElementById('rsOrigPaperBox');
    const targetBox = document.getElementById('rsTargetPaperBox');
    const origLabel = document.getElementById('rsOrigDimLabel');
    const targetLabel = document.getElementById('rsTargetDimLabel');

    const { w: tw, h: th } = getTargetDimsPt(state.origW, state.origH);
    const maxDim = Math.max(state.origW, state.origH, tw, th, 1);
    const scalePx = 152 / maxDim;

    if (state.paperBytes) {
      origBox.style.width = Math.max(66, Math.round(state.origW * scalePx)) + 'px';
      origBox.style.height = Math.max(66, Math.round(state.origH * scalePx)) + 'px';
      origLabel.textContent = `${U.ptToMm(state.origW)} × ${U.ptToMm(state.origH)} mm`;
    } else {
      origLabel.textContent = '-';
    }

    targetBox.style.width = Math.max(66, Math.round(tw * scalePx)) + 'px';
    targetBox.style.height = Math.max(66, Math.round(th * scalePx)) + 'px';
    targetLabel.textContent = `${U.ptToMm(tw)} × ${U.ptToMm(th)} mm`;
  }

  function initPaperResize() {
    const drop = document.getElementById('rsPaperDropzone');
    const input = document.getElementById('rsPaperFileInput');
    const meta = document.getElementById('rsPaperFileMeta');
    const sampleBtn = document.getElementById('rsPaperSampleBtn');
    const presetSel = document.getElementById('rsTargetPreset');
    const customRow = document.getElementById('rsCustomDimsRow');
    const runBtn = document.getElementById('rsPaperRunBtn');
    const thumbWrap = document.getElementById('rsPreviewThumbWrap');
    const thumbCanvas = document.getElementById('rsPreviewCanvas');

    async function loadPaperPdf(bytes, name) {
      try {
        const pdfJsDoc = await U.loadPdfJsDocument(bytes);
        const page1 = await pdfJsDoc.getPage(1);
        const vp = page1.getViewport({ scale: 1 });
        state.paperBytes = new Uint8Array(bytes);
        state.paperName = name;
        state.origW = vp.width;
        state.origH = vp.height;
        state.paperPages = pdfJsDoc.numPages;

        meta.textContent = `${name} (${pdfJsDoc.numPages} hal. · ${U.ptToMm(vp.width)}×${U.ptToMm(vp.height)} mm)`;
        runBtn.disabled = false;
        updatePaperComparisonVisual();

        // Render preview thumbnail
        const thumbScale = 190 / Math.max(vp.width, vp.height);
        const tvp = page1.getViewport({ scale: thumbScale });
        thumbCanvas.width = Math.round(tvp.width);
        thumbCanvas.height = Math.round(tvp.height);
        const ctx = thumbCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
        await page1.render({ canvasContext: ctx, viewport: tvp }).promise;
        thumbWrap.classList.remove('hidden');

        U.toast(`File "${name}" siap diubah ukuran halamannya.`, 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal membaca file PDF.', 'error');
      }
    }

    U.setupDropzone(drop, input, async (files) => {
      const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!f) return U.toast('Pilih file PDF.', 'error');
      loadPaperPdf(await U.readFileAsUint8(f), f.name);
    });

    sampleBtn.addEventListener('click', async () => {
      loadPaperPdf(await U.createSamplePdfBytes(), 'Contoh-Invoice-PDFCraft.pdf');
    });

    presetSel.addEventListener('change', () => {
      customRow.classList.toggle('hidden', presetSel.value !== 'custom');
      updatePaperComparisonVisual();
    });
    ['rsOrientation', 'rsCustomW', 'rsCustomH', 'rsCustomUnit'].forEach(id => {
      document.getElementById(id).addEventListener('input', updatePaperComparisonVisual);
      document.getElementById(id).addEventListener('change', updatePaperComparisonVisual);
    });

    runBtn.addEventListener('click', async () => {
      if (!state.paperBytes) return;
      try {
        U.showLoading('Mengubah ukuran kertas seluruh halaman PDF...');
        const { PDFDocument } = window.PDFLib;
        const srcDoc = await PDFDocument.load(state.paperBytes);
        const outDoc = await PDFDocument.create();
        const scaleMode = document.getElementById('rsScaleMode').value;
        const marginPt = U.toPoints(document.getElementById('rsMarginMm').value || 0, 'mm');

        const srcPages = srcDoc.getPages();
        for (let i = 0; i < srcPages.length; i++) {
          const srcPage = srcPages[i];
          const embedded = await outDoc.embedPage(srcPage);
          const sw = embedded.width;
          const sh = embedded.height;

          const { w: tw, h: th } = getTargetDimsPt(sw, sh);
          const newPage = outDoc.addPage([tw, th]);

          const availW = Math.max(10, tw - marginPt * 2);
          const availH = Math.max(10, th - marginPt * 2);

          let scale = 1;
          if (scaleMode === 'fit') {
            scale = Math.min(availW / sw, availH / sh);
          } else if (scaleMode === 'fill') {
            scale = Math.max(availW / sw, availH / sh);
          } else {
            scale = 1;
          }

          const drawW = sw * scale;
          const drawH = sh * scale;
          const x = (tw - drawW) / 2;
          const y = (th - drawH) / 2;

          newPage.drawPage(embedded, { x, y, width: drawW, height: drawH });
        }

        const outBytes = await outDoc.save();
        const preset = presetSel.value;
        const base = state.paperName.replace(/\.pdf$/i, '');
        U.downloadBytes(outBytes, `${base}-${preset}.pdf`);
        U.toast(`Berhasil mengubah ukuran kertas ke ${preset.toUpperCase()}!`, 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal mengubah ukuran halaman PDF.', 'error');
      } finally {
        U.hideLoading();
      }
    });

    updatePaperComparisonVisual();
  }

  /* ==================== 2. COMPRESS FILE SIZE ==================== */
  function initCompress() {
    const drop = document.getElementById('rsCompDropzone');
    const input = document.getElementById('rsCompFileInput');
    const meta = document.getElementById('rsCompFileMeta');
    const sampleBtn = document.getElementById('rsCompSampleBtn');
    const presetWrap = document.getElementById('compPresetCards');
    const dpiSlider = document.getElementById('compDpiSlider');
    const dpiVal = document.getElementById('compDpiVal');
    const qualSlider = document.getElementById('compQualSlider');
    const qualVal = document.getElementById('compQualVal');
    const grayCheck = document.getElementById('compGrayscale');
    const runBtn = document.getElementById('rsCompRunBtn');
    const resultBox = document.getElementById('compResultBox');
    const progWrap = document.getElementById('compProgressWrap');
    const progBar = document.getElementById('compProgressBar');
    const progText = document.getElementById('compProgressText');

    const PRESETS = {
      lossless: { dpi: 150, qual: 85 },
      light: { dpi: 150, qual: 82 },
      balanced: { dpi: 120, qual: 68 },
      extreme: { dpi: 90, qual: 50 },
    };

    function loadCompPdf(bytes, name) {
      state.compBytes = new Uint8Array(bytes);
      state.compName = name;
      state.compOutBytes = null;
      meta.textContent = `${name} · Ukuran Asli: ${U.formatBytes(bytes.byteLength)}`;
      runBtn.disabled = false;
      U.toast(`File "${name}" siap dikompres.`, 'success');
    }

    U.setupDropzone(drop, input, async (files) => {
      const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!f) return U.toast('Pilih file PDF.', 'error');
      loadCompPdf(await U.readFileAsUint8(f), f.name);
    });

    sampleBtn.addEventListener('click', async () => {
      loadCompPdf(await U.createSamplePdfBytes(), 'Contoh-Invoice-PDFCraft.pdf');
    });

    presetWrap.querySelectorAll('.preset-card').forEach(card => {
      card.addEventListener('click', () => {
        presetWrap.querySelectorAll('.preset-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        state.compPreset = card.dataset.preset;
        const p = PRESETS[state.compPreset];
        if (p) {
          dpiSlider.value = p.dpi;
          dpiVal.textContent = p.dpi;
          qualSlider.value = p.qual;
          qualVal.textContent = p.qual;
        }
      });
    });

    dpiSlider.addEventListener('input', () => {
      dpiVal.textContent = dpiSlider.value;
      if (state.compPreset === 'lossless') state.compPreset = 'custom';
    });
    qualSlider.addEventListener('input', () => {
      qualVal.textContent = qualSlider.value;
      if (state.compPreset === 'lossless') state.compPreset = 'custom';
    });

    runBtn.addEventListener('click', async () => {
      if (!state.compBytes) return;
      const origSize = state.compBytes.byteLength;
      progWrap.classList.remove('hidden');
      progBar.style.width = '10%';
      progText.textContent = 'Memulai kompresi PDF...';
      runBtn.disabled = true;

      try {
        const { PDFDocument } = window.PDFLib;
        let outBytes;

        if (state.compPreset === 'lossless') {
          progBar.style.width = '55%';
          progText.textContent = 'Mengoptimalkan struktur objek PDF (Lossless)...';
          const doc = await PDFDocument.load(state.compBytes, { ignoreEncryption: true });
          // Strip unnecessary metadata bloat & save with object streams
          doc.setProducer('PDFCraft Studio');
          outBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
          progBar.style.width = '100%';
        } else {
          const dpi = parseInt(dpiSlider.value, 10) || 120;
          const quality = (parseInt(qualSlider.value, 10) || 68) / 100;
          const grayscale = grayCheck.checked;
          const renderScale = dpi / 72;

          const pdfJsDoc = await U.loadPdfJsDocument(state.compBytes);
          const outDoc = await PDFDocument.create();
          const total = pdfJsDoc.numPages;

          for (let i = 1; i <= total; i++) {
            progBar.style.width = Math.round((i / total) * 90) + '%';
            progText.textContent = `Mengompres halaman ${i} dari ${total} (${dpi} DPI)...`;

            const page = await pdfJsDoc.getPage(i);
            const vpBase = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: renderScale });

            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d', { willReadFrequently: grayscale });
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;

            if (grayscale) {
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const d = imgData.data;
              for (let p = 0; p < d.length; p += 4) {
                const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
                d[p] = d[p + 1] = d[p + 2] = lum;
              }
              ctx.putImageData(imgData, 0, 0);
            }

            const jpgBlob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
            const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
            const embedded = await outDoc.embedJpg(jpgBytes);
            const outPage = outDoc.addPage([vpBase.width, vpBase.height]);
            outPage.drawImage(embedded, { x: 0, y: 0, width: vpBase.width, height: vpBase.height });
          }

          progText.textContent = 'Menyimpan file terkompresi...';
          outBytes = await outDoc.save({ useObjectStreams: true });
          progBar.style.width = '100%';
        }

        state.compOutBytes = outBytes;
        const newSize = outBytes.byteLength;
        const diffPct = Math.round(((origSize - newSize) / Math.max(origSize, 1)) * 100);
        const isSmaller = diffPct > 0;
        const savedText = isSmaller ? `-${diffPct}% Lebih Kecil` : 'Sudah Optimal';

        progWrap.classList.add('hidden');
        resultBox.innerHTML = `
          <div class="compress-stat-grid">
            <div class="stat-box">
              <span>Ukuran Asli</span>
              <strong>${U.formatBytes(origSize)}</strong>
            </div>
            <div class="stat-box">
              <span>Ukuran Baru</span>
              <strong>${U.formatBytes(newSize)}</strong>
            </div>
            <div class="stat-box ${isSmaller ? 'highlight' : 'neutral'}">
              <span>Hasil</span>
              <strong>${savedText}</strong>
            </div>
          </div>
          <p class="card-desc" style="margin-bottom:14px;">
            ${isSmaller
              ? 'Kompresi selesai dengan rapi! Klik tombol di bawah untuk mengunduh PDF hasil kompresi.'
              : 'PDF asli Anda berupa teks vektor murni yang sudah sangat kecil. Gunakan preset "Optimasi Struktur (Lossless)" untuk file vektor, atau preset ini untuk PDF berisi foto/scan (penghematan 40%–85%).'}
          </p>
          <button class="btn btn-primary btn-full" id="compDownloadBtn">
            <i data-lucide="download"></i>
            <span>Unduh PDF Terkompresi (${U.formatBytes(newSize)})</span>
          </button>
        `;
        if (window.lucide) window.lucide.createIcons({ root: resultBox });
        document.getElementById('compDownloadBtn').addEventListener('click', () => {
          const base = state.compName.replace(/\.pdf$/i, '');
          U.downloadBytes(state.compOutBytes, `${base}-compressed.pdf`);
        });
        U.toast('Kompresi PDF selesai!', 'success');
      } catch (err) {
        console.error(err);
        U.toast('Gagal mengompres PDF: ' + err.message, 'error');
      } finally {
        runBtn.disabled = false;
        progWrap.classList.add('hidden');
      }
    });
  }

  function init() {
    initSubTabs();
    initPaperResize();
    initCompress();
  }

  return { init };
})();
