/**
 * "Minimize" display mode for the floating solution/translation popup.
 *
 * A third alternative to the normal/compact card (see `popupCardSize` in
 * shared/storage.js): instead of showing the full card, a small circular
 * indicator sits fixed in the bottom-right corner of the page. It spins
 * while a Capture & Solve / selection-toolbar action is in flight, stops the
 * moment a result lands, and — hovering it reveals a small, bare-bones
 * preview of the answer/translation (no header, no footer, no title, none of
 * the full card's chrome) positioned relative to wherever the circle
 * actually is, always clamped inside the viewport.
 *
 * Deliberately a standalone component with its own DOM, not layered onto
 * OverlayFloatingCard's existing `.popupCard` — floating-card.js and
 * drawer.js only ever call the handful of methods below (start/updateContent/
 * finalize/showError/isActive/reset), never reach into this file's internals,
 * so this mode can evolve without risking the normal/compact card's own,
 * already-intricate rendering paths.
 */

import { Icons } from '../../shared/icons.js';
import { Storage } from '../../shared/storage.js';
import { renderAnswer } from '../../shared/markdown-katex.js';
import { speak, isSpeechAvailable } from '../../shared/tts.js';
import { resolveThemeColorRgb } from '../../shared/toolbar-theme-colors.js';
import { ensureStylesheet } from '../shadow-root.js';
import { attachLiquidGlassRefraction } from '../../shared/liquid-glass-refraction.js';

export class MinimizedCard {
  constructor(overlay) {
    this.overlay = overlay;
    this.shadow = overlay.shadow;
    this.responseText = '';
    this.status = 'idle'; // 'idle' | 'loading' | 'done' | 'error'
    this._popupVisible = false;
    this._hideTimer = null;
    this._isDragging = false;
    this._savedPosition = null;
    this.isSilent = false;
    this.circleEl = null;
    this.popupEl = null;
    this.init();
  }

  init() {
    ensureStylesheet('content/styles/minimized-card.css');
    this.buildDom();
    Storage.get(['miniCirclePosition']).then(({ miniCirclePosition }) => {
      this._savedPosition = miniCirclePosition || null;
      this.applyPosition(this._savedPosition);
    });
    window.addEventListener('resize', () => {
      if (this._savedPosition) this.applyPosition(this._savedPosition);
    });
  }

