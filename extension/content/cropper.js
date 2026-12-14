/**
 * Screenshot Visual Snipper (Content Script)
 * Renders drag-selection overlay and slices high-DPI viewport image via Canvas.
 */

import { Icons } from '../shared/icons.js';
import { Storage } from '../shared/storage.js';
import { getCropperI18n, getI18n } from '../shared/i18n.js';
import { getSharedShadowRoot, ensureStylesheet } from './shadow-root.js';
import { attachLiquidGlassRefraction } from '../shared/liquid-glass-refraction.js';

const RESIZE_HANDLE_DIRS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_SELECTION_SIZE = 20;
const CANCEL_SIZE_THRESHOLD = 40;

class ScreenCropper {
  constructor() {
    this.overlay = null;
    this.startX = 0;
    this.startY = 0;
    this.startPageX = 0;
    this.startPageY = 0;
    this.curClientX = 0;
    this.curClientY = 0;
    this.initialScrollX = 0;
    this.initialScrollY = 0;
    this.selectionPageRect = null;
    this.selectionBox = null;
    this.toolbar = null;
    this.rawImageDataUrl = null;
    this.isSilent = false;
    this._capturing = false;

    // Interaction state machine: null | 'draw' | 'resize' | 'move'
    this.dragMode = null;
    this.resizeDir = null;
    this.dragStartRect = null;
    this.moveOffset = { x: 0, y: 0 };

    // Bound once and reused for both addEventListener/removeEventListener —
    // `fn.bind(this)` creates a NEW function every time it's called, so
    // passing a fresh `.bind()` to removeEventListener() would never match
    // the one actually registered, silently leaking these global
    // listeners on every crop session forever. Capture phase (see where
    // these are attached below) so a host page's own capture-phase
    // keydown/mousemove handler — common for custom hotkeys, video players,
    // drag-to-resize widgets — calling stopPropagation() can't swallow the
    // event before it ever reaches us; this only guarantees delivery, it
    // never calls stopPropagation() itself, so the page's own handling of
    // the same event is unaffected.
    this.boundMouseMove = this.onMouseMove.bind(this);
    this.boundMouseUp = this.onMouseUp.bind(this);
    this.boundKeyDown = this.onKeyDown.bind(this);
    this.boundScroll = this.onScroll.bind(this);

    // Loaded eagerly (not on first start()) so the sheet has landed well
    // before the user ever presses Alt+C — see shadow-root.js. tooltip.css is
    // needed too: the crop toolbar (renderToolbar()) reuses the text-selection
    // toolbar's own .hw-selection-toolbar/.hw-tb-btn classes for a fully
    // identical UI instead of a separate lookalike stylesheet.
    ensureStylesheet('content/styles/cropper.css');
    ensureStylesheet('content/styles/tooltip.css');
  }

  /**
   * Start the screen cropping process
   */
  async start() {
    if (this.overlay) return;

    // 1. Notify all extension UI (drawer, floating FABs, tooltips, popups) to hide immediately
    window.dispatchEvent(new CustomEvent('HOMEWORK_AI_HIDE_ALL_UI'));

    // 2. Wait a brief moment for browser to repaint cleanly
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 3. Request crisp screenshot from background service worker
    try {
      if (!chrome.runtime?.id) {
        window.dispatchEvent(new CustomEvent('HOMEWORK_AI_RESTORE_UI'));
        return;
      }
      chrome.runtime.sendMessage({ action: 'CAPTURE_VISIBLE_TAB' }, async (res) => {
        if (chrome.runtime.lastError) {
          window.dispatchEvent(new CustomEvent('HOMEWORK_AI_RESTORE_UI'));
          return;
        }
        if (!res?.success || !res.dataUrl) {
          console.error('Failed to capture tab:', res?.error);
          window.dispatchEvent(new CustomEvent('HOMEWORK_AI_RESTORE_UI'));
          return;
        }

        this.rawImageDataUrl = res.dataUrl;
        this.initialScrollX = window.scrollX;
        this.initialScrollY = window.scrollY;
        this.selectionPageRect = null;
        await this.renderOverlay();
      });
    } catch {
      window.dispatchEvent(new CustomEvent('HOMEWORK_AI_RESTORE_UI'));
    }
  }

