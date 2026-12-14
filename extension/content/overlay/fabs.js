/**
 * Floating Action Buttons (FABs) Subcomponent
 */

import { Storage } from '../../shared/storage.js';
import { getI18n } from '../../shared/i18n.js';
import { NANO_STATUS } from '../../shared/nano-status.js';

export class OverlayFabs {
  constructor(overlay) {
    this.overlay = overlay;
    this.shadow = overlay.shadow;
    this.suppressNextClick = false;
    this.init();
  }

  init() {
    const s = this.shadow;

    // Toggle Drawer
    s.getElementById('hwFabToggle')?.addEventListener('click', () => {
      if (this.suppressNextClick) { this.suppressNextClick = false; return; }
      this.overlay.drawer.toggle();
    });

    // Silent Mode minimal model settings popup (does NOT open right sidebar)
    s.getElementById('hwFabModel')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.suppressNextClick) { this.suppressNextClick = false; return; }
      this.overlay.silentModelPopup?.toggle();
    });

    // Crop trigger
    const triggerCrop = async () => {
      if (this.suppressNextClick) { this.suppressNextClick = false; return; }
      const { routingStrategy = 'prefer_nano', apiConfigs = [], nanoDownloadState } = await Storage.get(['routingStrategy', 'apiConfigs', 'nanoDownloadState']);
      const enabledKeys = (apiConfigs || []).filter((c) => c.isEnabled && (c.apiKey || c.provider === 'ollama' || c.provider === 'lmstudio' || c.provider === 'chrome-builtin'));

      if (routingStrategy === 'config_only' && enabledKeys.length === 0) {
        chrome.runtime.sendMessage({ action: 'OPEN_OPTIONS' });
        return;
      }

      if (enabledKeys.length === 0 && !nanoDownloadState?.inProgress) {
        const blocked = await this.overlay.drawer.isNanoHardBlocked(enabledKeys.length);
        if (blocked) {
          const { uiLanguage = 'en' } = await Storage.get(['uiLanguage']);
          this.overlay.showToast(getI18n(uiLanguage).aiUnavailableToast || 'No AI provider ready — open Settings to add one.');
          chrome.runtime.sendMessage({ action: 'OPEN_OPTIONS', hash: 'builtin-nano' });
          return;
        }
      }

      if (this.overlay.drawer.isOpen) {
        this.overlay.drawer.wasOpenBeforeCrop = true;
        this.overlay.drawer.toggle(false);
      }
      window.dispatchEvent(new CustomEvent('HOMEWORK_AI_START_CROP'));
    };

    s.getElementById('hwFabCrop')?.addEventListener('click', triggerCrop);
    s.getElementById('hwBtnCapture')?.addEventListener('click', triggerCrop);

    this.setupHoverRevealDelay();
    this.makeFabContainerDraggable();
    Storage.get(['fabPosition']).then(({ fabPosition }) => {
      this.savedFabPosition = fabPosition;
      this.applyPosition(fabPosition);
    });
    this.updateGatingVisual();

    window.addEventListener('resize', () => {
      if (this.savedFabPosition) {
        this.applyPosition(this.savedFabPosition);
      }
    });

    window.addEventListener('HOMEWORK_AI_START_CROP', () => {
      if (this.overlay.drawer.isOpen) {
        this.overlay.drawer.wasOpenBeforeCrop = true;
        this.overlay.drawer.toggle(false);
      }
    });

    // Hide all in-page extension elements when screenshot capture starts
    window.addEventListener('HOMEWORK_AI_HIDE_ALL_UI', () => {
      const drawer = s.getElementById('hwDrawer');
      const fab = s.getElementById('hwFabContainer');
      const card = this.overlay.floatingCard?.popupCard;
      const collapsedFab = s.getElementById('hwCardCollapsedFab');
      if (drawer) drawer.style.display = 'none';
      if (fab) {
        fab.style.display = 'none';
        fab.classList.remove('hw-fab-revealed');
      }
      clearTimeout(this._revealTimer);
      if (card) card.style.display = 'none';
      if (collapsedFab) collapsedFab.style.display = 'none';
      this.overlay.silentModelPopup?.close();
    });

    // Restore extension UI when crop is completed or cancelled
    window.addEventListener('HOMEWORK_AI_RESTORE_UI', () => {
      const drawer = s.getElementById('hwDrawer');
      const fab = s.getElementById('hwFabContainer');
      if (drawer) drawer.style.display = '';
      Storage.get(['enableFloatingButton']).then(({ enableFloatingButton = true }) => {
        if (enableFloatingButton && fab) {
          fab.style.display = 'flex';
        }
      });
    });
  }

  async updateGatingVisual() {
    const crop = this.shadow.getElementById('hwFabCrop');
    if (!crop) return;
    const { apiConfigs = [], nanoDownloadState } = await Storage.get(['apiConfigs', 'nanoDownloadState']);
    const enabledCount = (apiConfigs || []).filter((c) => c.isEnabled && (c.apiKey || c.provider === 'ollama' || c.provider === 'lmstudio' || c.provider === 'chrome-builtin')).length;
    let blocked = false;
    if (enabledCount === 0 && !nanoDownloadState?.inProgress) {
      blocked = await this.overlay.drawer.isNanoHardBlocked(enabledCount);
    }
    crop.classList.toggle('hw-fab-blocked', blocked);
  }

  applyAppearance(enableFloatingButton = true, fabSize = 'normal', fabOpacity = 90, fabAutoHide = true, fabBlur = 8) {
    const fab = this.shadow.getElementById('hwFabContainer');
    if (!fab) return;

    fab.style.display = enableFloatingButton ? 'flex' : 'none';
    fab.classList.remove('hw-fab-size-tiny', 'hw-fab-size-small', 'hw-fab-size-normal', 'hw-fab-size-large');
    fab.classList.add(`hw-fab-size-${fabSize || 'normal'}`);
    fab.style.setProperty('--hw-fab-alpha', (fabOpacity / 100).toFixed(2));
    fab.style.setProperty('--hw-fab-blur', `${fabBlur}px`);
    fab.classList.toggle('hw-fab-static', !fabAutoHide);
  }

  // Docks the FAB cluster at a saved { dock: 'left'|'right', top } position
  // (from a previous drag), or resets to the default right/bottom-120px CSS
  // position when there is none yet.
  applyPosition(fabPosition) {
    const fab = this.shadow.getElementById('hwFabContainer');
    if (!fab) return;

    if (!fabPosition || typeof fabPosition.top !== 'number') {
      fab.style.left = '';
      fab.style.right = '';
      fab.style.top = '';
      fab.style.bottom = '';
      fab.classList.remove('hw-fab-dock-left');
      return;
    }

    const margin = 12;
    const height = 92;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const top = vh > height + margin * 2
      ? Math.max(margin, Math.min(vh - height - margin, fabPosition.top))
      : Math.max(margin, fabPosition.top);

    fab.style.bottom = 'auto';
    fab.style.top = `${top}px`;
    if (fabPosition.dock === 'left') {
      fab.style.right = '';
      fab.style.left = '0px';
      fab.classList.add('hw-fab-dock-left');
    } else {
      fab.style.left = '';
      fab.style.right = '0px';
      fab.classList.remove('hw-fab-dock-left');
    }
  }

  // Delays revealing the auto-hidden FAB cluster by 500ms on hover so
  // brushing the pointer past the screen edge doesn't accidentally pop out
  // the buttons. Leaving before 500ms cancels the timer cleanly.
  setupHoverRevealDelay() {
    const fab = this.shadow.getElementById('hwFabContainer');
    if (!fab) return;
    this._revealTimer = null;

    fab.addEventListener('mouseenter', () => {
      if (fab.classList.contains('hw-fab-static') || fab.classList.contains('hw-fab-revealed')) return;
      clearTimeout(this._revealTimer);
      this._revealTimer = setTimeout(() => {
        fab.classList.add('hw-fab-revealed');
      }, 500);
    });

    fab.addEventListener('mouseleave', () => {
      clearTimeout(this._revealTimer);
      this._revealTimer = null;
      if (!fab.classList.contains('hw-fab-dragging')) {
        fab.classList.remove('hw-fab-revealed');
      }
    });
  }

  // Click-and-hold on either button drags the whole cluster; releasing snaps
  // it flush against whichever side (left/right) it's nearest to and saves
  // that position so it's restored on the next page load.
  makeFabContainerDraggable() {
    const fab = this.shadow.getElementById('hwFabContainer');
    if (!fab) return;

    const margin = 12;
    let isPressed = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let offsetX = 0;
    let offsetY = 0;

    const finishDragAndSnap = () => {
      const rect = fab.getBoundingClientRect();
      const dockLeft = rect.left + rect.width / 2 < window.innerWidth / 2;
      const top = Math.max(margin, Math.min(window.innerHeight - rect.height - margin, rect.top));

      const fabPosition = { dock: dockLeft ? 'left' : 'right', top };
      this.savedFabPosition = fabPosition;
      this.applyPosition(fabPosition);
      Storage.set({ fabPosition });
    };

    const stopDragging = () => {
      const wasMoved = hasMoved;
      isPressed = false;
      hasMoved = false;
      fab.classList.remove('hw-fab-dragging');
      this.overlay.richTooltips?.suppress(false);
      if (wasMoved) {
        finishDragAndSnap();
      }
    };

    fab.addEventListener('dragstart', (e) => e.preventDefault());

    fab.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      isPressed = true;
      hasMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = fab.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
    });

    // Capture phase on both: a host page's own capture-phase mousemove/
    // mouseup handler (common on drag-and-drop-heavy sites — page builders,
    // Kanban boards, etc.) calling stopPropagation() would otherwise reach
    // `window` first and swallow the event before this bubble-phase listener
    // ever saw it — leaving `isPressed` stuck true forever after the very
    // first drag attempt (the mouseup that should clear it never arrives),
    // so the cluster would then silently follow the cursor on every future
    // mousemove, including ones that have nothing to do with dragging it.
    window.addEventListener('mousemove', (e) => {
      if (!isPressed) return;
      // e.buttons is a live snapshot of what's held down *right now* — if a
      // mouseup got lost somewhere (see above) this is what self-corrects on
      // the very next mousemove instead of staying stuck.
      if (e.buttons === 0) { stopDragging(); return; }

      if (!hasMoved) {
        // Small threshold so a plain click doesn't jitter the cluster by a pixel.
        if (Math.abs(e.clientX - startX) < 4 && Math.abs(e.clientY - startY) < 4) return;
        hasMoved = true;
        this.suppressNextClick = true;
        fab.classList.add('hw-fab-dragging');
        this.overlay.richTooltips?.suppress(true);
      }

      const width = fab.offsetWidth;
      const height = fab.offsetHeight;
      const left = Math.max(0, Math.min(window.innerWidth - width, e.clientX - offsetX));
      const top = Math.max(0, Math.min(window.innerHeight - height, e.clientY - offsetY));

      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
      fab.style.left = `${left}px`;
      fab.style.top = `${top}px`;
    }, true);

    window.addEventListener('mouseup', () => {
      if (!isPressed) return;
      stopDragging();
    }, true);
  }
}