  buildDom() {
    const circle = document.createElement('div');
    circle.className = 'hw-mini-circle';
    circle.style.display = 'none';
    // Tiny curved half-arc shown only when dragged flush against a screen edge
    // (same size as the 18px circle, matching the FAB edge-arc aesthetic).
    circle.innerHTML = `
      <span class="hw-mini-edge-arc" aria-hidden="true">
        <svg viewBox="0 0 10 20" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M8 2 C2 6.5, 2 13.5, 8 18" stroke="rgba(255, 255, 255, 0.85)" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M8 2 C2 6.5, 2 13.5, 8 18" stroke="#64748b" stroke-width="1.6" stroke-linecap="round"/>
        </svg>
      </span>
    `;
    this.shadow.appendChild(circle);
    this.circleEl = circle;
    // blur here is just the attach-time starting point (matches
    // minimized-card.css's own --hw-mini-blur default) — _applyGlassTheme()
    // below rebuilds the real backdrop-filter string from the live
    // "Popup Blur" setting using this handle's filterId every time it runs.
    this.circleGlass = attachLiquidGlassRefraction(circle, { blur: 14, saturate: 1.8, border: 0.15 });

    const popup = document.createElement('div');
    popup.className = 'hw-mini-popup';
    popup.style.display = 'none';
    // The scrollable area (long answers) is a separate inner box from the
    // outer popup on purpose: #hwMiniModeSwitch below pokes half outside the
    // *outer* box's edge (see minimized-card.css), same trick as the card's
    // own #hwCardModeSwitch and hover-translate.js's granularity switcher.
    // If the switch's poke were inside the scrolling element instead, it'd
    // count as scrollable overflow and silently spawn a scrollbar even when
    // the actual content fits — this inner/outer split keeps "what scrolls"
    // and "what's allowed to visually stick out" as two different boxes.
    popup.innerHTML = `
      <div class="hw-mini-popup-scroll">
        <div class="hw-mini-popup-content"></div>
        <div class="hw-mini-popup-actions">
          <button type="button" class="hw-mini-icon-btn hw-mini-listen" title="${this.overlay.drawer.currentDict?.listen || ''}">${Icons.volume2(14)}</button>
          <button type="button" class="hw-mini-icon-btn hw-mini-copy" title="${this.overlay.drawer.currentDict?.copyBtn || ''}">${Icons.copy(14)}</button>
          <button type="button" class="hw-mini-icon-btn hw-mini-capture" title="${this.overlay.drawer.currentDict?.captureBtn || 'Capture'}">${Icons.scissors(13)}</button>
          <button type="button" class="hw-mini-icon-btn hw-mini-popup-close" title="${this.overlay.drawer.currentDict?.miniCloseLabel || 'Close'}">${Icons.x(13)}</button>
        </div>
      </div>
      <div class="hw-mode-switch hw-mini-mode-switch" id="hwMiniModeSwitch">
        <button class="hw-mode-dot" data-mode="normal" title="Normal">${Icons.layoutNormal(13)}</button>
        <button class="hw-mode-dot" data-mode="compact" title="Compact">${Icons.layoutCompact(13)}</button>
        <button class="hw-mode-dot" data-mode="minimize" title="Minimize">${Icons.layoutMinimize(13)}</button>
      </div>
    `;
    this.shadow.appendChild(popup);
    this.popupEl = popup;
    // Real per-instance refraction (shared/liquid-glass-refraction.js)
    // instead of the shared noise filter minimized-card.css still declares
    // for every other glass surface. blur here is just the attach-time
    // starting point (matches minimized-card.css's own --hw-mini-popup-blur
    // default) — like the circle above, _applyGlassTheme() rebuilds the
    // real backdrop-filter string from the live "Popup Blur" setting using
    // this handle's filterId every time it runs.
    this.popupGlass = attachLiquidGlassRefraction(popup, { blur: 6, saturate: 1.8 });

    circle.addEventListener('mouseenter', () => {
      if (!this._isDragging) this.openPopup();
    });
    circle.addEventListener('mouseleave', () => this.scheduleClosePopup());
    popup.addEventListener('mouseenter', () => this.cancelClosePopup());
    popup.addEventListener('mouseleave', () => this.scheduleClosePopup());

    this.makeCircleDraggable();
    this.setupMagneticPull();

    popup.querySelector('.hw-mini-popup-close').addEventListener('click', (e) => {
      e.stopPropagation();
      this.reset();
    });

    popup.querySelector('.hw-mini-capture').addEventListener('click', (e) => {
      e.stopPropagation();
      this.closePopup();
      window.dispatchEvent(new CustomEvent('HOMEWORK_AI_START_CROP'));
    });

    popup.querySelector('.hw-mini-listen').addEventListener('click', () => {
      // 'auto': the answer carries no declared language, so its own script
      // picks the voice — same reasoning as every other Listen button in
      // this extension (hover-translate.js, floating-card.js).
      speak(this.responseText, 'auto', document.documentElement.lang || '');
    });

    popup.querySelector('.hw-mini-copy').addEventListener('click', (e) => {
      navigator.clipboard.writeText(this.responseText || '');
      const btn = e.currentTarget;
      btn.classList.add('hw-mini-copied');
      const original = btn.innerHTML;
      btn.innerHTML = Icons.check(14);
      setTimeout(() => {
        btn.classList.remove('hw-mini-copied');
        btn.innerHTML = original;
      }, 1200);
    });

    if (!isSpeechAvailable()) {
      popup.querySelector('.hw-mini-listen').style.display = 'none';
    }

    // Same quick display-mode switcher as the real card's footer (see
    // overlay.js's #hwCardModeSwitch) — needed here too since there's no
    // card footer visible at all while minimized. Just writes the setting;
    // overlay.js's reactive applyAppearanceSettings() does the actual
    // handoff back to the real card.
    popup.querySelectorAll('#hwMiniModeSwitch .hw-mode-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        Storage.set({ popupCardSize: btn.dataset.mode });
      });
    });
  }

  applyPosition(pos) {
    const circle = this.circleEl;
    if (!circle) return;
    circle.classList.remove('hw-mini-edge-left', 'hw-mini-edge-right', 'hw-mini-edge-top', 'hw-mini-edge-bottom');

    if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') {
      circle.style.left = '';
      circle.style.top = '';
      circle.style.right = '';
      circle.style.bottom = '';
      return;
    }

    const size = 22;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 720;
    const maxL = Math.max(0, vw - size);
    const maxT = Math.max(0, vh - size);
    let left = Math.max(0, Math.min(maxL, pos.left));
    let top = Math.max(0, Math.min(maxT, pos.top));
    const edge = pos.edge || null;

    circle.style.right = 'auto';
    circle.style.bottom = 'auto';

    if (edge === 'left') {
      left = 0;
      circle.classList.add('hw-mini-edge-left');
    } else if (edge === 'right') {
      circle.style.left = 'auto';
      circle.style.right = '0px';
      circle.style.top = `${top}px`;
      circle.classList.add('hw-mini-edge-right');
      return;
    } else if (edge === 'top') {
      top = 0;
      circle.classList.add('hw-mini-edge-top');
    } else if (edge === 'bottom') {
      circle.style.top = 'auto';
      circle.style.bottom = '0px';
      circle.style.left = `${left}px`;
      circle.classList.add('hw-mini-edge-bottom');
      return;
    }

    circle.style.left = `${left}px`;
    circle.style.top = `${top}px`;
  }

  makeCircleDraggable() {
    const circle = this.circleEl;
    if (!circle) return;

    const EDGE_SNAP = 6;
    let isPressed = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let offsetX = 0;
    let offsetY = 0;

    const finishDrag = () => {
      const wasMoved = hasMoved;
      isPressed = false;
      hasMoved = false;
      this._isDragging = false;
      circle.classList.remove('hw-mini-dragging');
      if (!wasMoved) return;

      const rect = circle.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(0, Math.min(vw - rect.width, rect.left));
      const top = Math.max(0, Math.min(vh - rect.height, rect.top));

      let edge = null;
      if (left <= EDGE_SNAP) edge = 'left';
      else if (vw - (left + rect.width) <= EDGE_SNAP) edge = 'right';
      else if (top <= EDGE_SNAP) edge = 'top';
      else if (vh - (top + rect.height) <= EDGE_SNAP) edge = 'bottom';

      const pos = { left, top, edge };
      this._savedPosition = pos;
      this.applyPosition(pos);
      Storage.set({ miniCirclePosition: pos });
    };

    circle.addEventListener('dragstart', (e) => e.preventDefault());

    circle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      isPressed = true;
      hasMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = circle.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
    });

    window.addEventListener('mousemove', (e) => {
      if (!isPressed) return;
      if (e.buttons === 0) { finishDrag(); return; }

      if (!hasMoved) {
        if (Math.abs(e.clientX - startX) < 4 && Math.abs(e.clientY - startY) < 4) return;
        hasMoved = true;
        this._isDragging = true;
        this._resetMagneticOffset();
        this.closePopup();
        circle.classList.remove('hw-mini-edge-left', 'hw-mini-edge-right', 'hw-mini-edge-top', 'hw-mini-edge-bottom');
        circle.classList.add('hw-mini-dragging');
      }

      const w = circle.offsetWidth || 22;
      const h = circle.offsetHeight || 22;
      const left = Math.max(0, Math.min(window.innerWidth - w, e.clientX - offsetX));
      const top = Math.max(0, Math.min(window.innerHeight - h, e.clientY - offsetY));

      circle.style.right = 'auto';
      circle.style.bottom = 'auto';
      circle.style.left = `${left}px`;
      circle.style.top = `${top}px`;
    }, true);

    window.addEventListener('mouseup', () => {
      if (!isPressed) return;
      finishDrag();
    }, true);
  }

  _resetMagneticOffset() {
    if (!this._magActive || !this.circleEl) return;
    this._magActive = false;
    this._magX = 0;
    this._magY = 0;
    this.circleEl.style.setProperty('--hw-mini-mag-x', '0px');
    this.circleEl.style.setProperty('--hw-mini-mag-y', '0px');
  }

  // Subtle magnetic pull: when the pointer moves within 87px of the free-
  // floating minimized circle, smoothly pull it up to 16px toward the cursor
  // via the standalone CSS `translate` property (independent of spin/scale).
  // While the hover popup is open, freeze the current offset in place instead
  // of snapping back to (0,0) so the circle never jumps out from under the cursor.
  setupMagneticPull() {
    const circle = this.circleEl;
    if (!circle) return;
    const RADIUS = 87;
    const MAX_PULL = 16;
    this._magActive = false;
    this._magX = 0;
    this._magY = 0;

    window.addEventListener('mousemove', (e) => {
      if (!this.isActive() || this._isDragging || circle.style.display === 'none') {
        this._resetMagneticOffset();
        return;
      }
      // Keep the circle locked steady while the user is reading/interacting with the popup.
      if (this._popupVisible) return;

      const isEdgeDocked = circle.classList.contains('hw-mini-edge-left')
        || circle.classList.contains('hw-mini-edge-right')
        || circle.classList.contains('hw-mini-edge-top')
        || circle.classList.contains('hw-mini-edge-bottom');
      if (isEdgeDocked) {
        this._resetMagneticOffset();
        return;
      }

      const rect = circle.getBoundingClientRect();
      // Subtract current magnetic offset so the base center stays stable (no feedback oscillation).
      const baseCx = rect.left + rect.width / 2 - this._magX;
      const baseCy = rect.top + rect.height / 2 - this._magY;
      const dx = e.clientX - baseCx;
      const dy = e.clientY - baseCy;
      const dist = Math.hypot(dx, dy);

      if (dist < RADIUS && dist > 1) {
        const pull = (1 - dist / RADIUS) * MAX_PULL;
        const tx = (dx / dist) * pull;
        const ty = (dy / dist) * pull;
        this._magActive = true;
        this._magX = tx;
        this._magY = ty;
        circle.style.setProperty('--hw-mini-mag-x', `${tx.toFixed(1)}px`);
        circle.style.setProperty('--hw-mini-mag-y', `${ty.toFixed(1)}px`);
      } else {
        this._resetMagneticOffset();
      }
    }, { passive: true });

    document.addEventListener('mouseleave', () => {
      if (!this._popupVisible) this._resetMagneticOffset();
    });
  }

  isActive() {
    return this.status === 'loading' || this.status === 'done' || this.status === 'error';
  }

  // Fire-and-forget: both the ring and the popup already have sensible glass
  // defaults (see minimized-card.css) and don't need to block on this — they
  // just repaint a moment later. The ring and its hover-revealed popup are
  // one and the same widget visually, so both follow the Homework Helper
  // Popup's own settings (popupCardTheme/popupOpacity/popupBlur) — the ring's
  // accent colour matches whatever the popup above it will show instead of
  // the unrelated Selection Toolbar theme — same as everything else in this
  // file re-reading its settings fresh rather than caching them.
  _applyGlassTheme() {
    Storage.get(['popupCardTheme', 'popupOpacity', 'popupBlur', 'silentMode']).then(
      ({ popupCardTheme, popupOpacity = 60, popupBlur = 6, silentMode = false }) => {
        const isSilent = !!silentMode;
        this.isSilent = isSilent;
        this.circleEl.classList.toggle('hw-mini-silent', isSilent);
        this.popupEl.classList.toggle('hw-mini-silent', isSilent);
        if (this._popupVisible) this.renderPopupContent();

        const popupAlpha = (popupOpacity / 100).toFixed(2);
        this.circleEl.style.setProperty('--hw-mini-rgb', resolveThemeColorRgb(popupCardTheme));
        this.circleEl.style.setProperty('--hw-mini-alpha', popupAlpha);
        this.circleEl.style.setProperty('--hw-mini-blur', `${popupBlur}px`);
        this.popupEl.style.setProperty('--hw-mini-popup-alpha', popupAlpha);
        this.popupEl.style.setProperty('--hw-mini-popup-blur', `${popupBlur}px`);
        // The two custom properties just set above only drive
        // minimized-card.css's own pre-JS fallback backdrop-filter (see its
        // file comment) — each element's real, live one is its own
        // per-instance refraction filter (circleGlass/popupGlass, attached
        // in buildDom()), which needs its filterId rebuilt into the string
        // by hand here since popupBlur can change after attach time.
        // Glass Tint Overlay, same isAccentTheme split as the real card's
        // applyAppearanceSettings() (content/overlay.js) — an explicit accent
        // theme tints this popup's own glass background too, not just the
        // hover-tint on its action buttons below (which already reads
        // --hw-accent-rgb, but had nothing but the ambient default to read
        // until now since nothing in this file ever set it for this element).
        const isAccentTheme = !isSilent && !['auto', 'glass-light', 'glass-dark'].includes(popupCardTheme);
        const accentRgb = resolveThemeColorRgb(popupCardTheme);
        this.popupEl.style.setProperty('--hw-accent-rgb', accentRgb);
        this.popupEl.style.background = isAccentTheme
          ? `linear-gradient(135deg, rgba(${accentRgb}, 0.20) 0%, rgba(${accentRgb}, 0.08) 100%), rgba(var(--hw-glass-rgb, 255, 255, 255), ${popupAlpha})`
          : '';
        this.popupEl.style.borderColor = isAccentTheme
          ? `rgba(${accentRgb}, 0.38)`
          : '';
        if (isSilent) {
          this.circleEl.style.backdropFilter = 'none';
          this.circleEl.style.webkitBackdropFilter = 'none';
        } else {
          const circleGlassId = this.circleGlass?.filterId;
          const circleBackdrop = circleGlassId
            ? `url(#${circleGlassId}) blur(${popupBlur}px) saturate(180%)`
            : `blur(${popupBlur}px) saturate(180%)`;
          this.circleEl.style.backdropFilter = circleBackdrop;
          this.circleEl.style.webkitBackdropFilter = circleBackdrop;
        }
        const popupGlassId = this.popupGlass?.filterId;
        const popupBackdrop = popupGlassId
          ? `url(#${popupGlassId}) blur(${popupBlur}px) saturate(180%)`
          : `blur(${popupBlur}px) saturate(180%)`;
        this.popupEl.style.backdropFilter = popupBackdrop;
        this.popupEl.style.webkitBackdropFilter = popupBackdrop;
        // 'glass-light'/'glass-dark' pin this popup's own glass regardless of
        // the global overlayTheme, same override .hw-solution-card gets from
        // its own identical .theme-glass-light/.theme-glass-dark classes.
        this.popupEl.classList.remove('theme-glass-light', 'theme-glass-dark');
        if (popupCardTheme === 'glass-light' || popupCardTheme === 'glass-dark') {
          this.popupEl.classList.add(`theme-${popupCardTheme}`);
        }
      }
    );
  }

  applySilentMode(silentMode) {
    this.isSilent = !!silentMode;
    this.circleEl?.classList.toggle('hw-mini-silent', this.isSilent);
    this.popupEl?.classList.toggle('hw-mini-silent', this.isSilent);
    if (this._popupVisible) this.renderPopupContent();
    this._applyGlassTheme();
  }

  // Called instead of showing the real card — starts (or restarts, if one
  // was already showing) the loading spin. A fresh solve/translate always
  // reuses the same circle rather than stacking a second one.
  start() {
    this.responseText = '';
    this.status = 'loading';
    this.circleEl.classList.remove('hw-mini-done', 'hw-mini-error');
    this.circleEl.classList.add('hw-mini-loading');
    this.circleEl.style.display = 'flex';
    if (this._popupVisible) this.renderPopupContent();
    this._applyGlassTheme();
  }

  // Takes over an in-flight or already-finished/errored response that was
  // showing in the real card — used when the mode switcher (or the Options
  // page's own setting) flips to Minimize mid-session. Unlike start(), this
  // doesn't reset back to a fresh loading state; it adopts whatever
  // status/text the card already had, including 'done'/'error', so the
  // circle picks up exactly where the card left off instead of restarting.
  adopt(status, responseText) {
    this.status = status || 'loading';
    this.responseText = responseText || '';
    this.circleEl.classList.remove('hw-mini-loading', 'hw-mini-done', 'hw-mini-error');
    this.circleEl.classList.add(`hw-mini-${this.status}`);
    this.circleEl.style.display = 'flex';
    if (this._popupVisible) this.renderPopupContent();
    this._applyGlassTheme();
  }

  // The inverse of adopt() — used when the switcher flips away from Minimize
  // mid-session. Hands back whatever status/text the circle was showing so
  // the real card can pick up exactly where it left off, then clears itself:
  // resetting status to 'idle' makes isActive() false, which is what makes
  // drawer.js's per-chunk isActive() check route the *next* stream chunk
  // back into the real card instead of this circle.
  handoff() {
    const snapshot = { status: this.status, responseText: this.responseText };
    this.circleEl.classList.remove('hw-mini-loading', 'hw-mini-done', 'hw-mini-error');
    this.circleEl.style.display = 'none';
    this.closePopup();
    this.status = 'idle';
    this.responseText = '';
    return snapshot;
  }

  // `text` is the full accumulated answer so far (drawer.js appends chunks
  // itself and passes the running total), not just the new delta.
  updateContent(text) {
    this.responseText = text;
    if (this._popupVisible) {
      this.renderPopupContent();
      this.positionPopup();
    }
  }

  finalize() {
    this.status = 'done';
    this.circleEl.classList.remove('hw-mini-loading');
    this.circleEl.classList.add('hw-mini-done');
    if (this._popupVisible) {
      this.renderPopupContent();
      this.positionPopup();
      this.popupGlass?.refresh();
    }
  }

  showError(message) {
    this.status = 'error';
    this.responseText = message || '';
    this.circleEl.classList.remove('hw-mini-loading');
    this.circleEl.classList.add('hw-mini-error');
    if (this._popupVisible) {
      this.renderPopupContent();
      this.positionPopup();
      this.popupGlass?.refresh();
    }
  }

  // Fully dismisses the indicator (the hover "X"). Nothing else in the
  // extension currently calls this — a fresh start() on the next solve/
  // translate is what normally replaces whatever's showing.
  reset() {
    this.status = 'idle';
    this.responseText = '';
    this.circleEl.classList.remove('hw-mini-loading', 'hw-mini-done', 'hw-mini-error');
    this.circleEl.style.display = 'none';
    this.closePopup();
  }

  openPopup() {
    this.cancelClosePopup();
    this.renderPopupContent();
    this.positionPopup();
    this.popupEl.style.display = 'block';
    this._popupVisible = true;
    // Content (and therefore size) is different on every open — refresh
    // immediately instead of waiting on the ResizeObserver's 120ms debounce,
    // so the very first frame shown already has a correctly-sized map.
    this.popupGlass?.refresh();
  }

  scheduleClosePopup() {
    this.cancelClosePopup();
    // Short grace period so moving the cursor from the circle up into the
    // popup (or back) doesn't flicker it shut mid-transit.
    this._hideTimer = setTimeout(() => this.closePopup(), 180);
  }

  cancelClosePopup() {
    if (this._hideTimer) {
      clearTimeout(this._hideTimer);
      this._hideTimer = null;
    }
  }

  closePopup() {
    this.popupEl.style.display = 'none';
    this._popupVisible = false;
    this._resetMagneticOffset();
  }

  renderPopupContent() {
    const el = this.popupEl.querySelector('.hw-mini-popup-content');
    if (!el) return;
    const isSilent = this.isSilent || this.popupEl.classList.contains('hw-mini-silent');
    const hasResult = this.status === 'done' && !!this.responseText;

    const listenBtn = this.popupEl.querySelector('.hw-mini-listen');
    const copyBtn = this.popupEl.querySelector('.hw-mini-copy');
    const captureBtn = this.popupEl.querySelector('.hw-mini-capture');
    if (listenBtn) listenBtn.style.display = (!isSilent && hasResult && isSpeechAvailable()) ? 'inline-flex' : 'none';
    if (copyBtn) copyBtn.style.display = (!isSilent && hasResult) ? 'inline-flex' : 'none';
    if (captureBtn) captureBtn.style.display = isSilent ? 'inline-flex' : 'none';

    if (this.status === 'error') {
      el.innerHTML = `<span style="color:#ef4444;">${this.responseText || 'Error'}</span>`;
    } else if (this.responseText) {
      // allowMarkdownDict so a single-word translate result (the free
      // engines' own legacy markdown shape, see floating-card.js's own
      // /^\*\*.+?\*\*\s*\/[^/\n]+\// check) renders through the same
      // structured word/phonetic/POS/gloss layout the real card uses,
      // instead of a flat dump of plain text lines — see
      // minimized-card.css's own .hw-mini-popup-content .hw-dict-* rules
      // for why those need their own, non-theme-aware copy of overlay.css's
      // dictionary styling. The inline per-term Listen icons this also
      // draws work automatically: bindSpeakButtons() in floating-card.js's
      // init() already delegates from the whole shared shadow root, not
      // just the real card.
      el.innerHTML = renderAnswer(this.responseText, {
        allowMarkdownDict: true,
        speakLabel: this.overlay.drawer.currentDict?.listen || 'Listen',
        targetLang: this.overlay.floatingCard?.targetLang || 'auto',
      });
    } else {
      el.innerHTML = `<span class="hw-mini-loading-text">${this.overlay.drawer.currentDict?.thinking || 'Đang xử lý…'}</span>`;
    }
  }

  // Positions the preview relative to wherever the draggable circle currently
  // sits on screen: opens below when the circle is in the upper half (or lacks
  // space above), and above when in the lower half, always clamped inside the
  // viewport.
  positionPopup() {
    const rect = this.circleEl.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const margin = 14;
    const gap = 10;

    const wasVisible = this._popupVisible && this.popupEl.style.display === 'block';
    if (!wasVisible) {
      this.popupEl.style.visibility = 'hidden';
      this.popupEl.style.display = 'block';
    }
    const pw = this.popupEl.offsetWidth;
    const ph = this.popupEl.offsetHeight;

    let left = rect.left + rect.width / 2 - pw / 2;
    if (left < margin) left = margin;
    if (left + pw > vw - margin) left = vw - pw - margin;

    const spaceAbove = rect.top - margin - gap;
    const spaceBelow = vh - rect.bottom - margin - gap;
    const preferBelow = (rect.top + rect.height / 2 < vh / 2) || (spaceAbove < ph && spaceBelow > spaceAbove);

    let top = preferBelow ? rect.bottom + gap : rect.top - ph - gap;
    top = Math.max(margin, Math.min(vh - ph - margin, top));

    this.popupEl.style.left = `${left}px`;
    this.popupEl.style.top = `${top}px`;
    if (!wasVisible) {
      this.popupEl.style.visibility = 'visible';
    }
  }
}