  async renderOverlay() {
    const { uiLanguage = 'en', silentMode = false } = await Storage.get(['uiLanguage', 'silentMode']);
    const dict = getCropperI18n(uiLanguage);
    this.isSilent = !!silentMode;

    this.overlay = document.createElement('div');
    this.overlay.className = this.isSilent ? 'hw-crop-overlay hw-crop-silent' : 'hw-crop-overlay';

    // Tip at top (hidden completely in Silent Mode)
    this.tipEl = null;
    if (!this.isSilent) {
      const tip = document.createElement('div');
      tip.className = 'hw-crop-tip';
      tip.innerHTML = `${Icons.scissors(16)} <span>${dict.tip}</span>`;
      this.overlay.appendChild(tip);
      this.tipEl = tip;
    }

    // Selection box
    this.selectionBox = document.createElement('div');
    this.selectionBox.className = 'hw-crop-selection';
    this.selectionBox.style.display = 'none';
    this.overlay.appendChild(this.selectionBox);

    // Attach mouse & scroll event listeners
    this.overlay.addEventListener('mousedown', this.onMouseDown.bind(this));
    window.addEventListener('mousemove', this.boundMouseMove, true);
    window.addEventListener('mouseup', this.boundMouseUp, true);
    window.addEventListener('keydown', this.boundKeyDown, true);
    window.addEventListener('scroll', this.boundScroll, true);

    getSharedShadowRoot().appendChild(this.overlay);
    // getRootNode() (inside attachLiquidGlassRefraction()) only resolves to
    // the shared shadow root once connected — has to run after the line
    // above, not right after creating `tip`. This whole overlay (tip
    // included) is fresh per crop session and torn down in cleanup(), where
    // this handle's destroy() runs so the filter/ResizeObserver don't leak
    // across repeated Alt+C presses.
    if (this.tipEl) {
      this.tipGlass = attachLiquidGlassRefraction(this.tipEl, { blur: 16, saturate: 1.8 });
    }
  }

  clearHandles() {
    this.selectionBox.querySelectorAll('.hw-crop-handle').forEach((h) => h.remove());
  }

  renderHandles() {
    this.clearHandles();
    RESIZE_HANDLE_DIRS.forEach((dir) => {
      const handle = document.createElement('div');
      handle.className = `hw-crop-handle hw-crop-handle-${dir}`;
      handle.dataset.dir = dir;
      this.selectionBox.appendChild(handle);
    });
  }

  syncBoxFromPageRect() {
    if (!this.selectionBox || !this.selectionPageRect) return;
    const { left, top, width, height } = this.selectionPageRect;
    const viewLeft = left - window.scrollX;
    const viewTop = top - window.scrollY;
    this.selectionBox.style.left = `${viewLeft}px`;
    this.selectionBox.style.top = `${viewTop}px`;
    this.selectionBox.style.width = `${width}px`;
    this.selectionBox.style.height = `${height}px`;

    if (this.toolbar && this.toolbar.style.display !== 'none') {
      this._positionToolbar({
        left: viewLeft,
        top: viewTop,
        width,
        height,
        bottom: viewTop + height,
      });
    }
  }

  updateDrawFromPointer() {
    const curPageX = this.curClientX + window.scrollX;
    const curPageY = this.curClientY + window.scrollY;

    const left = Math.min(this.startPageX, curPageX);
    const top = Math.min(this.startPageY, curPageY);
    const width = Math.abs(curPageX - this.startPageX);
    const height = Math.abs(curPageY - this.startPageY);

    this.selectionPageRect = { left, top, width, height };
    this.syncBoxFromPageRect();

    const isCancelZone = width < CANCEL_SIZE_THRESHOLD || height < CANCEL_SIZE_THRESHOLD;
    this.selectionBox.classList.toggle('hw-crop-cancel-zone', isCancelZone);
    if (isCancelZone) {
      // Place the cancel corner at the start (anchor) corner, opposite the cursor.
      const cornerY = curPageY >= this.startPageY ? 'n' : 's';
      const cornerX = curPageX >= this.startPageX ? 'w' : 'e';
      this.selectionBox.dataset.cancelCorner = `${cornerY}${cornerX}`;
    } else {
      delete this.selectionBox.dataset.cancelCorner;
    }
  }

