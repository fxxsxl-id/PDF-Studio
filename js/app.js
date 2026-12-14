/* ==========================================================================
   PDFCraft Studio — Application Bootstrap & Navigation
   ========================================================================== */
(function () {
  document.addEventListener('DOMContentLoaded', () => {
    // Render all Lucide icons
    if (window.lucide) {
      window.lucide.createIcons();
    }

    // Main tab switching (Edit / Convert / Resize)
    const navTabs = document.querySelectorAll('.nav-tab[data-tab]');
    const panels = document.querySelectorAll('.tab-panel');

    function switchTab(tabKey) {
      navTabs.forEach(btn => {
        const active = btn.dataset.tab === tabKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panels.forEach(p => {
        p.classList.toggle('active', p.id === 'tab-' + tabKey);
      });
    }

    navTabs.forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const brandHome = document.getElementById('brandHome');
    if (brandHome) {
      brandHome.addEventListener('click', () => switchTab('edit'));
    }

    // Initialize PDF.js worker config & all 3 feature modules
    if (window.PDFCraftUtils) window.PDFCraftUtils.initPdfJsWorker();
    if (window.PDFEditor) window.PDFEditor.init();
    if (window.PDFConverter) window.PDFConverter.init();
    if (window.PDFResizer) window.PDFResizer.init();
  });
})();
