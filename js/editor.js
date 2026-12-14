/* ==========================================================================
   PDFCraft Studio — Precision Edit PDF Engine
   Features:
   - In-place Original Text Editing with smart background color sampling
   - Smart Snap Guides (center, margins, element-to-element) & Grid overlay
   - Full precision tools: Text, Whiteout, Highlight, Rect, Ellipse, Line, Pen, Image, Signature, Stamps
   - Page management: Reorder, Rotate, Duplicate, Add Blank, Delete
   - Full Undo / Redo stack + Keyboard shortcuts + Exact numeric inspector
   - Vector-crisp pdf-lib export supporting all page rotations & word wrapping
   ========================================================================== */
window.PDFEditor = (function () {
  const U = window.PDFCraftUtils;
  const BASE_SCALE = 1.25; // CSS px per PDF pt at 100% zoom

  // Editor state
  const state = {
    pdfBytes: null,          // Original Uint8Array
    pdfJsDoc: null,          // pdf.js DocumentProxy
    fileName: 'dokumen.pdf',
    pages: [],               // [{ id, sourcePageIndex (0-based or null if blank), width, height, userRotation (0/90/180/270), elements: [], origTextBlocks: null }]
    currentPageIdx: 0,
    zoom: 1.0,
    tool: 'editText',        // editText (Word mode default!) | select | text | whiteout | highlight | rect | ellipse | line | draw
    selectedId: null,
    editingTextId: null,
    showTextBounds: true,
    isSwitchingFocus: false,
    snapEnabled: true,
    gridEnabled: false,
    defaults: {
      color: '#111827',
      fontSize: 14,
      strokeWidth: 2,
    },
    history: [],
    historyIdx: -1,
    nextId: 1,
    // Interactive drag/draw state
    isDrawing: false,
    drawStart: null,
    drawPoints: [],
    // Signature modal state
    signTab: 'draw',
    signColor: '#0F172A',
    signUploadDataUrl: null,
  };

  // DOM Cache
  const dom = {};

  function cacheDom() {
    const ids = [
      'editorUploadView', 'editorWorkspace', 'editorDropzone', 'editorFileInput',
      'editorChooseBtn', 'editorSampleBtn', 'edNewFileBtn', 'edUndoBtn', 'edRedoBtn',
      'editorToolsGroup', 'edImageToolBtn', 'edImageInput', 'edSignToolBtn',
      'edStampDropdownBtn', 'edStampMenu', 'edSnapToggle', 'edGridToggle',
      'edZoomOut', 'edZoomIn', 'edZoomFit', 'edZoomLabel', 'edExportBtn',
      'edPageCount', 'edAddBlankPageBtn', 'edPageThumbs', 'editorStageScroll',
      'pageCanvasWrapper', 'pdfRenderCanvas', 'gridOverlay', 'originalTextLayer',
      'elementsLayer', 'drawPreviewSvg', 'snapGuidesLayer', 'editorHintText',
      'edFileNameBadge', 'inspectorPageInfo', 'inspectorElementPanel',
      'wordFormatBar', 'wfFontFamily', 'wfSizeDown', 'wfFontSize', 'wfSizeUp',
      'wfBold', 'wfItalic', 'wfColor', 'wfUnlockAllBtn', 'wfShowBoundsBtn', 'wfResetTextBtn',
      'inspPageNum', 'inspPageSize', 'inspPageRot', 'inspElemCount',
      'inspRotateLeftBtn', 'inspRotateRightBtn', 'defaultColorSwatches',
      'defaultColorPicker', 'defaultFontSize', 'defaultFontSizeVal',
      'defaultStrokeWidth', 'defaultStrokeVal',
      'propX', 'propY', 'propW', 'propH',
      'propTextSection', 'propDetectedFontHint', 'propFontFamily', 'propFontSize', 'propTextColor',
      'propBoldBtn', 'propItalicBtn', 'propHasBg', 'propBgColor', 'propLineHeight',
      'propStyleSection', 'propStrokeWrap', 'propFillWrap', 'propStrokeWidthWrap',
      'propStrokeColor', 'propHasFill', 'propFillColor', 'propStrokeWidth',
      'propStrokeWidthVal', 'propOpacity', 'propOpacityVal',
      'propBringFrontBtn', 'propSendBackBtn', 'propDuplicateBtn', 'propDeleteBtn',
      'signatureModal', 'closeSignModal', 'cancelSignModal', 'applySignBtn',
      'signModalTabs', 'signTabDraw', 'signTabType', 'signTabUpload',
      'signatureCanvas', 'clearSignCanvasBtn', 'signTypeInput', 'signTypePreview',
      'signUploadZone', 'signUploadInput', 'signUploadPreview',
    ];
    ids.forEach(id => { dom[id] = document.getElementById(id); });
  }

  function getScale() {
    return state.zoom * BASE_SCALE;
  }

  function currentPage() {
    return state.pages[state.currentPageIdx] || null;
  }

  function selectedElement() {
    const page = currentPage();
    if (!page || !state.selectedId) return null;
    return page.elements.find(e => e.id === state.selectedId) || null;
  }

  function cloneStateSnapshot() {
    return JSON.stringify({
      pages: state.pages.map(p => ({
        id: p.id,
        sourcePageIndex: p.sourcePageIndex,
        baseWidth: p.baseWidth,
        baseHeight: p.baseHeight,
        width: p.width,
        height: p.height,
        userRotation: p.userRotation,
        elements: p.elements,
      })),
      currentPageIdx: state.currentPageIdx,
    });
  }

  function pushHistory() {
    const snap = cloneStateSnapshot();
    if (state.historyIdx >= 0 && state.history[state.historyIdx] === snap) return;
    state.history = state.history.slice(0, state.historyIdx + 1);
    state.history.push(snap);
    if (state.history.length > 50) state.history.shift();
    state.historyIdx = state.history.length - 1;
    updateUndoRedoButtons();
  }

  function restoreSnapshot(snapStr) {
    const parsed = JSON.parse(snapStr);
    // Preserve origTextBlocks cache per page id if available
    const textCache = {};
    state.pages.forEach(p => { textCache[p.id] = p.origTextBlocks; });
    state.pages = parsed.pages.map(p => ({
      ...p,
      origTextBlocks: textCache[p.id] || null,
    }));
    state.currentPageIdx = Math.min(parsed.currentPageIdx, Math.max(0, state.pages.length - 1));
    state.selectedId = null;
    state.editingTextId = null;
    renderThumbnails();
    renderCurrentPage();
    updateUndoRedoButtons();
  }

  function updateUndoRedoButtons() {
    dom.edUndoBtn.disabled = state.historyIdx <= 0;
    dom.edRedoBtn.disabled = state.historyIdx >= state.history.length - 1;
  }

  function undo() {
    if (state.historyIdx <= 0) return;
    state.historyIdx--;
    restoreSnapshot(state.history[state.historyIdx]);
  }

  function redo() {
    if (state.historyIdx >= state.history.length - 1) return;
    state.historyIdx++;
    restoreSnapshot(state.history[state.historyIdx]);
  }

  /* ==================== LOAD PDF ==================== */
  async function loadPdf(uint8Array, fileName = 'dokumen.pdf') {
    try {
      U.showLoading('Memuat dokumen PDF...');
      const pdfJsDoc = await U.loadPdfJsDocument(uint8Array);
      state.pdfBytes = new Uint8Array(uint8Array);
      state.pdfJsDoc = pdfJsDoc;
      state.fileName = fileName;
      state.pages = [];
      state.currentPageIdx = 0;
      state.selectedId = null;
      state.editingTextId = null;
      state.history = [];
      state.historyIdx = -1;

      for (let i = 1; i <= pdfJsDoc.numPages; i++) {
        const page = await pdfJsDoc.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        state.pages.push({
          id: 'pg_' + (state.nextId++),
          sourcePageIndex: i - 1,
          baseWidth: vp.width,
          baseHeight: vp.height,
          width: vp.width,
          height: vp.height,
          userRotation: 0,
          elements: [],
          origTextBlocks: null,
        });
      }

      dom.editorUploadView.classList.add('hidden');
      dom.editorWorkspace.classList.remove('hidden');
      dom.edFileNameBadge.textContent = fileName;
      dom.edFileNameBadge.title = fileName;

      pushHistory();
      setTool('editText');
      await renderThumbnails();
      await renderCurrentPage();
      fitToWidth();
      U.toast(`"${fileName}" siap! Klik teks mana saja untuk langsung mengedit seperti Word.`, 'success');
    } catch (err) {
      console.error(err);
      U.toast('Gagal membaca file PDF. Pastikan file valid dan tidak terenkripsi.', 'error');
    } finally {
      U.hideLoading();
    }
  }

  /* ==================== PAGE THUMBNAILS ==================== */
  async function renderThumbnails() {
    dom.edPageCount.textContent = state.pages.length;
    dom.edPageThumbs.innerHTML = '';

    for (let idx = 0; idx < state.pages.length; idx++) {
      const p = state.pages[idx];
      const card = document.createElement('div');
      card.className = 'page-thumb-card' + (idx === state.currentPageIdx ? ' active' : '');
      card.dataset.idx = idx;

      const canvasWrap = document.createElement('div');
      canvasWrap.className = 'thumb-canvas-wrap';
      const thumbCanvas = document.createElement('canvas');
      canvasWrap.appendChild(thumbCanvas);

      const footer = document.createElement('div');
      footer.className = 'thumb-footer';
      footer.innerHTML = `
        <span>Hal. ${idx + 1}</span>
        <div class="thumb-actions">
          <button class="thumb-act-btn" data-act="up" title="Geser Naik"><i data-lucide="arrow-up"></i></button>
          <button class="thumb-act-btn" data-act="down" title="Geser Turun"><i data-lucide="arrow-down"></i></button>
          <button class="thumb-act-btn" data-act="dup" title="Duplikat Halaman"><i data-lucide="copy"></i></button>
          <button class="thumb-act-btn danger" data-act="del" title="Hapus Halaman"><i data-lucide="trash-2"></i></button>
        </div>
      `;

      card.appendChild(canvasWrap);
      card.appendChild(footer);
      dom.edPageThumbs.appendChild(card);

      card.addEventListener('click', (e) => {
        const actBtn = e.target.closest('.thumb-act-btn');
        if (actBtn) {
          e.stopPropagation();
          handlePageAction(idx, actBtn.dataset.act);
          return;
        }
        if (state.currentPageIdx !== idx) {
          state.currentPageIdx = idx;
          state.selectedId = null;
          state.editingTextId = null;
          renderCurrentPage();
          highlightActiveThumb();
        }
      });

      // Render thumbnail asynchronously
      renderPageToCanvas(p, thumbCanvas, 128 / Math.max(p.width, 1));
    }
    if (window.lucide) window.lucide.createIcons({ root: dom.edPageThumbs });
  }

  function highlightActiveThumb() {
    dom.edPageThumbs.querySelectorAll('.page-thumb-card').forEach((c, i) => {
      c.classList.toggle('active', i === state.currentPageIdx);
    });
  }

  async function renderPageToCanvas(pageObj, canvas, scale) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.round(pageObj.width * scale);
    const cssH = Math.round(pageObj.height * scale);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);

    if (pageObj.sourcePageIndex !== null && state.pdfJsDoc) {
      const pdfPage = await state.pdfJsDoc.getPage(pageObj.sourcePageIndex + 1);
      const totalRot = ((pdfPage.rotate || 0) + pageObj.userRotation) % 360;
      const vp = pdfPage.getViewport({ scale, rotation: totalRot });
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
  }

  function handlePageAction(idx, action) {
    if (action === 'up' && idx > 0) {
      [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
      state.currentPageIdx = idx - 1;
    } else if (action === 'down' && idx < state.pages.length - 1) {
      [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
      state.currentPageIdx = idx + 1;
    } else if (action === 'dup') {
      const src = state.pages[idx];
      const copy = JSON.parse(JSON.stringify({
        ...src,
        origTextBlocks: null,
      }));
      copy.id = 'pg_' + (state.nextId++);
      copy.elements.forEach(el => { el.id = 'el_' + (state.nextId++); });
      state.pages.splice(idx + 1, 0, copy);
      state.currentPageIdx = idx + 1;
    } else if (action === 'del') {
      if (state.pages.length <= 1) {
        U.toast('Minimal harus ada 1 halaman di dokumen.', 'error');
        return;
      }
      state.pages.splice(idx, 1);
      state.currentPageIdx = Math.min(state.currentPageIdx, state.pages.length - 1);
    } else {
      return;
    }
    state.selectedId = null;
    pushHistory();
    renderThumbnails();
    renderCurrentPage();
  }

  function addBlankPage() {
    const ref = currentPage();
    const w = ref ? ref.width : 595.28;
    const h = ref ? ref.height : 841.89;
    state.pages.splice(state.currentPageIdx + 1, 0, {
      id: 'pg_' + (state.nextId++),
      sourcePageIndex: null,
      baseWidth: w,
      baseHeight: h,
      width: w,
      height: h,
      userRotation: 0,
      elements: [],
      origTextBlocks: [],
    });
    state.currentPageIdx++;
    state.selectedId = null;
    pushHistory();
    renderThumbnails();
    renderCurrentPage();
    U.toast('Halaman kosong ditambahkan.', 'success');
  }

  function rotateCurrentPage(delta) {
    const page = currentPage();
    if (!page) return;
    page.userRotation = (page.userRotation + delta + 360) % 360;
    const swapped = page.userRotation === 90 || page.userRotation === 270;
    page.width = swapped ? page.baseHeight : page.baseWidth;
    page.height = swapped ? page.baseWidth : page.baseHeight;
    page.origTextBlocks = null; // Force re-extract in new orientation
    pushHistory();
    renderThumbnails();
    renderCurrentPage();
  }

  /* ==================== RENDER CURRENT PAGE ==================== */
  async function renderCurrentPage() {
    const page = currentPage();
    if (!page) return;
    const scale = getScale();
    const cssW = Math.round(page.width * scale);
    const cssH = Math.round(page.height * scale);

    dom.pageCanvasWrapper.style.width = cssW + 'px';
    dom.pageCanvasWrapper.style.height = cssH + 'px';
    dom.edZoomLabel.textContent = Math.round(state.zoom * 100) + '%';

    // Grid size matches 10pt intervals
    const gridPx = Math.max(8, Math.round(10 * scale));
    dom.gridOverlay.style.backgroundSize = `${gridPx}px ${gridPx}px`;
    dom.gridOverlay.classList.toggle('hidden', !state.gridEnabled);

    await renderPageToCanvas(page, dom.pdfRenderCanvas, scale);
    await ensureOriginalTextBlocks(page);
    renderOriginalTextLayer();
    renderElementsLayer();
    updateInspector();
  }

  /* ==================== DETECT REAL PDF FONT FAMILY & STYLE ==================== */
  function detectPdfFontInfo(pdfPage, stylesMap, fontKey, str, width, fontHeight) {
    const style = (stylesMap && stylesMap[fontKey]) || {};
    let realName = '';
    let isBold = false;
    let isItalic = false;

    try {
      if (pdfPage && pdfPage.commonObjs && pdfPage.commonObjs.has(fontKey)) {
        const fontObj = pdfPage.commonObjs.get(fontKey);
        if (fontObj) {
          realName = String(fontObj.name || '');
          if (fontObj.bold) isBold = true;
          if (fontObj.italic) isItalic = true;
        }
      }
    } catch (_) { /* ignore if not yet resolved */ }

    const styleFamily = String(style.fontFamily || '');
    const combined = `${realName} ${styleFamily} ${fontKey}`.toLowerCase();

    if (/bold|black|heavy|semibold|demi|medi|-b\b|_b\b/.test(combined)) isBold = true;
    if (/italic|oblique|slant|-i\b|_i\b/.test(combined)) isItalic = true;

    let family = 'Helvetica';
    const isMonoName = /courier|mono|consolas|lucida\s*console|menlo|inconsolata|fixed|typewriter|ocr|dotmatrix|liberationmono|dejavusansmono/.test(combined);
    const isSerifName = !/sans-serif|sans\b/.test(combined) &&
      /times|serif|garamond|georgia|cambria|palatino|bookman|century|minion|baskerville|liberationserif/.test(combined);

    if (isMonoName) {
      family = 'Courier';
    } else if (isSerifName) {
      family = 'TimesRoman';
    } else if (str && str.length >= 6 && fontHeight > 0 && width > 0) {
      // Fallback metric heuristic for unnamed subset monospace fonts (Courier advance is ~0.60em)
      const avgRatio = (width / str.length) / fontHeight;
      const hasNarrowChars = /[iIl1.,:;]/.test(str);
      if (hasNarrowChars && avgRatio >= 0.57 && avgRatio <= 0.63) {
        family = 'Courier';
      }
    }

    // Clean display name (strip 6-char PDF subset prefix like "ABCDEE+")
    const cleanRealName = realName.replace(/^[A-Z]{6}\+/, '') || styleFamily || family;
    return {
      family,
      bold: isBold,
      italic: isItalic,
      ascent: typeof style.ascent === 'number' && style.ascent > 0.5 && style.ascent < 1.2 ? style.ascent : 0.85,
      detectedLabel: cleanRealName,
    };
  }

  /* ==================== EXTRACT & MERGE ORIGINAL PDF TEXT ==================== */
  async function ensureOriginalTextBlocks(pageObj) {
    if (pageObj.origTextBlocks !== null) return;
    if (pageObj.sourcePageIndex === null || !state.pdfJsDoc) {
      pageObj.origTextBlocks = [];
      return;
    }
    try {
      const pdfPage = await state.pdfJsDoc.getPage(pageObj.sourcePageIndex + 1);
      const totalRot = ((pdfPage.rotate || 0) + pageObj.userRotation) % 360;
      const vp = pdfPage.getViewport({ scale: 1, rotation: totalRot });
      const textContent = await pdfPage.getTextContent();

      // Convert each text item into top-left PDF-point bounding box
      const rawItems = [];
      for (const item of textContent.items) {
        if (!item.str || !item.str.trim()) continue;
        const tx = window.pdfjsLib.Util.transform(vp.transform, item.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 12;
        const fontInfo = detectPdfFontInfo(pdfPage, textContent.styles, item.fontName, item.str, item.width, fontHeight);
        const x = tx[4];
        const baselineY = tx[5];
        const y = baselineY - fontHeight * fontInfo.ascent;
        const w = Math.max(item.width || fontHeight * item.str.length * (fontInfo.family === 'Courier' ? 0.6 : 0.5), 6);
        const h = fontHeight * 1.18;
        rawItems.push({
          str: item.str,
          x,
          y,
          w,
          h,
          baselineY,
          fontSize: Math.round(fontHeight * 2) / 2,
          fontFamily: fontInfo.family,
          ascent: fontInfo.ascent,
          detectedLabel: fontInfo.detectedLabel,
          bold: fontInfo.bold,
          italic: fontInfo.italic,
        });
      }

      // Sort top-to-bottom, left-to-right, deduplicate layered/fake-bold PDF items,
      // then merge contiguous phrases on the same line
      rawItems.sort((a, b) => {
        if (Math.abs(a.baselineY - b.baselineY) > Math.min(a.fontSize, b.fontSize) * 0.45) {
          return a.baselineY - b.baselineY;
        }
        return a.x - b.x;
      });

      // Deduplicate identical/overlapping PDF text layers (common in fake-bold / OCR PDFs)
      const deduped = [];
      for (const it of rawItems) {
        const dup = deduped.find(prev =>
          Math.abs(prev.baselineY - it.baselineY) <= Math.min(prev.fontSize, it.fontSize) * 0.35 &&
          Math.abs(prev.x - it.x) <= 3 &&
          (prev.str.trim() === it.str.trim() || (Math.abs(prev.w - it.w) <= 4 && prev.str.includes(it.str.trim())))
        );
        if (dup) {
          // Fake-bold in PDFs draws the exact text twice slightly offset
          if (Math.abs(dup.x - it.x) > 0.05 || Math.abs(dup.baselineY - it.baselineY) > 0.05) {
            dup.bold = true;
          }
          dup.w = Math.max(dup.w, it.w);
          continue;
        }
        deduped.push(it);
      }

      const merged = [];
      for (const it of deduped) {
        const last = merged[merged.length - 1];
        const maxMergeGap = it.fontFamily === 'Courier'
          ? Math.max(it.fontSize * 1.0, 9)
          : Math.max(it.fontSize * 1.15, 11);

        if (
          last &&
          last.fontFamily === it.fontFamily &&
          last.bold === it.bold &&
          Math.abs(it.baselineY - last.baselineY) <= Math.min(it.fontSize, last.fontSize) * 0.4 &&
          Math.abs(it.fontSize - last.fontSize) <= 1.5 &&
          it.x >= last.x + last.w - 4 &&
          it.x - (last.x + last.w) <= maxMergeGap
        ) {
          const gap = it.x - (last.x + last.w);
          let sep = '';
          if (gap > it.fontSize * 0.18 && !last.str.endsWith(' ') && !it.str.startsWith(' ')) {
            if (it.fontFamily === 'Courier') {
              const spaces = Math.max(1, Math.round(gap / (it.fontSize * 0.6)));
              sep = ' '.repeat(spaces);
            } else {
              sep = ' ';
            }
          }
          last.str += sep + it.str;
          last.w = Math.max(last.w, (it.x + it.w) - last.x);
          last.h = Math.max(last.h, it.h);
        } else {
          merged.push({ ...it });
        }
      }
      pageObj.origTextBlocks = merged;
    } catch (err) {
      console.warn('Text extraction warning:', err);
      pageObj.origTextBlocks = [];
    }
  }

  const _measureCanvas = document.createElement('canvas');
  function measureTextWidthPt(text, el) {
    const ctx = _measureCanvas.getContext('2d');
    const weight = el.bold ? '700' : '400';
    const style = el.italic ? 'italic' : 'normal';
    ctx.font = `${style} ${weight} ${el.fontSize || 12}px ${cssFontFamily(el.fontFamily)}`;
    return ctx.measureText(text || '').width;
  }

  function computeBlockMaxAutoW(page, blk) {
    // Allow text to grow horizontally up to the next sibling block on the same line, or page right margin
    let limitX = page.width - 18;
    if (page.origTextBlocks) {
      for (const other of page.origTextBlocks) {
        if (other === blk) continue;
        const sameLine = Math.abs(other.baselineY - blk.baselineY) <= Math.max(blk.fontSize, other.fontSize) * 0.55;
        if (sameLine && other.x > blk.x + blk.w + 4) {
          limitX = Math.min(limitX, other.x - 6);
        }
      }
    }
    return Math.max(blk.w + 24, limitX - Math.max(0, blk.x - 2));
  }

  function getConvertedBlockIndices(page) {
    const set = new Set();
    if (!page) return set;
    page.elements.forEach(el => {
      if (typeof el.origBlockIdx === 'number') set.add(el.origBlockIdx);
    });
    return set;
  }

  function cleanupUntouchedOriginalEdit(elId) {
    const page = currentPage();
    if (!page || !elId) return false;
    const idx = page.elements.findIndex(e => e.id === elId);
    if (idx === -1) return false;
    const el = page.elements[idx];
    if (el.isOriginalEdit && !el.keepUnlocked && !el.styleModified && el.text === el.originalText) {
      page.elements.splice(idx, 1);
      if (state.selectedId === elId) state.selectedId = null;
      return true;
    }
    return false;
  }

  function renderOriginalTextLayer() {
    const page = currentPage();
    dom.originalTextLayer.innerHTML = '';
    const isEditTextMode = state.tool === 'editText';
    dom.originalTextLayer.classList.toggle('active-mode', isEditTextMode);
    dom.originalTextLayer.classList.toggle('show-bounds', isEditTextMode && state.showTextBounds);
    if (!isEditTextMode || !page || !page.origTextBlocks) return;

    const converted = getConvertedBlockIndices(page);
    const scale = getScale();
    page.origTextBlocks.forEach((blk, blkIdx) => {
      if (converted.has(blkIdx)) return; // Already converted to live editable element
      const div = document.createElement('div');
      div.className = 'orig-text-box';
      div.dataset.blkIdx = blkIdx;
      div.style.left = ((blk.x - 2) * scale) + 'px';
      div.style.top = ((blk.y - 1) * scale) + 'px';
      div.style.width = ((blk.w + 6) * scale) + 'px';
      div.style.height = ((blk.h + 2) * scale) + 'px';
      div.title = `Klik untuk langsung mengedit (${blk.fontFamily}, ${blk.fontSize} pt)`;

      div.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        convertOriginalBlockToEditable(blk, blkIdx, {
          clientX: e.clientX,
          clientY: e.clientY,
          keepUnlocked: false,
          focus: true,
        });
      });
      dom.originalTextLayer.appendChild(div);
    });
  }

  function createElementFromOriginalBlock(page, blk, blkIdx, keepUnlocked = false) {
    const scale = getScale();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const bgHex = U.sampleBackgroundColor(
      dom.pdfRenderCanvas,
      (blk.x - 2) * scale * dpr,
      (blk.y - 1) * scale * dpr,
      (blk.w + 6) * scale * dpr,
      (blk.h + 2) * scale * dpr
    );
    const textColor = U.sampleTextColor(
      dom.pdfRenderCanvas,
      blk.x * scale * dpr,
      blk.y * scale * dpr,
      blk.w * scale * dpr,
      blk.h * scale * dpr,
      bgHex
    );

    const coverW = Math.max(Math.ceil(blk.w + 8), 24);
    const coverH = Math.max(Math.ceil(blk.h + 3), 15);
    const maxAutoW = computeBlockMaxAutoW(page, blk);

    return {
      id: 'el_' + (state.nextId++),
      type: 'text',
      isOriginalEdit: true,
      origBlockIdx: blkIdx,
      originalText: blk.str,
      keepUnlocked: !!keepUnlocked,
      styleModified: false,
      origCoverW: coverW,
      origCoverH: coverH,
      maxAutoW,
      x: Math.max(0, blk.x - 2),
      y: Math.max(0, blk.y - 1),
      w: coverW,
      h: coverH,
      text: blk.str,
      fontFamily: blk.fontFamily || 'Helvetica',
      ascent: blk.ascent || 0.85,
      detectedFontLabel: blk.detectedLabel || '',
      fontSize: Math.max(5, Math.round(blk.fontSize * 2) / 2),
      bold: !!blk.bold,
      italic: !!blk.italic,
      align: 'left',
      lineHeight: 1.18,
      color: textColor,
      hasBg: true,
      bgColor: bgHex,
      opacity: 1,
    };
  }

  function convertOriginalBlockToEditable(blk, blkIdx, opts = {}) {
    const page = currentPage();
    if (!page) return null;

    state.isSwitchingFocus = true;
    const prevEditId = state.editingTextId;
    if (prevEditId) cleanupUntouchedOriginalEdit(prevEditId);

    // Check if already converted (by origBlockIdx OR overlapping identical coordinates)
    let el = page.elements.find(e =>
      e.origBlockIdx === blkIdx ||
      (e.type === 'text' && Math.abs(e.x - Math.max(0, blk.x - 2)) <= 3 && Math.abs(e.y - Math.max(0, blk.y - 1)) <= 3)
    );
    if (!el) {
      el = createElementFromOriginalBlock(page, blk, blkIdx, !!opts.keepUnlocked);
      page.elements.push(el);
    }

    // Stay in editText (Word) mode so user can keep clicking and typing anywhere!
    state.selectedId = el.id;
    state.editingTextId = el.id;
    renderOriginalTextLayer();
    renderElementsLayer();
    updateInspector();
    if (opts.focus !== false) {
      focusEditingText(el.id, opts.clientX, opts.clientY, !!opts.selectAll);
    }
    setTimeout(() => { state.isSwitchingFocus = false; }, 30);
    return el;
  }

  function unlockAllTextOnCurrentPage() {
    const page = currentPage();
    if (!page || !page.origTextBlocks || !page.origTextBlocks.length) {
      U.toast('Tidak ada teks bawaan yang terdeteksi di halaman ini.', 'info');
      return;
    }
    const converted = getConvertedBlockIndices(page);
    let added = 0;
    page.origTextBlocks.forEach((blk, idx) => {
      if (!converted.has(idx)) {
        const el = createElementFromOriginalBlock(page, blk, idx, true);
        page.elements.push(el);
        added++;
      } else {
        const existing = page.elements.find(e => e.origBlockIdx === idx);
        if (existing) existing.keepUnlocked = true;
      }
    });
    if (state.tool !== 'editText') setTool('editText');
    pushHistory();
    renderOriginalTextLayer();
    renderElementsLayer();
    updateInspector();
    U.toast(
      added > 0
        ? `Semua ${page.origTextBlocks.length} blok teks di halaman ini sekarang aktif & siap diketik seperti Word!`
        : 'Seluruh teks di halaman ini sudah aktif & siap diedit.',
      'success'
    );
  }

  function resetSelectedOriginalText() {
    const page = currentPage();
    const el = selectedElement();
    if (!page || !el || !el.isOriginalEdit) return;
    page.elements = page.elements.filter(e => e.id !== el.id);
    state.selectedId = null;
    state.editingTextId = null;
    pushHistory();
    renderOriginalTextLayer();
    renderElementsLayer();
    updateInspector();
    U.toast('Baris dikembalikan ke teks PDF aslinya.', 'info');
  }

  function jumpToAdjacentTextBlock(currentEl, direction = 1) {
    const page = currentPage();
    if (!page) return;
    // Build ordered list of all text targets (converted elements + untouched origTextBlocks)
    const converted = getConvertedBlockIndices(page);
    const items = [];
    page.elements.forEach(el => {
      if (el.type === 'text') items.push({ kind: 'el', y: el.y, x: el.x, el });
    });
    if (page.origTextBlocks) {
      page.origTextBlocks.forEach((blk, blkIdx) => {
        if (!converted.has(blkIdx)) items.push({ kind: 'orig', y: blk.y, x: blk.x, blk, blkIdx });
      });
    }
    items.sort((a, b) => (Math.abs(a.y - b.y) > 5 ? a.y - b.y : a.x - b.x));
    const curIdx = items.findIndex(it => it.kind === 'el' && it.el.id === currentEl.id);
    if (curIdx === -1 || items.length <= 1) return;
    const nextItem = items[(curIdx + direction + items.length) % items.length];

    if (nextItem.kind === 'orig') {
      convertOriginalBlockToEditable(nextItem.blk, nextItem.blkIdx, { focus: true, selectAll: true });
    } else {
      state.isSwitchingFocus = true;
      cleanupUntouchedOriginalEdit(currentEl.id);
      state.selectedId = nextItem.el.id;
      state.editingTextId = nextItem.el.id;
      renderOriginalTextLayer();
      renderElementsLayer();
      updateInspector();
      focusEditingText(nextItem.el.id, null, null, true);
      setTimeout(() => { state.isSwitchingFocus = false; }, 30);
    }
  }

  /* ==================== RENDER OVERLAY ELEMENTS ==================== */
  function cssFontFamily(name) {
    if (name === 'TimesRoman') return "'Times New Roman', Times, serif";
    if (name === 'Courier') return "'Courier New', Courier, monospace";
    return "Helvetica, Arial, 'Inter', sans-serif";
  }

  function renderElementsLayer() {
    const page = currentPage();
    dom.elementsLayer.innerHTML = '';
    if (!page) return;
    const scale = getScale();

    page.elements.forEach((el) => {
      const node = document.createElement('div');
      node.className = 'pdf-el';
      node.dataset.id = el.id;
      if (el.id === state.selectedId) node.classList.add('selected');
      if (el.id === state.editingTextId) node.classList.add('editing-text');

      node.style.left = (el.x * scale) + 'px';
      node.style.top = (el.y * scale) + 'px';
      node.style.width = (el.w * scale) + 'px';
      node.style.height = (el.h * scale) + 'px';
      node.style.opacity = el.opacity ?? 1;

      if (el.type === 'text') {
        const isWordMode = state.tool === 'editText';
        if (isWordMode) {
          node.classList.add('word-mode-text');
          if (state.showTextBounds) node.classList.add('show-bounds');
        }
        node.style.background = el.hasBg ? el.bgColor : 'transparent';

        // Small drag grip shown above the box when actively editing in Word mode
        const grip = document.createElement('div');
        grip.className = 'word-drag-grip';
        grip.textContent = '⋮⋮ Geser';
        node.appendChild(grip);

        const content = document.createElement('div');
        content.className = 'pdf-el-text-content';
        content.contentEditable = (el.id === state.editingTextId) ? 'true' : 'false';
        content.spellcheck = false;
        content.style.fontFamily = cssFontFamily(el.fontFamily);
        content.style.fontSize = (el.fontSize * scale) + 'px';
        content.style.fontWeight = el.bold ? '700' : '400';
        content.style.fontStyle = el.italic ? 'italic' : 'normal';
        content.style.textAlign = el.align || 'left';
        content.style.lineHeight = String(el.lineHeight || 1.25);
        content.style.color = el.color || '#111827';
        content.textContent = el.text || '';

        content.addEventListener('input', () => {
          el.text = content.innerText.replace(/\r/g, '');
          // Auto-grow width horizontally like Microsoft Word (up to right margin / next column)
          const lines = (el.text || '').split('\n');
          let maxLinePt = 0;
          for (const ln of lines) {
            maxLinePt = Math.max(maxLinePt, measureTextWidthPt(ln, el));
          }
          const minW = el.origCoverW || 30;
          const maxW = el.maxAutoW || (page.width - el.x - 16);
          const desiredW = Math.max(minW, Math.min(maxW, Math.ceil(maxLinePt + 10)));
          if (desiredW !== el.w) {
            el.w = desiredW;
            node.style.width = (el.w * scale) + 'px';
          }
          // Measure true natural content height (content has height:auto so it NEVER snowballs!)
          const minH = el.origCoverH || 15;
          const naturalH = Math.ceil(content.scrollHeight / scale);
          const neededH = Math.max(minH, naturalH);
          if (neededH !== el.h) {
            el.h = neededH;
            node.style.height = (el.h * scale) + 'px';
          }
          syncNumericCoords(el);
        });

        content.addEventListener('keydown', (ev) => {
          if (ev.key === 'Tab') {
            ev.preventDefault();
            jumpToAdjacentTextBlock(el, ev.shiftKey ? -1 : 1);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            content.blur();
          }
        });

        content.addEventListener('blur', () => {
          setTimeout(() => {
            if (state.isSwitchingFocus) return;
            // Don't drop editing if user clicked a formatting button in the Word ribbon or inspector
            const active = document.activeElement;
            if (active && (active.closest('#wordFormatBar') || active.closest('#inspectorElementPanel'))) {
              return;
            }
            if (state.editingTextId === el.id) {
              state.editingTextId = null;
              const removed = cleanupUntouchedOriginalEdit(el.id);
              if (!removed) pushHistory();
              renderOriginalTextLayer();
              renderElementsLayer();
              updateInspector();
            }
          }, 0);
        });
        node.appendChild(content);
      } else if (el.type === 'whiteout') {
        node.style.background = el.fillColor || '#ffffff';
        node.style.border = el.id === state.selectedId ? 'none' : '1px dashed rgba(148,163,184,0.35)';
      } else if (el.type === 'highlight') {
        node.style.background = el.fillColor || '#FDE047';
        node.style.mixBlendMode = 'multiply';
      } else if (el.type === 'rect') {
        node.style.border = `${Math.max(1, (el.strokeWidth || 2) * scale)}px solid ${el.strokeColor || '#2563EB'}`;
        node.style.background = el.hasFill ? (el.fillColor || '#ffffff') : 'transparent';
        node.style.borderRadius = '2px';
      } else if (el.type === 'ellipse') {
        node.style.border = `${Math.max(1, (el.strokeWidth || 2) * scale)}px solid ${el.strokeColor || '#2563EB'}`;
        node.style.background = el.hasFill ? (el.fillColor || '#ffffff') : 'transparent';
        node.style.borderRadius = '50%';
      } else if (el.type === 'line') {
        const sw = Math.max(1, (el.strokeWidth || 2) * scale);
        const x1 = (el.x1Ratio ?? 0) * el.w * scale;
        const y1 = (el.y1Ratio ?? 0.5) * el.h * scale;
        const x2 = (el.x2Ratio ?? 1) * el.w * scale;
        const y2 = (el.y2Ratio ?? 0.5) * el.h * scale;
        node.innerHTML = `<svg class="el-svg"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${el.strokeColor || '#2563EB'}" stroke-width="${sw}" stroke-linecap="round"/></svg>`;
      } else if (el.type === 'draw') {
        const sw = Math.max(1, (el.strokeWidth || 2) * scale);
        const pts = (el.points || [])
          .map(([rx, ry]) => `${(rx * el.w * scale).toFixed(1)},${(ry * el.h * scale).toFixed(1)}`)
          .join(' ');
        node.innerHTML = `<svg class="el-svg"><polyline points="${pts}" fill="none" stroke="${el.strokeColor || '#111827'}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      } else if (el.type === 'image' || el.type === 'signature') {
        const img = document.createElement('img');
        img.src = el.dataUrl;
        img.alt = el.type;
        node.appendChild(img);
      } else if (el.type === 'stamp') {
        const color = el.strokeColor || '#059669';
        if (el.stampKind === 'check') {
          node.innerHTML = `<svg class="el-svg" viewBox="0 0 40 40"><path d="M8 21 L16.5 29.5 L33 11" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        } else if (el.stampKind === 'cross') {
          node.innerHTML = `<svg class="el-svg" viewBox="0 0 40 40"><path d="M10 10 L30 30 M30 10 L10 30" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"/></svg>`;
        } else {
          node.style.border = `${Math.max(2, 2.2 * scale)}px solid ${color}`;
          node.style.borderRadius = `${Math.round(5 * scale)}px`;
          node.style.display = 'flex';
          node.style.alignItems = 'center';
          node.style.justifyContent = 'center';
          node.style.color = color;
          node.style.fontWeight = '800';
          node.style.letterSpacing = '0.08em';
          node.style.fontSize = `${Math.max(9, el.h * 0.46 * scale)}px`;
          node.textContent = el.label || el.stampKind;
        }
      }

      // Add 8 resize handles
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(dir => {
        const h = document.createElement('div');
        h.className = `resize-handle rh-${dir}`;
        h.dataset.dir = dir;
        node.appendChild(h);
      });

      bindElementPointerEvents(node, el);
      dom.elementsLayer.appendChild(node);
    });
  }

  function focusEditingText(elId, clientX = null, clientY = null, selectAll = false) {
    requestAnimationFrame(() => {
      const node = dom.elementsLayer.querySelector(`.pdf-el[data-id="${elId}"] .pdf-el-text-content`);
      if (!node) return;
      node.focus();
      const sel = window.getSelection();
      if (!sel) return;

      if (selectAll) {
        const range = document.createRange();
        range.selectNodeContents(node);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }

      // Place caret right at the exact character where the user clicked (just like Word!)
      if (typeof clientX === 'number' && typeof clientY === 'number') {
        let range = null;
        if (document.caretRangeFromPoint) {
          range = document.caretRangeFromPoint(clientX, clientY);
        } else if (document.caretPositionFromPoint) {
          const pos = document.caretPositionFromPoint(clientX, clientY);
          if (pos) {
            range = document.createRange();
            range.setStart(pos.offsetNode, pos.offset);
            range.collapse(true);
          }
        }
        if (range && node.contains(range.startContainer)) {
          sel.removeAllRanges();
          sel.addRange(range);
          return;
        }
      }

      // Fallback: place caret at end of text
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    });
  }

  /* ==================== SMART SNAP GUIDES ENGINE ==================== */
  function clearSnapGuides() {
    dom.snapGuidesLayer.innerHTML = '';
  }

  function drawSnapGuides(vLines, hLines) {
    dom.snapGuidesLayer.innerHTML = '';
    const scale = getScale();
    vLines.forEach(xPt => {
      const d = document.createElement('div');
      d.className = 'snap-line vertical';
      d.style.left = (xPt * scale) + 'px';
      dom.snapGuidesLayer.appendChild(d);
    });
    hLines.forEach(yPt => {
      const d = document.createElement('div');
      d.className = 'snap-line horizontal';
      d.style.top = (yPt * scale) + 'px';
      dom.snapGuidesLayer.appendChild(d);
    });
  }

  function applySmartSnapMove(el, targetX, targetY) {
    if (!state.snapEnabled) {
      clearSnapGuides();
      return { x: targetX, y: targetY };
    }
    const page = currentPage();
    const tol = 5;
    const margin = 36;
    const xCandidates = [0, margin, page.width / 2, page.width - margin, page.width];
    const yCandidates = [0, margin, page.height / 2, page.height - margin, page.height];

    page.elements.forEach(other => {
      if (other.id === el.id) return;
      xCandidates.push(other.x, other.x + other.w / 2, other.x + other.w);
      yCandidates.push(other.y, other.y + other.h / 2, other.y + other.h);
    });

    let snapX = targetX;
    let snapY = targetY;
    const vLines = [];
    const hLines = [];

    // Check left, center, right edges of moving element
    const myXPoints = [
      { offset: 0, val: targetX },
      { offset: el.w / 2, val: targetX + el.w / 2 },
      { offset: el.w, val: targetX + el.w },
    ];
    let bestDx = tol + 1;
    let bestV = null;
    for (const mp of myXPoints) {
      for (const c of xCandidates) {
        const diff = Math.abs(mp.val - c);
        if (diff < bestDx) {
          bestDx = diff;
          snapX = c - mp.offset;
          bestV = c;
        }
      }
    }
    if (bestV !== null) {
      vLines.push(bestV);
    } else if (state.gridEnabled) {
      snapX = Math.round(targetX / 10) * 10;
    }

    // Check top, middle, bottom edges
    const myYPoints = [
      { offset: 0, val: targetY },
      { offset: el.h / 2, val: targetY + el.h / 2 },
      { offset: el.h, val: targetY + el.h },
    ];
    let bestDy = tol + 1;
    let bestH = null;
    for (const mp of myYPoints) {
      for (const c of yCandidates) {
        const diff = Math.abs(mp.val - c);
        if (diff < bestDy) {
          bestDy = diff;
          snapY = c - mp.offset;
          bestH = c;
        }
      }
    }
    if (bestH !== null) {
      hLines.push(bestH);
    } else if (state.gridEnabled) {
      snapY = Math.round(targetY / 10) * 10;
    }

    drawSnapGuides(vLines, hLines);
    return { x: Math.round(snapX * 10) / 10, y: Math.round(snapY * 10) / 10 };
  }

  /* ==================== ELEMENT DRAG & RESIZE ==================== */
  function bindElementPointerEvents(node, el) {
    node.addEventListener('dblclick', (e) => {
      if (el.type === 'text') {
        e.stopPropagation();
        // If already editing, let native browser double-click select the word cleanly (never re-render!)
        if (state.editingTextId === el.id) return;
        state.selectedId = el.id;
        state.editingTextId = el.id;
        renderElementsLayer();
        updateInspector();
        focusEditingText(el.id, e.clientX, e.clientY, false);
      }
    });

    node.addEventListener('mousedown', (e) => {
      const isGrip = !!e.target.closest('.word-drag-grip');

      // In Word mode ('editText'), single-clicking any text box immediately places the typing caret!
      if (state.tool === 'editText' && el.type === 'text' && !isGrip) {
        if (state.editingTextId === el.id) {
          e.stopPropagation();
          return; // Normal caret placement / text selection inside active box
        }
        e.preventDefault();
        e.stopPropagation();
        state.isSwitchingFocus = true;
        const prevEditId = state.editingTextId;
        if (prevEditId && prevEditId !== el.id) cleanupUntouchedOriginalEdit(prevEditId);
        state.selectedId = el.id;
        state.editingTextId = el.id;
        renderOriginalTextLayer();
        renderElementsLayer();
        updateInspector();
        focusEditingText(el.id, e.clientX, e.clientY, false);
        setTimeout(() => { state.isSwitchingFocus = false; }, 30);
        return;
      }

      if (state.editingTextId === el.id && !isGrip) {
        e.stopPropagation();
        return; // Allow normal text selection while typing
      }
      if (state.tool !== 'select' && state.tool !== 'editText') return;
      e.stopPropagation();

      if (state.selectedId !== el.id) {
        state.selectedId = el.id;
        state.editingTextId = null;
        renderElementsLayer();
        updateInspector();
      }

      const freshNode = dom.elementsLayer.querySelector(`.pdf-el[data-id="${el.id}"]`);
      const handle = e.target.closest('.resize-handle');
      const scale = getScale();
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { x: el.x, y: el.y, w: el.w, h: el.h };
      let moved = false;

      if (handle) {
        const dir = handle.dataset.dir;
        const onMove = (ev) => {
          moved = true;
          const dx = (ev.clientX - startX) / scale;
          const dy = (ev.clientY - startY) / scale;
          let nx = orig.x, ny = orig.y, nw = orig.w, nh = orig.h;

          if (dir.includes('e')) nw = Math.max(12, orig.w + dx);
          if (dir.includes('s')) nh = Math.max(12, orig.h + dy);
          if (dir.includes('w')) {
            const clampedDx = Math.min(dx, orig.w - 12);
            nx = orig.x + clampedDx;
            nw = orig.w - clampedDx;
          }
          if (dir.includes('n')) {
            const clampedDy = Math.min(dy, orig.h - 12);
            ny = orig.y + clampedDy;
            nh = orig.h - clampedDy;
          }

          // Lock aspect ratio if holding Shift on images/signatures
          if (ev.shiftKey && (el.type === 'image' || el.type === 'signature')) {
            const ratio = orig.w / Math.max(orig.h, 1);
            nh = nw / ratio;
          }

          if (state.gridEnabled && state.snapEnabled) {
            nw = Math.max(12, Math.round(nw / 5) * 5);
            nh = Math.max(12, Math.round(nh / 5) * 5);
          }

          el.x = Math.round(nx * 10) / 10;
          el.y = Math.round(ny * 10) / 10;
          el.w = Math.round(nw * 10) / 10;
          el.h = Math.round(nh * 10) / 10;

          if (freshNode) {
            freshNode.style.left = (el.x * scale) + 'px';
            freshNode.style.top = (el.y * scale) + 'px';
            freshNode.style.width = (el.w * scale) + 'px';
            freshNode.style.height = (el.h * scale) + 'px';
          }
          syncNumericCoords(el);
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          clearSnapGuides();
          if (moved) {
            pushHistory();
            renderElementsLayer();
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      } else {
        const onMove = (ev) => {
          const dx = (ev.clientX - startX) / scale;
          const dy = (ev.clientY - startY) / scale;
          if (!moved && Math.hypot(dx, dy) < 1.5) return;
          moved = true;
          const snapped = applySmartSnapMove(el, orig.x + dx, orig.y + dy);
          el.x = snapped.x;
          el.y = snapped.y;
          if (freshNode) {
            freshNode.style.left = (el.x * scale) + 'px';
            freshNode.style.top = (el.y * scale) + 'px';
          }
          syncNumericCoords(el);
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          clearSnapGuides();
          if (moved) pushHistory();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }
    });
  }

  /* ==================== STAGE CREATION INTERACTIONS ==================== */
  function stagePointFromEvent(e) {
    const rect = dom.pageCanvasWrapper.getBoundingClientRect();
    const scale = getScale();
    return {
      x: Math.max(0, Math.min(currentPage().width, (e.clientX - rect.left) / scale)),
      y: Math.max(0, Math.min(currentPage().height, (e.clientY - rect.top) / scale)),
    };
  }

  function setupStageInteractions() {
    // Double-click empty white space in Word mode to immediately start typing a new text line
    dom.pageCanvasWrapper.addEventListener('dblclick', (e) => {
      if (state.tool !== 'editText') return;
      if (e.target.closest('.pdf-el') || e.target.closest('.orig-text-box')) return;
      const page = currentPage();
      if (!page) return;
      const pt = stagePointFromEvent(e);
      // Never spawn a duplicate text box if clicking on/near an existing text element or original text block
      const nearExistingEl = page.elements.some(el =>
        el.type === 'text' && pt.x >= el.x - 6 && pt.x <= el.x + el.w + 6 && pt.y >= el.y - 6 && pt.y <= el.y + el.h + 6
      );
      const nearOrigBlk = (page.origTextBlocks || []).some(blk =>
        pt.x >= blk.x - 6 && pt.x <= blk.x + blk.w + 6 && pt.y >= blk.y - 6 && pt.y <= blk.y + blk.h + 6
      );
      if (nearExistingEl || nearOrigBlk) return;
      const el = {
        id: 'el_' + (state.nextId++),
        type: 'text',
        x: pt.x,
        y: pt.y,
        w: 180,
        h: Math.max(20, state.defaults.fontSize * 1.5),
        maxAutoW: Math.max(120, page.width - pt.x - 18),
        text: '',
        fontFamily: dom.wfFontFamily ? dom.wfFontFamily.value : 'Helvetica',
        fontSize: dom.wfFontSize ? (parseFloat(dom.wfFontSize.value) || state.defaults.fontSize) : state.defaults.fontSize,
        bold: false,
        italic: false,
        align: 'left',
        lineHeight: 1.25,
        color: dom.wfColor ? dom.wfColor.value : state.defaults.color,
        hasBg: false,
        bgColor: '#ffffff',
        opacity: 1,
      };
      page.elements.push(el);
      state.selectedId = el.id;
      state.editingTextId = el.id;
      pushHistory();
      renderElementsLayer();
      updateInspector();
      focusEditingText(el.id);
    });

    dom.pageCanvasWrapper.addEventListener('mousedown', (e) => {
      const page = currentPage();
      if (!page) return;
      if (e.target.closest('.pdf-el') || e.target.closest('.orig-text-box')) return;

      // Deselect if clicking empty canvas in select or word mode
      if (state.tool === 'select' || state.tool === 'editText') {
        if (state.selectedId || state.editingTextId) {
          const prevEdit = state.editingTextId;
          state.selectedId = null;
          state.editingTextId = null;
          const removed = cleanupUntouchedOriginalEdit(prevEdit);
          if (prevEdit && !removed) pushHistory();
          renderOriginalTextLayer();
          renderElementsLayer();
          updateInspector();
        }
        return;
      }

      const pt = stagePointFromEvent(e);

      // Click-to-place Text Box
      if (state.tool === 'text') {
        const el = {
          id: 'el_' + (state.nextId++),
          type: 'text',
          x: pt.x,
          y: pt.y,
          w: 180,
          h: Math.max(24, state.defaults.fontSize * 1.8),
          text: 'Ketik teks di sini',
          fontFamily: 'Helvetica',
          fontSize: state.defaults.fontSize,
          bold: false,
          italic: false,
          align: 'left',
          lineHeight: 1.25,
          color: state.defaults.color,
          hasBg: false,
          bgColor: '#ffffff',
          opacity: 1,
        };
        page.elements.push(el);
        state.selectedId = el.id;
        state.editingTextId = el.id;
        setTool('select');
        pushHistory();
        renderElementsLayer();
        updateInspector();
        focusEditingText(el.id);
        return;
      }

      // Drag-to-draw tools: whiteout, highlight, rect, ellipse, line, draw
      state.isDrawing = true;
      state.drawStart = pt;
      state.drawPoints = [pt];
      const scale = getScale();

      const onMove = (ev) => {
        if (!state.isDrawing) return;
        const cur = stagePointFromEvent(ev);
        dom.drawPreviewSvg.innerHTML = '';

        if (state.tool === 'draw') {
          state.drawPoints.push(cur);
          const ptsStr = state.drawPoints.map(p => `${(p.x * scale).toFixed(1)},${(p.y * scale).toFixed(1)}`).join(' ');
          dom.drawPreviewSvg.innerHTML = `<polyline points="${ptsStr}" fill="none" stroke="${state.defaults.color}" stroke-width="${state.defaults.strokeWidth * scale}" stroke-linecap="round" stroke-linejoin="round"/>`;
        } else if (state.tool === 'line') {
          dom.drawPreviewSvg.innerHTML = `<line x1="${pt.x * scale}" y1="${pt.y * scale}" x2="${cur.x * scale}" y2="${cur.y * scale}" stroke="${state.defaults.color}" stroke-width="${state.defaults.strokeWidth * scale}" stroke-linecap="round"/>`;
        } else {
          const rx = Math.min(pt.x, cur.x) * scale;
          const ry = Math.min(pt.y, cur.y) * scale;
          const rw = Math.abs(cur.x - pt.x) * scale;
          const rh = Math.abs(cur.y - pt.y) * scale;
          if (state.tool === 'ellipse') {
            dom.drawPreviewSvg.innerHTML = `<ellipse cx="${rx + rw / 2}" cy="${ry + rh / 2}" rx="${rw / 2}" ry="${rh / 2}" fill="rgba(37,99,235,0.08)" stroke="${state.defaults.color}" stroke-width="2" stroke-dasharray="4 3"/>`;
          } else {
            const fill = state.tool === 'highlight' ? 'rgba(253,224,71,0.45)' : state.tool === 'whiteout' ? 'rgba(255,255,255,0.9)' : 'rgba(37,99,235,0.08)';
            dom.drawPreviewSvg.innerHTML = `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="${fill}" stroke="#2563EB" stroke-width="1.5" stroke-dasharray="4 3"/>`;
          }
        }
      };

      const onUp = (ev) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (!state.isDrawing) return;
        state.isDrawing = false;
        dom.drawPreviewSvg.innerHTML = '';

        const cur = stagePointFromEvent(ev);
        let newEl = null;

        if (state.tool === 'draw') {
          if (state.drawPoints.length < 2) return;
          const xs = state.drawPoints.map(p => p.x);
          const ys = state.drawPoints.map(p => p.y);
          const minX = Math.min(...xs);
          const minY = Math.min(...ys);
          const maxX = Math.max(...xs);
          const maxY = Math.max(...ys);
          const w = Math.max(maxX - minX, 6);
          const h = Math.max(maxY - minY, 6);
          newEl = {
            id: 'el_' + (state.nextId++),
            type: 'draw',
            x: minX,
            y: minY,
            w,
            h,
            points: state.drawPoints.map(p => [(p.x - minX) / w, (p.y - minY) / h]),
            strokeColor: state.defaults.color,
            strokeWidth: state.defaults.strokeWidth,
            opacity: 1,
          };
        } else if (state.tool === 'line') {
          const minX = Math.min(pt.x, cur.x);
          const minY = Math.min(pt.y, cur.y);
          const w = Math.max(Math.abs(cur.x - pt.x), 8);
          const h = Math.max(Math.abs(cur.y - pt.y), 8);
          newEl = {
            id: 'el_' + (state.nextId++),
            type: 'line',
            x: minX,
            y: minY,
            w,
            h,
            x1Ratio: (pt.x - minX) / w,
            y1Ratio: (pt.y - minY) / h,
            x2Ratio: (cur.x - minX) / w,
            y2Ratio: (cur.y - minY) / h,
            strokeColor: state.defaults.color,
            strokeWidth: state.defaults.strokeWidth,
            opacity: 1,
          };
        } else {
          const x = Math.min(pt.x, cur.x);
          const y = Math.min(pt.y, cur.y);
          const w = Math.max(Math.abs(cur.x - pt.x), 24);
          const h = Math.max(Math.abs(cur.y - pt.y), state.tool === 'highlight' ? 16 : 20);

          if (state.tool === 'whiteout') {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const sampled = U.sampleBackgroundColor(
              dom.pdfRenderCanvas, x * scale * dpr, y * scale * dpr, w * scale * dpr, h * scale * dpr
            );
            newEl = {
              id: 'el_' + (state.nextId++),
              type: 'whiteout',
              x, y, w, h,
              fillColor: sampled,
              hasFill: true,
              opacity: 1,
            };
          } else if (state.tool === 'highlight') {
            newEl = {
              id: 'el_' + (state.nextId++),
              type: 'highlight',
              x, y, w, h,
              fillColor: '#FDE047',
              hasFill: true,
              opacity: 0.42,
            };
          } else {
            newEl = {
              id: 'el_' + (state.nextId++),
              type: state.tool, // rect or ellipse
              x, y, w, h,
              strokeColor: state.defaults.color,
              strokeWidth: state.defaults.strokeWidth,
              hasFill: false,
              fillColor: '#ffffff',
              opacity: 1,
            };
          }
        }

        if (newEl) {
          page.elements.push(newEl);
          state.selectedId = newEl.id;
          if (state.tool !== 'draw') setTool('select');
          pushHistory();
          renderElementsLayer();
          updateInspector();
        }
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  /* ==================== TOOLS, STAMPS, IMAGES & SIGNATURES ==================== */
  const TOOL_HINTS = {
    editText: 'Mode Word aktif: Klik teks mana saja untuk langsung mengetik (font & warna otomatis sama). Tekan Tab untuk pindah baris, klik ganda area kosong untuk teks baru.',
    select: 'Mode Pilih / Geser: Klik elemen untuk memindahkan dengan Smart Snap Guides atau ubah ukuran lewat titik sudut.',
    text: 'Klik di mana saja pada halaman PDF untuk menambahkan kotak teks baru.',
    whiteout: 'Tarik kotak di atas teks/gambar yang ingin ditutup rapi (warna latar disesuaikan otomatis).',
    highlight: 'Tarik area stabilo untuk menyorot bagian penting dokumen.',
    rect: 'Tarik pada halaman untuk membuat bentuk kotak / persegi.',
    ellipse: 'Tarik pada halaman untuk membuat lingkaran / elips.',
    line: 'Tarik dari titik awal ke titik akhir untuk menggambar garis lurus.',
    draw: 'Tahan dan geser mouse untuk mencoret bebas dengan pena.',
  };

  function setTool(toolName) {
    state.tool = toolName;
    if (toolName !== 'select' && toolName !== 'editText') {
      state.editingTextId = null;
    }
    updateToolButtons();
    dom.editorHintText.textContent = TOOL_HINTS[toolName] || TOOL_HINTS.editText;
    dom.pageCanvasWrapper.style.cursor =
      toolName === 'select' ? 'default' :
      toolName === 'text' || toolName === 'editText' ? 'text' : 'crosshair';
    renderOriginalTextLayer();
    renderElementsLayer();
    syncWordFormatBar();
  }

  function updateToolButtons() {
    dom.editorToolsGroup.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tool === state.tool);
    });
  }

  function addStamp(kind) {
    const page = currentPage();
    if (!page) return;
    const defs = {
      check: { w: 32, h: 32, color: '#059669', label: '✓' },
      cross: { w: 32, h: 32, color: '#DC2626', label: '✗' },
      APPROVED: { w: 120, h: 36, color: '#059669', label: 'DISETUJUI' },
      PAID: { w: 105, h: 36, color: '#2563EB', label: 'LUNAS' },
      CONFIDENTIAL: { w: 125, h: 36, color: '#DC2626', label: 'RAHASIA' },
      DRAFT: { w: 105, h: 36, color: '#D97706', label: 'DRAFT' },
    };
    const d = defs[kind] || defs.APPROVED;
    const el = {
      id: 'el_' + (state.nextId++),
      type: 'stamp',
      stampKind: kind,
      label: d.label,
      x: Math.round((page.width - d.w) / 2),
      y: Math.round((page.height - d.h) / 3),
      w: d.w,
      h: d.h,
      strokeColor: d.color,
      opacity: 0.92,
    };
    page.elements.push(el);
    state.selectedId = el.id;
    setTool('select');
    pushHistory();
    renderElementsLayer();
    updateInspector();
  }

  function insertImageDataUrl(dataUrl, type = 'image') {
    const page = currentPage();
    if (!page) return;
    const img = new Image();
    img.onload = () => {
      const maxW = type === 'signature' ? 165 : Math.min(240, page.width * 0.55);
      const ratio = img.naturalHeight / Math.max(img.naturalWidth, 1);
      const w = Math.min(maxW, img.naturalWidth);
      const h = Math.max(20, w * ratio);
      const el = {
        id: 'el_' + (state.nextId++),
        type,
        dataUrl,
        x: Math.round((page.width - w) / 2),
        y: Math.round((page.height - h) / 2),
        w: Math.round(w),
        h: Math.round(h),
        opacity: 1,
      };
      page.elements.push(el);
      state.selectedId = el.id;
      setTool('select');
      pushHistory();
      renderElementsLayer();
      updateInspector();
      U.toast(type === 'signature' ? 'Tanda tangan disisipkan!' : 'Gambar berhasil disisipkan!', 'success');
    };
    img.src = dataUrl;
  }

  /* ==================== INSPECTOR PANEL ==================== */
  function syncNumericCoords(el) {
    if (!el || state.selectedId !== el.id) return;
    dom.propX.value = Math.round(el.x);
    dom.propY.value = Math.round(el.y);
    dom.propW.value = Math.round(el.w);
    dom.propH.value = Math.round(el.h);
  }

  function syncWordFormatBar() {
    if (!dom.wordFormatBar) return;
    const el = selectedElement();
    const isText = el && el.type === 'text';
    const showBar = state.tool === 'editText' || isText;
    dom.wordFormatBar.classList.toggle('hidden', !showBar);
    if (!showBar) return;

    dom.wfShowBoundsBtn.classList.toggle('active', state.showTextBounds);
    dom.wfResetTextBtn.classList.toggle('hidden', !(isText && el.isOriginalEdit));

    if (isText) {
      dom.wfFontFamily.value = el.fontFamily || 'Helvetica';
      dom.wfFontSize.value = el.fontSize || 12;
      dom.wfBold.classList.toggle('active', !!el.bold);
      dom.wfItalic.classList.toggle('active', !!el.italic);
      dom.wfColor.value = el.color || '#111827';
      dom.wordFormatBar.querySelectorAll('[data-wf-align]').forEach(b => {
        b.classList.toggle('active', b.dataset.wfAlign === (el.align || 'left'));
      });
    } else {
      dom.wfBold.classList.remove('active');
      dom.wfItalic.classList.remove('active');
      dom.wordFormatBar.querySelectorAll('[data-wf-align]').forEach(b => b.classList.remove('active'));
    }
  }

  function updateInspector() {
    const page = currentPage();
    if (!page) return;

    dom.inspPageNum.textContent = `${state.currentPageIdx + 1} / ${state.pages.length}`;
    dom.inspPageSize.textContent = `${U.ptToMm(page.width)} × ${U.ptToMm(page.height)} mm`;
    dom.inspPageRot.textContent = `${page.userRotation}°`;
    dom.inspElemCount.textContent = page.elements.length;

    syncWordFormatBar();

    const el = selectedElement();
    if (!el) {
      dom.inspectorPageInfo.classList.remove('hidden');
      dom.inspectorElementPanel.classList.add('hidden');
      return;
    }

    dom.inspectorPageInfo.classList.add('hidden');
    dom.inspectorElementPanel.classList.remove('hidden');
    syncNumericCoords(el);

    const isText = el.type === 'text';
    dom.propTextSection.classList.toggle('hidden', !isText);
    if (isText) {
      dom.propFontFamily.value = el.fontFamily || 'Helvetica';
      if (dom.propDetectedFontHint) {
        dom.propDetectedFontHint.textContent = el.detectedFontLabel ? `(Asli: ${el.detectedFontLabel})` : '';
      }
      dom.propFontSize.value = el.fontSize || 14;
      dom.propTextColor.value = el.color || '#111827';
      dom.propBoldBtn.classList.toggle('active', !!el.bold);
      dom.propItalicBtn.classList.toggle('active', !!el.italic);
      dom.propHasBg.checked = !!el.hasBg;
      dom.propBgColor.value = el.bgColor || '#ffffff';
      dom.propLineHeight.value = el.lineHeight || 1.25;
      dom.propTextSection.querySelectorAll('[data-text-align]').forEach(b => {
        b.classList.toggle('active', b.dataset.textAlign === (el.align || 'left'));
      });
    }

    const hasStyle = ['rect', 'ellipse', 'line', 'draw', 'whiteout', 'highlight', 'image', 'signature', 'stamp'].includes(el.type);
    dom.propStyleSection.classList.toggle('hidden', !hasStyle);
    if (hasStyle) {
      const showStroke = ['rect', 'ellipse', 'line', 'draw', 'stamp'].includes(el.type);
      const showFill = ['rect', 'ellipse', 'whiteout', 'highlight'].includes(el.type);
      const showStrokeW = ['rect', 'ellipse', 'line', 'draw'].includes(el.type);

      dom.propStrokeWrap.classList.toggle('hidden', !showStroke);
      dom.propFillWrap.classList.toggle('hidden', !showFill);
      dom.propStrokeWidthWrap.classList.toggle('hidden', !showStrokeW);

      if (showStroke) dom.propStrokeColor.value = el.strokeColor || '#2563EB';
      if (showFill) {
        dom.propHasFill.checked = el.hasFill !== false;
        dom.propFillColor.value = el.fillColor || '#ffffff';
      }
      if (showStrokeW) {
        dom.propStrokeWidth.value = el.strokeWidth || 2;
        dom.propStrokeWidthVal.textContent = el.strokeWidth || 2;
      }
      const opPct = Math.round((el.opacity ?? 1) * 100);
      dom.propOpacity.value = opPct;
      dom.propOpacityVal.textContent = opPct;
    }
  }

  function alignSelected(mode) {
    const page = currentPage();
    const el = selectedElement();
    if (!page || !el) return;
    const margin = 36;
    if (mode === 'left') el.x = margin;
    if (mode === 'centerH') el.x = Math.round((page.width - el.w) / 2);
    if (mode === 'right') el.x = Math.max(0, Math.round(page.width - el.w - margin));
    if (mode === 'top') el.y = margin;
    if (mode === 'centerV') el.y = Math.round((page.height - el.h) / 2);
    if (mode === 'bottom') el.y = Math.max(0, Math.round(page.height - el.h - margin));
    pushHistory();
    renderElementsLayer();
    updateInspector();
  }

  function deleteSelected() {
    const page = currentPage();
    if (!page || !state.selectedId) return;
    page.elements = page.elements.filter(e => e.id !== state.selectedId);
    state.selectedId = null;
    state.editingTextId = null;
    pushHistory();
    renderElementsLayer();
    updateInspector();
  }

  function duplicateSelected() {
    const page = currentPage();
    const el = selectedElement();
    if (!page || !el) return;
    const copy = JSON.parse(JSON.stringify(el));
    copy.id = 'el_' + (state.nextId++);
    copy.x = Math.min(page.width - copy.w, copy.x + 14);
    copy.y = Math.min(page.height - copy.h, copy.y + 14);
    page.elements.push(copy);
    state.selectedId = copy.id;
    pushHistory();
    renderElementsLayer();
    updateInspector();
  }

  function reorderSelectedLayer(toFront) {
    const page = currentPage();
    if (!page || !state.selectedId) return;
    const idx = page.elements.findIndex(e => e.id === state.selectedId);
    if (idx === -1) return;
    const [item] = page.elements.splice(idx, 1);
    if (toFront) page.elements.push(item);
    else page.elements.unshift(item);
    pushHistory();
    renderElementsLayer();
  }

  function fitToWidth() {
    const page = currentPage();
    if (!page) return;
    const availW = dom.editorStageScroll.clientWidth - 64;
    if (availW > 200) {
      state.zoom = Math.max(0.5, Math.min(1.6, availW / (page.width * BASE_SCALE)));
      renderCurrentPage();
    }
  }

  /* ==================== HIGH-FIDELITY PDF EXPORT ==================== */
  function sanitizeWinAnsi(text) {
    // Standard PDF fonts use WinAnsi; replace common unsupported unicode punctuation safely
    return String(text || '')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013/g, '-')
      .replace(/\u2014/g, '--')
      .replace(/\u2026/g, '...')
      .replace(/\u2022/g, '*')
      .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ');
  }

  function wrapLines(text, font, fontSize, maxWidth) {
    const paragraphs = sanitizeWinAnsi(text).split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      if (!para) {
        lines.push('');
        continue;
      }
      // If entire paragraph fits on one line, keep exact spaces untouched!
      if (font.widthOfTextAtSize(para, fontSize) <= maxWidth) {
        lines.push(para);
        continue;
      }
      const words = para.split(' ');
      let current = null;
      for (const word of words) {
        const test = current === null ? word : current + ' ' + word;
        if (font.widthOfTextAtSize(test, fontSize) <= maxWidth || current === null) {
          current = test;
        } else {
          lines.push(current);
          current = word;
        }
      }
      if (current !== null) lines.push(current);
    }
    return lines;
  }

  async function dataUrlToPngBytes(dataUrl) {
    // Convert any image/webp/png/jpg dataUrl cleanly to PNG ArrayBuffer via offscreen canvas
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 200;
        c.height = img.naturalHeight || 200;
        c.getContext('2d').drawImage(img, 0, 0);
        c.toBlob(async (blob) => {
          resolve(new Uint8Array(await blob.arrayBuffer()));
        }, 'image/png');
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  async function exportEditedPdf() {
    if (!state.pages.length) return;
    try {
      U.showLoading('Menyimpan hasil editan PDF rapi...');
      const { PDFDocument, StandardFonts, rgb, degrees } = window.PDFLib;
      const outDoc = await PDFDocument.create();
      const srcDoc = state.pdfBytes ? await PDFDocument.load(state.pdfBytes) : null;

      // Embed standard font map lazily
      const fontCache = {};
      async function getFont(family, bold, italic) {
        const key = `${family}_${bold ? 1 : 0}_${italic ? 1 : 0}`;
        if (fontCache[key]) return fontCache[key];
        let std = StandardFonts.Helvetica;
        if (family === 'TimesRoman') {
          std = bold && italic ? StandardFonts.TimesRomanBoldItalic
            : bold ? StandardFonts.TimesRomanBold
            : italic ? StandardFonts.TimesRomanItalic
            : StandardFonts.TimesRoman;
        } else if (family === 'Courier') {
          std = bold && italic ? StandardFonts.CourierBoldOblique
            : bold ? StandardFonts.CourierBold
            : italic ? StandardFonts.CourierOblique
            : StandardFonts.Courier;
        } else {
          std = bold && italic ? StandardFonts.HelveticaBoldOblique
            : bold ? StandardFonts.HelveticaBold
            : italic ? StandardFonts.HelveticaOblique
            : StandardFonts.Helvetica;
        }
        fontCache[key] = await outDoc.embedFont(std);
        return fontCache[key];
      }

      for (const pageObj of state.pages) {
        let outPage;
        const visW = pageObj.width;
        const visH = pageObj.height;

        if (pageObj.sourcePageIndex !== null && srcDoc) {
          const srcPage = srcDoc.getPage(pageObj.sourcePageIndex);
          const origRot = (srcPage.getRotation().angle || 0) % 360;
          const totalRot = (origRot + pageObj.userRotation + 360) % 360;

          if (totalRot === 0) {
            const [copied] = await outDoc.copyPages(srcDoc, [pageObj.sourcePageIndex]);
            outPage = outDoc.addPage(copied);
          } else {
            // Normalize rotated page onto fresh upright visual coordinate system so all overlays land pixel-exact
            outPage = outDoc.addPage([visW, visH]);
            const embedded = await outDoc.embedPage(srcPage);
            const ew = embedded.width;
            const eh = embedded.height;
            if (totalRot === 90) {
              outPage.drawPage(embedded, { x: 0, y: ew, rotate: degrees(-90) });
            } else if (totalRot === 180) {
              outPage.drawPage(embedded, { x: ew, y: eh, rotate: degrees(-180) });
            } else if (totalRot === 270) {
              outPage.drawPage(embedded, { x: eh, y: 0, rotate: degrees(-270) });
            }
          }
        } else {
          outPage = outDoc.addPage([visW, visH]);
        }

        const pageH = outPage.getHeight();

        // Draw every overlay element neatly
        for (const el of pageObj.elements) {
          const op = el.opacity ?? 1;
          const pdfX = el.x;
          const pdfY = pageH - el.y - el.h;

          if (el.type === 'whiteout') {
            const c = U.hexToRgb01(el.fillColor || '#ffffff');
            outPage.drawRectangle({
              x: pdfX, y: pdfY, width: el.w, height: el.h,
              color: rgb(c.r, c.g, c.b), opacity: op,
            });
          } else if (el.type === 'highlight') {
            const c = U.hexToRgb01(el.fillColor || '#FDE047');
            outPage.drawRectangle({
              x: pdfX, y: pdfY, width: el.w, height: el.h,
              color: rgb(c.r, c.g, c.b), opacity: op,
            });
          } else if (el.type === 'rect') {
            const sc = U.hexToRgb01(el.strokeColor || '#2563EB');
            const fc = el.hasFill ? U.hexToRgb01(el.fillColor || '#ffffff') : null;
            outPage.drawRectangle({
              x: pdfX, y: pdfY, width: el.w, height: el.h,
              borderColor: rgb(sc.r, sc.g, sc.b),
              borderWidth: el.strokeWidth || 2,
              borderOpacity: op,
              color: fc ? rgb(fc.r, fc.g, fc.b) : undefined,
              opacity: fc ? op : undefined,
            });
          } else if (el.type === 'ellipse') {
            const sc = U.hexToRgb01(el.strokeColor || '#2563EB');
            const fc = el.hasFill ? U.hexToRgb01(el.fillColor || '#ffffff') : null;
            outPage.drawEllipse({
              x: pdfX + el.w / 2,
              y: pdfY + el.h / 2,
              xScale: el.w / 2,
              yScale: el.h / 2,
              borderColor: rgb(sc.r, sc.g, sc.b),
              borderWidth: el.strokeWidth || 2,
              borderOpacity: op,
              color: fc ? rgb(fc.r, fc.g, fc.b) : undefined,
              opacity: fc ? op : undefined,
            });
          } else if (el.type === 'line') {
            const sc = U.hexToRgb01(el.strokeColor || '#2563EB');
            const sx = el.x + (el.x1Ratio ?? 0) * el.w;
            const sy = pageH - (el.y + (el.y1Ratio ?? 0.5) * el.h);
            const ex = el.x + (el.x2Ratio ?? 1) * el.w;
            const ey = pageH - (el.y + (el.y2Ratio ?? 0.5) * el.h);
            outPage.drawLine({
              start: { x: sx, y: sy },
              end: { x: ex, y: ey },
              thickness: el.strokeWidth || 2,
              color: rgb(sc.r, sc.g, sc.b),
              opacity: op,
            });
          } else if (el.type === 'draw' && el.points && el.points.length > 1) {
            const sc = U.hexToRgb01(el.strokeColor || '#111827');
            const colorObj = rgb(sc.r, sc.g, sc.b);
            for (let i = 1; i < el.points.length; i++) {
              const [x1r, y1r] = el.points[i - 1];
              const [x2r, y2r] = el.points[i];
              outPage.drawLine({
                start: { x: el.x + x1r * el.w, y: pageH - (el.y + y1r * el.h) },
                end: { x: el.x + x2r * el.w, y: pageH - (el.y + y2r * el.h) },
                thickness: el.strokeWidth || 2,
                color: colorObj,
                opacity: op,
              });
            }
          } else if (el.type === 'image' || el.type === 'signature') {
            const pngBytes = await dataUrlToPngBytes(el.dataUrl);
            const embeddedImg = await outDoc.embedPng(pngBytes);
            outPage.drawImage(embeddedImg, {
              x: pdfX, y: pdfY, width: el.w, height: el.h, opacity: op,
            });
          } else if (el.type === 'stamp') {
            const sc = U.hexToRgb01(el.strokeColor || '#059669');
            const col = rgb(sc.r, sc.g, sc.b);
            if (el.stampKind === 'check') {
              outPage.drawLine({
                start: { x: pdfX + el.w * 0.2, y: pdfY + el.h * 0.48 },
                end: { x: pdfX + el.w * 0.42, y: pdfY + el.h * 0.26 },
                thickness: Math.max(2.5, el.w * 0.12), color: col, opacity: op,
              });
              outPage.drawLine({
                start: { x: pdfX + el.w * 0.42, y: pdfY + el.h * 0.26 },
                end: { x: pdfX + el.w * 0.82, y: pdfY + el.h * 0.74 },
                thickness: Math.max(2.5, el.w * 0.12), color: col, opacity: op,
              });
            } else if (el.stampKind === 'cross') {
              outPage.drawLine({
                start: { x: pdfX + el.w * 0.24, y: pdfY + el.h * 0.24 },
                end: { x: pdfX + el.w * 0.76, y: pdfY + el.h * 0.76 },
                thickness: Math.max(2.5, el.w * 0.12), color: col, opacity: op,
              });
              outPage.drawLine({
                start: { x: pdfX + el.w * 0.24, y: pdfY + el.h * 0.76 },
                end: { x: pdfX + el.w * 0.76, y: pdfY + el.h * 0.24 },
                thickness: Math.max(2.5, el.w * 0.12), color: col, opacity: op,
              });
            } else {
              outPage.drawRectangle({
                x: pdfX, y: pdfY, width: el.w, height: el.h,
                borderColor: col, borderWidth: 2.2, borderOpacity: op,
              });
              const font = await getFont('Helvetica', true, false);
              const label = sanitizeWinAnsi(el.label || el.stampKind);
              const sz = Math.max(9, el.h * 0.44);
              const tw = font.widthOfTextAtSize(label, sz);
              outPage.drawText(label, {
                x: pdfX + (el.w - tw) / 2,
                y: pdfY + (el.h - sz * 0.72) / 2,
                size: sz, font, color: col, opacity: op,
              });
            }
          } else if (el.type === 'text') {
            if (el.hasBg) {
              const bg = U.hexToRgb01(el.bgColor || '#ffffff');
              outPage.drawRectangle({
                x: pdfX, y: pdfY, width: el.w, height: el.h,
                color: rgb(bg.r, bg.g, bg.b), opacity: op,
              });
            }
            const font = await getFont(el.fontFamily || 'Helvetica', !!el.bold, !!el.italic);
            const fontSize = el.fontSize || 14;
            const lineHeight = fontSize * (el.lineHeight || 1.25);
            const tc = U.hexToRgb01(el.color || '#111827');
            const padX = 2;
            const lines = wrapLines(el.text || '', font, fontSize, Math.max(10, el.w - padX * 2));

            const ascent = el.ascent || 0.85;
            let baselineY = pageH - el.y - fontSize * ascent - 1;
            for (const line of lines) {
              if (baselineY < pdfY - fontSize) break;
              const lineW = font.widthOfTextAtSize(line, fontSize);
              let tx = pdfX + padX;
              if (el.align === 'center') tx = pdfX + (el.w - lineW) / 2;
              else if (el.align === 'right') tx = pdfX + el.w - lineW - padX;
              outPage.drawText(line, {
                x: tx, y: baselineY, size: fontSize, font,
                color: rgb(tc.r, tc.g, tc.b), opacity: op,
              });
              baselineY -= lineHeight;
            }
          }
        }
      }

      const savedBytes = await outDoc.save();
      const baseName = state.fileName.replace(/\.pdf$/i, '');
      U.downloadBytes(savedBytes, `${baseName}-edited.pdf`);
      U.toast('PDF hasil editan berhasil diunduh!', 'success');
    } catch (err) {
      console.error(err);
      U.toast('Gagal mengekspor PDF: ' + err.message, 'error');
    } finally {
      U.hideLoading();
    }
  }

  /* ==================== SIGNATURE MODAL ==================== */
  function setupSignatureModal() {
    const canvas = dom.signatureCanvas;
    const ctx = canvas.getContext('2d');
    let drawing = false;

    function clearPad() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    function getPos(e) {
      const rect = canvas.getBoundingClientRect();
      const cx = e.touches ? e.touches[0].clientX : e.clientX;
      const cy = e.touches ? e.touches[0].clientY : e.clientY;
      return {
        x: (cx - rect.left) * (canvas.width / rect.width),
        y: (cy - rect.top) * (canvas.height / rect.height),
      };
    }

    canvas.addEventListener('pointerdown', (e) => {
      drawing = true;
      const p = getPos(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.strokeStyle = state.signColor;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const p = getPos(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    window.addEventListener('pointerup', () => { drawing = false; });

    dom.clearSignCanvasBtn.addEventListener('click', clearPad);

    dom.signatureModal.querySelectorAll('[data-scolor]').forEach(btn => {
      btn.addEventListener('click', () => {
        dom.signatureModal.querySelectorAll('[data-scolor]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.signColor = btn.dataset.scolor;
      });
    });

    dom.signModalTabs.querySelectorAll('.modal-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        state.signTab = tab.dataset.stab;
        dom.signModalTabs.querySelectorAll('.modal-tab').forEach(t => t.classList.toggle('active', t === tab));
        dom.signTabDraw.classList.toggle('hidden', state.signTab !== 'draw');
        dom.signTabType.classList.toggle('hidden', state.signTab !== 'type');
        dom.signTabUpload.classList.toggle('hidden', state.signTab !== 'upload');
      });
    });

    dom.signTypeInput.addEventListener('input', () => {
      dom.signTypePreview.textContent = dom.signTypeInput.value.trim() || 'Nama Anda';
    });

    U.setupDropzone(dom.signUploadZone, dom.signUploadInput, async (files) => {
      const dataUrl = await U.readFileAsDataUrl(files[0]);
      state.signUploadDataUrl = dataUrl;
      dom.signUploadPreview.src = dataUrl;
      dom.signUploadPreview.classList.remove('hidden');
    });

    const closeModal = () => dom.signatureModal.classList.add('hidden');
    dom.closeSignModal.addEventListener('click', closeModal);
    dom.cancelSignModal.addEventListener('click', closeModal);

    dom.edSignToolBtn.addEventListener('click', () => {
      clearPad();
      dom.signatureModal.classList.remove('hidden');
    });

    dom.applySignBtn.addEventListener('click', () => {
      if (state.signTab === 'draw') {
        insertImageDataUrl(canvas.toDataURL('image/png'), 'signature');
      } else if (state.signTab === 'type') {
        const name = dom.signTypeInput.value.trim() || 'Tanda Tangan';
        const c = document.createElement('canvas');
        c.width = 520;
        c.height = 150;
        const cctx = c.getContext('2d');
        cctx.font = '600 68px "Caveat", cursive';
        cctx.fillStyle = state.signColor;
        cctx.textAlign = 'center';
        cctx.textBaseline = 'middle';
        cctx.fillText(name, c.width / 2, c.height / 2);
        insertImageDataUrl(c.toDataURL('image/png'), 'signature');
      } else if (state.signTab === 'upload') {
        if (!state.signUploadDataUrl) {
          U.toast('Silakan unggah gambar tanda tangan terlebih dahulu.', 'error');
          return;
        }
        insertImageDataUrl(state.signUploadDataUrl, 'signature');
      }
      closeModal();
    });
  }

  /* ==================== INIT & EVENT BINDINGS ==================== */
  function init() {
    cacheDom();

    // File upload & sample
    U.setupDropzone(dom.editorDropzone, dom.editorFileInput, async (files) => {
      const file = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (!file) return U.toast('Mohon pilih file berformat PDF.', 'error');
      const bytes = await U.readFileAsUint8(file);
      loadPdf(bytes, file.name);
    });
    dom.editorChooseBtn.addEventListener('click', () => dom.editorFileInput.click());
    dom.edNewFileBtn.addEventListener('click', () => dom.editorFileInput.click());
    dom.editorSampleBtn.addEventListener('click', async () => {
      const bytes = await U.createSamplePdfBytes();
      loadPdf(bytes, 'Contoh-Invoice-PDFCraft.pdf');
    });

    // Undo/Redo
    dom.edUndoBtn.addEventListener('click', undo);
    dom.edRedoBtn.addEventListener('click', redo);

    // Tools
    dom.editorToolsGroup.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });

    // Image insert
    dom.edImageToolBtn.addEventListener('click', () => dom.edImageInput.click());
    dom.edImageInput.addEventListener('change', async () => {
      if (!dom.edImageInput.files.length) return;
      const url = await U.readFileAsDataUrl(dom.edImageInput.files[0]);
      insertImageDataUrl(url, 'image');
      dom.edImageInput.value = '';
    });

    // Stamps dropdown
    dom.edStampDropdownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dom.edStampMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', () => dom.edStampMenu.classList.add('hidden'));
    dom.edStampMenu.querySelectorAll('[data-stamp]').forEach(item => {
      item.addEventListener('click', () => {
        addStamp(item.dataset.stamp);
        dom.edStampMenu.classList.add('hidden');
      });
    });

    // Precision toggles & zoom
    dom.edSnapToggle.addEventListener('click', () => {
      state.snapEnabled = !state.snapEnabled;
      dom.edSnapToggle.classList.toggle('active', state.snapEnabled);
      U.toast(state.snapEnabled ? 'Smart Snap Guides aktif' : 'Smart Snap Guides nonaktif');
    });
    dom.edGridToggle.addEventListener('click', () => {
      state.gridEnabled = !state.gridEnabled;
      dom.edGridToggle.classList.toggle('active', state.gridEnabled);
      dom.gridOverlay.classList.toggle('hidden', !state.gridEnabled);
    });

    dom.edZoomOut.addEventListener('click', () => {
      state.zoom = Math.max(0.5, Math.round((state.zoom - 0.15) * 100) / 100);
      renderCurrentPage();
    });
    dom.edZoomIn.addEventListener('click', () => {
      state.zoom = Math.min(2.2, Math.round((state.zoom + 0.15) * 100) / 100);
      renderCurrentPage();
    });
    dom.edZoomFit.addEventListener('click', fitToWidth);
    dom.edExportBtn.addEventListener('click', exportEditedPdf);

    // Page operations
    dom.edAddBlankPageBtn.addEventListener('click', addBlankPage);
    dom.inspRotateLeftBtn.addEventListener('click', () => rotateCurrentPage(-90));
    dom.inspRotateRightBtn.addEventListener('click', () => rotateCurrentPage(90));

    // Default tool settings
    dom.defaultColorSwatches.querySelectorAll('.swatch').forEach(sw => {
      sw.addEventListener('click', () => {
        dom.defaultColorSwatches.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
        sw.classList.add('active');
        state.defaults.color = sw.dataset.color;
        dom.defaultColorPicker.value = sw.dataset.color;
      });
    });
    dom.defaultColorPicker.addEventListener('input', () => {
      state.defaults.color = dom.defaultColorPicker.value;
    });
    dom.defaultFontSize.addEventListener('input', () => {
      state.defaults.fontSize = parseInt(dom.defaultFontSize.value, 10);
      dom.defaultFontSizeVal.textContent = state.defaults.fontSize;
    });
    dom.defaultStrokeWidth.addEventListener('input', () => {
      state.defaults.strokeWidth = parseInt(dom.defaultStrokeWidth.value, 10);
      dom.defaultStrokeVal.textContent = state.defaults.strokeWidth;
    });

    // Alignment buttons
    dom.inspectorElementPanel.querySelectorAll('.align-btn').forEach(btn => {
      btn.addEventListener('click', () => alignSelected(btn.dataset.align));
    });

    // Numeric coordinates
    [['propX', 'x'], ['propY', 'y'], ['propW', 'w'], ['propH', 'h']].forEach(([id, key]) => {
      dom[id].addEventListener('change', () => {
        const el = selectedElement();
        if (!el) return;
        const val = parseFloat(dom[id].value);
        if (!isNaN(val)) {
          el[key] = (key === 'w' || key === 'h') ? Math.max(8, val) : val;
          pushHistory();
          renderElementsLayer();
        }
      });
    });

    // Word Formatting Ribbon bindings
    function applyTextFormat(mutator) {
      const el = selectedElement();
      if (!el || el.type !== 'text') return;
      mutator(el);
      el.styleModified = true;
      pushHistory();
      renderElementsLayer();
      updateInspector();
      if (state.editingTextId === el.id) focusEditingText(el.id);
    }

    if (dom.wordFormatBar) {
      // Prevent toolbar buttons from stealing contentEditable focus
      dom.wordFormatBar.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('mousedown', (e) => e.preventDefault());
      });
      dom.wfFontFamily.addEventListener('change', () => applyTextFormat(el => { el.fontFamily = dom.wfFontFamily.value; }));
      dom.wfFontSize.addEventListener('change', () => applyTextFormat(el => {
        el.fontSize = Math.max(5, Math.min(120, parseFloat(dom.wfFontSize.value) || 12));
      }));
      dom.wfSizeDown.addEventListener('click', () => applyTextFormat(el => {
        el.fontSize = Math.max(5, Math.round(((el.fontSize || 12) - 0.5) * 2) / 2);
      }));
      dom.wfSizeUp.addEventListener('click', () => applyTextFormat(el => {
        el.fontSize = Math.min(120, Math.round(((el.fontSize || 12) + 0.5) * 2) / 2);
      }));
      dom.wfBold.addEventListener('click', () => applyTextFormat(el => { el.bold = !el.bold; }));
      dom.wfItalic.addEventListener('click', () => applyTextFormat(el => { el.italic = !el.italic; }));
      dom.wfColor.addEventListener('input', () => {
        const el = selectedElement();
        if (!el || el.type !== 'text') return;
        el.color = dom.wfColor.value;
        el.styleModified = true;
        renderElementsLayer();
        dom.propTextColor.value = el.color;
      });
      dom.wfColor.addEventListener('change', pushHistory);
      dom.wordFormatBar.querySelectorAll('[data-wf-align]').forEach(btn => {
        btn.addEventListener('click', () => applyTextFormat(el => { el.align = btn.dataset.wfAlign; }));
      });
      dom.wfUnlockAllBtn.addEventListener('click', unlockAllTextOnCurrentPage);
      dom.wfShowBoundsBtn.addEventListener('click', () => {
        state.showTextBounds = !state.showTextBounds;
        dom.wfShowBoundsBtn.classList.toggle('active', state.showTextBounds);
        renderOriginalTextLayer();
        renderElementsLayer();
      });
      dom.wfResetTextBtn.addEventListener('click', resetSelectedOriginalText);
    }

    // Typography controls
    dom.propFontFamily.addEventListener('change', () => {
      const el = selectedElement();
      if (!el) return;
      el.fontFamily = dom.propFontFamily.value;
      el.styleModified = true;
      pushHistory();
      renderElementsLayer();
      syncWordFormatBar();
    });
    dom.propFontSize.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.fontSize = Math.max(5, parseFloat(dom.propFontSize.value) || 12);
      el.styleModified = true;
      renderElementsLayer();
      syncWordFormatBar();
    });
    dom.propFontSize.addEventListener('change', pushHistory);
    dom.propTextColor.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.color = dom.propTextColor.value;
      el.styleModified = true;
      syncWordFormatBar();
      renderElementsLayer();
    });
    dom.propTextColor.addEventListener('change', pushHistory);
    dom.propBoldBtn.addEventListener('click', () => {
      const el = selectedElement();
      if (!el) return;
      el.bold = !el.bold;
      dom.propBoldBtn.classList.toggle('active', el.bold);
      pushHistory();
      renderElementsLayer();
    });
    dom.propItalicBtn.addEventListener('click', () => {
      const el = selectedElement();
      if (!el) return;
      el.italic = !el.italic;
      dom.propItalicBtn.classList.toggle('active', el.italic);
      pushHistory();
      renderElementsLayer();
    });
    dom.propTextSection.querySelectorAll('[data-text-align]').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = selectedElement();
        if (!el) return;
        el.align = btn.dataset.textAlign;
        pushHistory();
        renderElementsLayer();
        updateInspector();
      });
    });
    dom.propHasBg.addEventListener('change', () => {
      const el = selectedElement();
      if (!el) return;
      el.hasBg = dom.propHasBg.checked;
      pushHistory();
      renderElementsLayer();
    });
    dom.propBgColor.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.bgColor = dom.propBgColor.value;
      el.hasBg = true;
      dom.propHasBg.checked = true;
      renderElementsLayer();
    });
    dom.propBgColor.addEventListener('change', pushHistory);
    dom.propLineHeight.addEventListener('change', () => {
      const el = selectedElement();
      if (!el) return;
      el.lineHeight = parseFloat(dom.propLineHeight.value) || 1.25;
      pushHistory();
      renderElementsLayer();
    });

    // Style controls
    dom.propStrokeColor.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.strokeColor = dom.propStrokeColor.value;
      renderElementsLayer();
    });
    dom.propStrokeColor.addEventListener('change', pushHistory);
    dom.propHasFill.addEventListener('change', () => {
      const el = selectedElement();
      if (!el) return;
      el.hasFill = dom.propHasFill.checked;
      pushHistory();
      renderElementsLayer();
    });
    dom.propFillColor.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.fillColor = dom.propFillColor.value;
      el.hasFill = true;
      dom.propHasFill.checked = true;
      renderElementsLayer();
    });
    dom.propFillColor.addEventListener('change', pushHistory);
    dom.propStrokeWidth.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.strokeWidth = parseInt(dom.propStrokeWidth.value, 10);
      dom.propStrokeWidthVal.textContent = el.strokeWidth;
      renderElementsLayer();
    });
    dom.propStrokeWidth.addEventListener('change', pushHistory);
    dom.propOpacity.addEventListener('input', () => {
      const el = selectedElement();
      if (!el) return;
      el.opacity = parseInt(dom.propOpacity.value, 10) / 100;
      dom.propOpacityVal.textContent = dom.propOpacity.value;
      renderElementsLayer();
    });
    dom.propOpacity.addEventListener('change', pushHistory);

    // Layer & delete buttons
    dom.propBringFrontBtn.addEventListener('click', () => reorderSelectedLayer(true));
    dom.propSendBackBtn.addEventListener('click', () => reorderSelectedLayer(false));
    dom.propDuplicateBtn.addEventListener('click', duplicateSelected);
    dom.propDeleteBtn.addEventListener('click', deleteSelected);

    // Keyboard shortcuts when Edit tab is active
    document.addEventListener('keydown', (e) => {
      if (!document.getElementById('tab-edit').classList.contains('active')) return;
      if (!state.pages.length) return;
      const tag = (e.target.tagName || '').toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
      if (inInput) {
        if (e.key === 'Escape' && e.target.isContentEditable) e.target.blur();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelected();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.selectedId) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const el = selectedElement();
        if (!el) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowUp') el.y -= step;
        if (e.key === 'ArrowDown') el.y += step;
        if (e.key === 'ArrowLeft') el.x -= step;
        if (e.key === 'ArrowRight') el.x += step;
        renderElementsLayer();
        syncNumericCoords(el);
        pushHistory();
      }
    });

    setupStageInteractions();
    setupSignatureModal();
  }

  return { init, loadPdf };
})();