  onScroll() {
    if (!this.overlay || this._capturing) return;
    if (this.dragMode === 'draw') {
      this.updateDrawFromPointer();
    } else if (this.selectionPageRect) {
      this.syncBoxFromPageRect();
    }
  }

  onMouseDown(e) {
    if (this._capturing) return;
    if (e.target.closest('.hw-crop-toolbar')) return;

    const handle = e.target.closest('.hw-crop-handle');
    if (handle) {
      this.dragMode = 'resize';
      this.resizeDir = handle.dataset.dir;
      this.dragStartRect = this.selectionPageRect
        ? { ...this.selectionPageRect }
        : {
            left: this.selectionBox.getBoundingClientRect().left + window.scrollX,
            top: this.selectionBox.getBoundingClientRect().top + window.scrollY,
            width: this.selectionBox.getBoundingClientRect().width,
            height: this.selectionBox.getBoundingClientRect().height,
          };
      if (this.toolbar) this.toolbar.style.display = 'none';
      e.preventDefault();
      return;
    }

    if (e.target === this.selectionBox && this.selectionBox.style.display !== 'none') {
      this.dragMode = 'move';
      const rect = this.selectionPageRect || {
        left: this.selectionBox.getBoundingClientRect().left + window.scrollX,
        top: this.selectionBox.getBoundingClientRect().top + window.scrollY,
        width: this.selectionBox.getBoundingClientRect().width,
        height: this.selectionBox.getBoundingClientRect().height,
      };
      this.dragStartRect = { ...rect };
      this.moveOffset = { x: e.clientX + window.scrollX - rect.left, y: e.clientY + window.scrollY - rect.top };
      if (this.toolbar) this.toolbar.style.display = 'none';
      e.preventDefault();
      return;
    }

    // Start a brand new selection in document coordinates so scrolling
    // extends the capture naturally instead of drifting with the viewport.
    this.dragMode = 'draw';
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.curClientX = e.clientX;
    this.curClientY = e.clientY;
    this.startPageX = e.clientX + window.scrollX;
    this.startPageY = e.clientY + window.scrollY;
    this.selectionPageRect = { left: this.startPageX, top: this.startPageY, width: 0, height: 0 };

    if (this.toolbar) {
      this.toolbar.remove();
      this.toolbar = null;
    }
    this.clearHandles();
    this.selectionBox.classList.remove('hw-crop-selection-active', 'hw-crop-cancel-zone');
    delete this.selectionBox.dataset.cancelCorner;

    this.syncBoxFromPageRect();
    this.selectionBox.style.display = 'block';
  }

  onMouseMove(e) {
    if (!this.dragMode || this._capturing) return;

    // e.buttons is a live snapshot of what's held down right now — if this
    // page ever swallowed the real mouseup (see the capture-phase comment in
    // the constructor), this self-corrects on the very next mousemove by
    // finalizing the selection exactly as a real mouseup would, instead of
    // leaving dragMode stuck and the box endlessly tracking the cursor.
    if (e.buttons === 0) { this.onMouseUp(); return; }

    this.curClientX = e.clientX;
    this.curClientY = e.clientY;

    if (this.dragMode === 'draw') {
      this.updateDrawFromPointer();
      return;
    }

    if (this.dragMode === 'move') {
      const { width, height } = this.dragStartRect;
      const docW = Math.max(document.documentElement.scrollWidth, window.innerWidth);
      const docH = Math.max(document.documentElement.scrollHeight, window.innerHeight);
      const left = Math.max(0, Math.min(docW - width, e.clientX + window.scrollX - this.moveOffset.x));
      const top = Math.max(0, Math.min(docH - height, e.clientY + window.scrollY - this.moveOffset.y));
      this.selectionPageRect = { left, top, width, height };
      this.syncBoxFromPageRect();
      return;
    }

    if (this.dragMode === 'resize') {
      this.applyResize(e);
    }
  }

  applyResize(e) {
    const start = this.dragStartRect;
    let left = start.left;
    let top = start.top;
    let right = start.left + start.width;
    let bottom = start.top + start.height;

    const docW = Math.max(document.documentElement.scrollWidth, window.innerWidth);
    const docH = Math.max(document.documentElement.scrollHeight, window.innerHeight);
    const clampedX = Math.max(0, Math.min(docW, e.clientX + window.scrollX));
    const clampedY = Math.max(0, Math.min(docH, e.clientY + window.scrollY));

    const dir = this.resizeDir;
    if (dir.includes('w')) left = Math.min(clampedX, right - MIN_SELECTION_SIZE);
    if (dir.includes('e')) right = Math.max(clampedX, left + MIN_SELECTION_SIZE);
    if (dir.includes('n')) top = Math.min(clampedY, bottom - MIN_SELECTION_SIZE);
    if (dir.includes('s')) bottom = Math.max(clampedY, top + MIN_SELECTION_SIZE);

    this.selectionPageRect = { left, top, width: right - left, height: bottom - top };
    this.syncBoxFromPageRect();
  }

  onMouseUp() {
    if (!this.dragMode || this._capturing) return;
    const mode = this.dragMode;
    this.dragMode = null;

    const pageRect = this.selectionPageRect || {
      left: this.selectionBox.getBoundingClientRect().left + window.scrollX,
      top: this.selectionBox.getBoundingClientRect().top + window.scrollY,
      width: this.selectionBox.getBoundingClientRect().width,
      height: this.selectionBox.getBoundingClientRect().height,
    };
    this.selectionPageRect = pageRect;
    this.selectionBox.classList.remove('hw-crop-cancel-zone');
    delete this.selectionBox.dataset.cancelCorner;

    if (mode === 'draw' && (pageRect.width < CANCEL_SIZE_THRESHOLD || pageRect.height < CANCEL_SIZE_THRESHOLD)) {
      this.cleanup();
      return;
    }

    if (this.isSilent) {
      this.cropAndSolve(pageRect);
      return;
    }

    this.selectionBox.classList.add('hw-crop-selection-active');
    this.renderHandles();
    this.renderToolbar(pageRect);
  }

  async renderToolbar(rect) {
    if (this.toolbar) this.toolbar.remove();

    // Renders with the exact same classes/CSS vars as the text-selection
    // toolbar (selection-tooltip.js's .hw-selection-toolbar/.hw-tb-btn) —
    // same UI, not just a lookalike — so every Options > Appearance toolbar
    // setting (theme, size, show-text, opacity, blur) styles both
    // identically instead of drifting apart as two parallel stylesheets.
    // 'hw-crop-toolbar' rides along as a bare marker class (no CSS of its
    // own) purely so onMouseDown's click-guard below can target this toolbar
    // specifically.
    const {
      uiLanguage = 'en',
      toolbarShowText = true,
      toolbarSize = 'normal',
      toolbarTheme = 'auto',
      toolbarOpacity = 25,
      toolbarBlur = 6,
    } = await Storage.get(['uiLanguage', 'toolbarShowText', 'toolbarSize', 'toolbarTheme', 'toolbarOpacity', 'toolbarBlur']);
    const dict = getCropperI18n(uiLanguage);
    const genDict = getI18n(uiLanguage);
    const iconOnlyCls = toolbarShowText ? '' : 'icon-only';
    // Same resolution as selection-tooltip.js's renderToolbar(): 'auto' picks
    // whichever of the two Liquid Glass looks matches the OS preference,
    // since tooltip.css never styled a third .theme-auto variant.
    const resolvedTheme = toolbarTheme === 'auto'
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'glass-dark' : 'glass-light')
      : toolbarTheme;

    const textIsDark = resolvedTheme === 'glass-dark' || (resolvedTheme !== 'glass-light' && matchMedia('(prefers-color-scheme: dark)').matches);
    this.toolbar = document.createElement('div');
    this.toolbar.className = `hw-selection-toolbar hw-crop-toolbar size-${toolbarSize} theme-${resolvedTheme}${textIsDark ? ' hw-tb-text-light' : ''}`;
    this.toolbar.style.setProperty('--tb-alpha', `${(toolbarOpacity / 100).toFixed(2)}`);
    this.toolbar.style.setProperty('--tb-blur', `${toolbarBlur}px`);
    this.toolbar.style.setProperty('--tb-base-rgb', textIsDark ? '15, 23, 42' : '255, 255, 255');
    // .hw-selection-toolbar's own position:absolute is left as-is — it's
    // appended into .hw-crop-overlay below, a position:fixed 100vw/100vh box
    // pinned at viewport (0,0), so absolute coordinates inside it already
    // line up 1:1 with the getBoundingClientRect() viewport coordinates used
    // below (same reason the toolbar this replaces never needed position:fixed).
    this.toolbar.style.visibility = 'hidden';
    this.toolbar.style.left = '0px';
    this.toolbar.style.top = '0px';

    this.toolbar.innerHTML = `
      <button class="hw-tb-btn ${iconOnlyCls}" id="hwCropCancel">${Icons.x(14)} <span class="hw-tb-label">${dict.cancel}</span></button>
      <button class="hw-tb-btn ${iconOnlyCls}" id="hwCropCopy">${Icons.copy(14)} <span class="hw-tb-label" id="hwCropCopyLabel">${genDict.copyBtn}</span></button>
      <button class="hw-tb-btn ${iconOnlyCls}" id="hwCropTranslate">${Icons.languages(14)} <span class="hw-tb-label">${genDict.modes?.translate || dict.askAi}</span></button>
      <button class="hw-tb-btn ${iconOnlyCls}" id="hwCropSolve">${Icons.sparkles(14)} <span class="hw-tb-label">${dict.askAi}</span></button>
    `;

    this.overlay.appendChild(this.toolbar);

    // Measure the real rendered size before placing it, so the wider
    // 4-button bar doesn't get clipped off the viewport edge.
    const viewRect = {
      left: rect.left - window.scrollX,
      top: rect.top - window.scrollY,
      width: rect.width,
      height: rect.height,
      bottom: rect.top - window.scrollY + rect.height,
    };
    this._positionToolbar(viewRect);
    this.toolbar.style.visibility = 'visible';

    this.toolbar.querySelector('#hwCropCancel').addEventListener('click', () => this.cleanup());
    this.toolbar.querySelector('#hwCropCopy').addEventListener('click', () => this.copySelection(this.selectionPageRect || rect, genDict));
    this.toolbar.querySelector('#hwCropTranslate').addEventListener('click', () => this.cropAndTranslate(this.selectionPageRect || rect));
    this.toolbar.querySelector('#hwCropSolve').addEventListener('click', () => this.cropAndSolve(this.selectionPageRect || rect));
  }

  _positionToolbar(viewRect) {
    if (!this.toolbar) return;
    const tbWidth = this.toolbar.offsetWidth;
    const tbHeight = this.toolbar.offsetHeight;
    let left = Math.max(10, Math.min(window.innerWidth - tbWidth - 10, viewRect.left + viewRect.width - tbWidth));
    let top = viewRect.bottom + 10;
    if (top + tbHeight > window.innerHeight - 10) {
      top = Math.max(10, Math.min(window.innerHeight - tbHeight - 10, viewRect.top - tbHeight - 10));
    }
    if (top < 10) top = 10;
    this.toolbar.style.left = `${left}px`;
    this.toolbar.style.top = `${top}px`;
  }

  captureVisibleTab() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: 'CAPTURE_VISIBLE_TAB' }, (res) => {
          if (chrome.runtime.lastError || !res?.success || !res.dataUrl) resolve(null);
          else resolve(res.dataUrl);
        });
      } catch {
        resolve(null);
      }
    });
  }

  loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  async getCroppedCanvas(pageRect) {
    const dpr = window.devicePixelRatio || 1;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Fast path: no scrolling happened and the entire selection sits inside
    // the initial captured viewport — slice directly from rawImageDataUrl.
    const fitsInitialViewport = this.rawImageDataUrl
      && window.scrollX === this.initialScrollX
      && window.scrollY === this.initialScrollY
      && pageRect.left >= this.initialScrollX
      && pageRect.top >= this.initialScrollY
      && pageRect.left + pageRect.width <= this.initialScrollX + vw + 1
      && pageRect.top + pageRect.height <= this.initialScrollY + vh + 1;

    if (fitsInitialViewport) {
      const img = await this.loadImage(this.rawImageDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(pageRect.width * dpr));
      canvas.height = Math.max(1, Math.round(pageRect.height * dpr));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        img,
        Math.round((pageRect.left - this.initialScrollX) * dpr),
        Math.round((pageRect.top - this.initialScrollY) * dpr),
        Math.round(pageRect.width * dpr),
        Math.round(pageRect.height * dpr),
        0,
        0,
        canvas.width,
        canvas.height
      );
      return canvas;
    }

    // Scroll-stitch path: hide overlay completely (display:none so children
    // with inline visibility:visible like the crop toolbar never leak into
    // captured frames), scroll slice-by-slice, hide sticky/fixed bars on
    // subsequent slices so headers never repeat or cover text, stitch into
    // one crisp canvas, and restore scroll + hidden elements.
    this._capturing = true;
    const prevDisplay = this.overlay ? this.overlay.style.display : '';
    if (this.overlay) this.overlay.style.display = 'none';

    const hiddenFixed = [];
    const hideStickyFixedElements = () => {
      if (hiddenFixed.length > 0) return;
      const all = document.body ? document.body.querySelectorAll('*') : [];
      for (const el of all) {
        if (el.id === 'homework-ai-shadow-host') continue;
        const style = getComputedStyle(el);
        if (style.position !== 'fixed' && style.position !== 'sticky') continue;
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || r.height >= vh * 0.6) continue;
        hiddenFixed.push({
          el,
          val: el.style.getPropertyValue('visibility'),
          prio: el.style.getPropertyPriority('visibility'),
        });
        el.style.setProperty('visibility', 'hidden', 'important');
      }
    };
    const restoreStickyFixedElements = () => {
      for (const item of hiddenFixed) {
        if (item.val) item.el.style.setProperty('visibility', item.val, item.prio);
        else item.el.style.removeProperty('visibility');
      }
      hiddenFixed.length = 0;
    };

    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;
    const totalWidth = Math.max(1, Math.min(pageRect.width, vw));
    const totalHeight = Math.max(1, Math.min(pageRect.height, 6000));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(totalWidth * dpr);
    canvas.height = Math.round(totalHeight * dpr);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    try {
      let covered = 0;
      let sliceIndex = 0;
      const targetScrollX = Math.max(0, pageRect.left + totalWidth > vw ? pageRect.left : origScrollX);

      while (covered < totalHeight && sliceIndex < 12) {
        const targetScrollY = Math.max(0, Math.round(pageRect.top + covered));
        // Hide fixed/sticky headers on slices after the first (and on the
        // first slice if we had to scroll away from the top of the page, so a
        // sticky header doesn't cover the top of the selected area).
        if (sliceIndex > 0 || targetScrollY > 0) {
          hideStickyFixedElements();
        }
        window.scrollTo(targetScrollX, targetScrollY);
        // Respect Chrome's captureVisibleTab rate limit (2/sec) on multi-slice stitches.
        await new Promise((r) => setTimeout(r, sliceIndex === 0 ? 70 : 560));

        const actualScrollX = window.scrollX;
        const actualScrollY = window.scrollY;
        const dataUrl = await this.captureVisibleTab();
        if (!dataUrl) break;

        const img = await this.loadImage(dataUrl);
        const sliceTop = Math.max(pageRect.top + covered, actualScrollY);
        const sliceBottom = Math.min(pageRect.top + totalHeight, actualScrollY + vh);
        const sliceH = sliceBottom - sliceTop;
        if (sliceH <= 0) break;

        const srcX = Math.max(0, Math.round((pageRect.left - actualScrollX) * dpr));
        const srcY = Math.max(0, Math.round((sliceTop - actualScrollY) * dpr));
        const srcW = Math.round(totalWidth * dpr);
        const srcH = Math.round(sliceH * dpr);
        const dstY = Math.round((sliceTop - pageRect.top) * dpr);

        ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, dstY, srcW, srcH);

        const nextCovered = sliceBottom - pageRect.top;
        if (nextCovered <= covered) break;
        covered = nextCovered;
        sliceIndex++;
      }
    } finally {
      restoreStickyFixedElements();
      window.scrollTo(origScrollX, origScrollY);
      if (this.overlay) this.overlay.style.display = prevDisplay;
      this._capturing = false;
    }

    return canvas;
  }

  async cropAndSolve(rect) {
    const canvas = await this.getCroppedCanvas(rect);
    const croppedBase64 = canvas.toDataURL('image/jpeg', 0.88);
    this.cleanup();

    // Broadcast the cropped image to overlay and sidepanel
    window.dispatchEvent(new CustomEvent('HOMEWORK_AI_SOLVE_IMAGE', {
      detail: { imageBase64: croppedBase64 }
    }));
  }

  async cropAndTranslate(rect) {
    const canvas = await this.getCroppedCanvas(rect);
    const croppedBase64 = canvas.toDataURL('image/jpeg', 0.88);
    this.cleanup();

    window.dispatchEvent(new CustomEvent('HOMEWORK_AI_SOLVE_IMAGE', {
      detail: { imageBase64: croppedBase64, mode: 'translate' }
    }));
  }

  async copySelection(rect, genDict) {
    const copyBtn = this.toolbar?.querySelector('#hwCropCopy');

    try {
      const canvas = await this.getCroppedCanvas(rect);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);

      if (copyBtn) {
        copyBtn.innerHTML = `${Icons.check(14)} <span class="hw-tb-label" id="hwCropCopyLabel">${genDict.copiedBtn}</span>`;
      }
    } catch (err) {
      console.error('Failed to copy cropped image:', err);
    }

    setTimeout(() => this.cleanup(), 500);
  }

  onKeyDown(e) {
    // Guards against ever reacting to Escape presses outside an active crop
    // session — belt-and-suspenders alongside the removeEventListener fix
    // below, so a future regression there can't resurrect the old bug where
    // a leaked listener re-ran cleanup() on every unrelated Escape press.
    if (!this.overlay) return;
    if (e.key === 'Escape') {
      this.cleanup();
    }
  }

  cleanup() {
    this.tipGlass?.destroy();
    this.tipGlass = null;
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    this.dragMode = null;
    this._capturing = false;
    this.selectionPageRect = null;
    // Capture flag must match what was passed to addEventListener() above —
    // omitting it here (defaults to false) would silently fail to remove a
    // capture-phase listener, same class of bug as the stale-bind() one this
    // replaced.
    window.removeEventListener('mousemove', this.boundMouseMove, true);
    window.removeEventListener('mouseup', this.boundMouseUp, true);
    window.removeEventListener('keydown', this.boundKeyDown, true);
    window.removeEventListener('scroll', this.boundScroll, true);
    window.dispatchEvent(new CustomEvent('HOMEWORK_AI_RESTORE_UI'));
  }
}

export const screenCropper = new ScreenCropper();

// Listen for START_CROP message from background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'START_CROP') {
    screenCropper.start();
  }
});
