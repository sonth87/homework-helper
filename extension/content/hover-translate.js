/**
 * Quick Hover Translate (Content Script)
 * Hovering over a word/sentence/paragraph on any webpage (optionally while
 * holding a modifier key) shows a compact translation tooltip, without
 * needing to select text first. Target language always follows the
 * extension's chat-panel language (outputLanguage).
 *
 * Deliberately independent of the AI Key Pool / Gemini Nano: firing on
 * every hovered word needs to be instant and free, not an LLM call per
 * lookup. Translation goes through the background's QUICK_TRANSLATE handler
 * (extension/background/service-worker.js), which calls the free,
 * unauthenticated Google Translate endpoint — the same "translatorVendor"
 * approach the reference ENVI extension uses, no API key or user setup
 * required. This is why the feature works even with zero AI providers
 * configured, unlike every other AI-backed tool in this extension.
 *
 * Standalone singleton, same shape as selection-tooltip.js: it renders
 * plain DOM nodes into the shared Shadow DOM root (shadow-root.js), styled
 * by content/styles/tooltip.css.
 */

import { Storage, SUPPORTED_LANGUAGES, TRANSLATE_LANGUAGES } from '../shared/storage.js';
import { getHoverTranslateI18n } from '../shared/i18n.js';
import { Icons } from '../shared/icons.js';
import { speak, isSpeechAvailable } from '../shared/tts.js';
import { buildHighlight, isValidHighlightStyle, DEFAULT_HIGHLIGHT_STYLE } from '../shared/highlight-styles.js';
import { getSharedShadowRoot, ensureStylesheet } from './shadow-root.js';
import { attachLiquidGlassRefraction } from '../shared/liquid-glass-refraction.js';

const SETTINGS_KEYS = [
  'enableHoverTranslate',
  'hoverTranslateModifiers', 'hoverTranslateGranularity', 'hoverTranslateDelay',
  'hoverTranslateOpacity', 'hoverTranslateBlur', 'hoverTranslateFontSize', 'hoverTranslateMaxWidth', 'hoverTranslateTheme',
  'hoverTranslateHighlight', 'hoverTranslateHighlightColor', 'hoverTranslateHighlightOpacity', 'hoverTranslateHighlightStyle',
  'hoverTranslateAnimation', 'outputLanguage', 'disabledSites', 'uiLanguage', 'overlayTheme',
  'toolbarTheme', 'toolbarOpacity', 'toolbarBlur', 'silentMode',
];

const MODIFIER_EVENT_KEYS = { ctrl: 'ctrlKey', shift: 'shiftKey', alt: 'altKey', meta: 'metaKey' };

// '#rrggbb' -> 'R, G, B' for CSS custom properties (tooltip.css's --hl-rgb),
// which need bare components to compose rgba(var(--hl-rgb), alpha) — a hex
// string can't be dropped straight into rgba(). Returns null on anything
// that isn't a plain 6-digit hex color, so callers can fall back cleanly
// instead of painting a broken/transparent highlight from a bad setting.
function hexToRgbString(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// Shared by detectParagraph() and findBlockContainer(): the tags treated as
// "one block of text" when walking up from a hovered Text node.
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'TD', 'TH', 'ARTICLE', 'SECTION', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FIGCAPTION']);

// Quick granularity switcher rendered on the tooltip (see showLoadingTooltip()
// and changeGranularity()). Icons are a deliberate 1/2/3-line progression —
// more lines standing in for "more text" — rather than pulling in new global
// icons from shared/icons.js for a control this narrowly scoped.
const GRANULARITY_OPTIONS = [
  {
    id: 'word',
    dictKey: 'granularityWord',
    icon: '<svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="2" y1="7" x2="9" y2="7"/></svg>',
  },
  {
    id: 'sentence',
    dictKey: 'granularitySentence',
    icon: '<svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="2" y1="5" x2="12" y2="5"/><line x1="2" y1="9" x2="8" y2="9"/></svg>',
  },
  {
    id: 'paragraph',
    dictKey: 'granularityParagraph',
    icon: '<svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="2" y1="3.5" x2="12" y2="3.5"/><line x1="2" y1="7" x2="12" y2="7"/><line x1="2" y1="10.5" x2="8" y2="10.5"/></svg>',
  },
];

class HoverTranslate {
  constructor() {
    this.settings = {};
    this.dict = {};
    this.tooltip = null;
    this.selectionIndicator = null;
    this.isPinned = false;
    this._isResizing = false;
    this._isDraggingTip = false;
    this._customSize = null;
    this.lastPoint = null;
    this.dwellTimer = null;
    this.epoch = 0;
    this._activeRect = null;
    this._lastText = null;
    this._spokenText = '';
    this._lastPoint = null;
    this._highlightBoxes = [];
    this._selectedText = '';
    this._selectionRange = null;
    this._selectionRect = null;
    this._indicatorHoverTimer = null;
    this._selectionTipCloseTimer = null;
    this._isSelectionTranslation = false;
    this.init();
  }

  async init() {
    // Loaded eagerly so the sheet has landed well before the user ever
    // dwells over text — see shadow-root.js.
    ensureStylesheet('content/styles/tooltip.css');

    await this.loadSettings();

    document.addEventListener('mousemove', this.handleMouseMove.bind(this), { passive: true });
    document.addEventListener('mouseleave', () => this.hideTooltip());
    document.addEventListener('scroll', () => {
      this.hideTooltip();
      this.updateSelectionIndicatorPosition();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.hideTooltip();
        this.removeSelectionIndicator();
      }
      this.refreshModifierState(e);
    });
    // ctrlKey/shiftKey/altKey/metaKey on this.lastPoint are otherwise only
    // ever refreshed by mousemove — pressing (or releasing) the configured
    // modifier while the cursor is already resting still on text, with no
    // further mouse movement, left the pending dwell check reading whatever
    // modifier state happened to be true on the last real mousemove instead
    // of what's actually held right now, so it silently failed
    // modifiersMatch() until the next move. See refreshModifierState().
    document.addEventListener('keyup', (e) => {
      this.refreshModifierState(e);
      if (e.shiftKey || ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
        setTimeout(() => this.checkSelectionIndicator(), 30);
      }
    });
    document.addEventListener('mousedown', (e) => {
      const isTip = e.composedPath ? e.composedPath().includes(this.tooltip) : false;
      const isIndicator = this.selectionIndicator && e.composedPath ? e.composedPath().includes(this.selectionIndicator) : false;
      if (this.tooltip && !isTip && !this.isPinned) this.hideTooltip();
      if (this.selectionIndicator && !isIndicator) {
        setTimeout(() => this.checkSelectionIndicator(), 50);
      }
    });
    document.addEventListener('mouseup', (e) => this.handleMouseUp(e));
    document.addEventListener('selectionchange', () => this.handleSelectionChange());
    window.addEventListener('resize', () => this.handleResize());

    window.addEventListener('HOMEWORK_AI_OPEN_POPUP', () => {
      this.hideTooltip();
      this.removeSelectionIndicator();
    });
    window.addEventListener('HOMEWORK_AI_HIDE_ALL_UI', () => {
      this.hideTooltip(true);
      this.removeSelectionIndicator();
    });

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && SETTINGS_KEYS.some((k) => k in changes)) {
          this.loadSettings();
        }
      });
    }
  }

  async loadSettings() {
    this.settings = await Storage.get(SETTINGS_KEYS);
    this.dict = getHoverTranslateI18n(this.settings.uiLanguage || 'en');
    if (!this.settings.enableHoverTranslate) {
      this.hideTooltip();
      this.removeSelectionIndicator();
    } else if (this.selectionIndicator) {
      this.applySelectionIndicatorTheme(this.selectionIndicator);
    }
  }

  handleMouseMove(e) {
    this.lastPoint = {
      x: e.clientX, y: e.clientY,
      ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
      target: e.target,
    };
    clearTimeout(this.dwellTimer);

    if (this.tooltip) {
      if (this.isPinned || this._isResizing || this._isDraggingTip) {
        clearTimeout(this._selectionTipCloseTimer);
        this._selectionTipCloseTimer = null;
      } else {
        // Not e.target.closest(...): the tip lives inside the shared Shadow
        // DOM (shadow-root.js), and this listener is on document — outside
        // that tree — so a mousemove originating inside the tip gets
        // retargeted to the shadow host, never the tip itself. composedPath()
        // still carries the real path across the shadow boundary.
        const path = e.composedPath ? e.composedPath() : [];
        const overTooltip = path.includes(this.tooltip);
        const overIndicator = this.selectionIndicator && path.includes(this.selectionIndicator);

        let nearTarget = false;
        if (this._activeRect) {
          const buffer = this._isSelectionTranslation ? 90 : 40;
          nearTarget = this.pointNearRect(e.clientX, e.clientY, this._activeRect, buffer);
        }
        if (this.selectionIndicator && !nearTarget) {
          const indRect = this.selectionIndicator.getBoundingClientRect();
          nearTarget = this.pointNearRect(e.clientX, e.clientY, indRect, 60);
        }

        if (overTooltip || overIndicator || nearTarget) {
          clearTimeout(this._selectionTipCloseTimer);
          this._selectionTipCloseTimer = null;
        } else {
          if (this._isSelectionTranslation) {
            if (!this._selectionTipCloseTimer) {
              this._selectionTipCloseTimer = setTimeout(() => {
                this._selectionTipCloseTimer = null;
                this.hideTooltip();
              }, 350);
            }
          } else {
            this.hideTooltip();
          }
        }
      }
    }

    if (!this.settings.enableHoverTranslate) return;
    this.dwellTimer = setTimeout(() => this.onDwell(), this.settings.hoverTranslateDelay || 350);
  }

  // Keydown/keyup handler: the cursor doesn't move when a modifier key alone
  // is pressed or released, so if the mouse was already resting still on
  // text before/without any further mousemove, this.lastPoint's
  // ctrlKey/shiftKey/altKey/metaKey would otherwise stay frozen at whatever
  // they were on the last real mousemove — e.g. still false right after
  // pressing Ctrl, since no mousemove has happened since to update it. That
  // made the feature only reliably fire when the modifier was already held
  // *before* the cursor arrived (so a genuine mousemove captured it), not
  // when pressed while already hovering. Refreshing here and re-arming the
  // dwell timer makes both orders work the same way.
  refreshModifierState(e) {
    if (!this.lastPoint) return;
    if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    this.lastPoint = {
      ...this.lastPoint,
      ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
    };
    clearTimeout(this.dwellTimer);
    if (!this.settings.enableHoverTranslate) return;
    this.dwellTimer = setTimeout(() => this.onDwell(), this.settings.hoverTranslateDelay || 350);
  }

  pointNearRect(x, y, rect, buffer = 40) {
    return x >= rect.left - buffer && x <= rect.right + buffer && y >= rect.top - buffer && y <= rect.bottom + buffer;
  }

  modifiersMatch(p) {
    const required = this.settings.hoverTranslateModifiers || [];
    if (required.length === 0) return true;
    return required.every((m) => p[MODIFIER_EVENT_KEYS[m]]);
  }

  isGuardedTarget(target) {
    if (!target || !target.closest) return true;
    if (target.closest('#homework-ai-root')) return true;
    if (target.closest('.hw-selection-toolbar, .hw-tb-dropdown, .hw-hover-translate-tip, .hw-ht-selection-indicator')) return true;
    // Only real form controls are excluded — a contenteditable rich-text
    // region (ProseMirror/Notion/ChatGPT-style editors, AI chat replies you
    // can edit) is a legitimate place to read and hover-translate text, not
    // just plain webpage content.
    if (target.closest('input, textarea, select')) return true;
    return false;
  }

  onDwell() {
    const p = this.lastPoint;
    if (!p || !this.settings.enableHoverTranslate) return;
    if (!this.modifiersMatch(p)) return;
    if (this.isGuardedTarget(p.target)) return;
    if ((this.settings.disabledSites || []).includes(window.location.hostname)) return;

    const selection = window.getSelection();
    if (selection && selection.toString().trim()) return;

    const detection = this.detectTextAtPoint(p.x, p.y, this.settings.hoverTranslateGranularity || 'word');
    if (!detection || !detection.text || detection.text.length < 2) return;
    if (detection.text === this._lastText && this.tooltip) return;

    // Kept separate from this.lastPoint (which handleMouseMove overwrites on
    // every pixel of movement): changeGranularity() needs to re-run
    // detection at the point the user was originally hovering, not wherever
    // the cursor ended up after they moved it onto the tooltip to click a
    // granularity dot.
    this._lastPoint = { x: p.x, y: p.y };
    this.renderDetection(detection);
  }

  renderDetection(detection) {
    this._lastText = detection.text;
    // Order matters: showLoadingTooltip() clears the previous tooltip AND
    // any stale highlight boxes (via removeTooltip()) before either is
    // recreated — applying the new highlight after it, not before, so it
    // isn't immediately wiped out by that cleanup.
    this.showLoadingTooltip(detection.rect, detection.text);
    this.applyTextEffects(detection.range);
    this.runTranslate(detection.text, detection.rect);
  }

  // Wired to the granularity switcher's dots (showLoadingTooltip()). Persists
  // the choice as the new default (so Options' own dropdown stays in sync —
  // loadSettings() is already subscribed to storage.onChanged) and
  // re-detects at the same anchor point immediately, rather than waiting for
  // the next hover.
  async changeGranularity(gran) {
    if (gran === this.settings.hoverTranslateGranularity || !this._lastPoint) return;
    this.settings.hoverTranslateGranularity = gran;
    await Storage.set({ hoverTranslateGranularity: gran });

    const detection = this.detectTextAtPoint(this._lastPoint.x, this._lastPoint.y, gran);
    if (!detection || !detection.text) return;
    this.renderDetection(detection);
  }

  // Wired to the language switcher's <select> (showLoadingTooltip()). Persists
  // the choice as the shared outputLanguage (same setting the Chat panel's own
  // dropdown uses) and re-translates the text already showing, in place —
  // unlike changeGranularity() this doesn't rebuild the tooltip itself, since
  // that would tear out the very <select> the user is mid-interaction with.
  async changeOutputLanguage(lang) {
    if (lang === this.settings.outputLanguage || !this.tooltip) return;
    this.settings.outputLanguage = lang;
    await Storage.set({ outputLanguage: lang });

    const code = this.tooltip.querySelector('.hw-ht-lang-code');
    if (code) {
      const entry = SUPPORTED_LANGUAGES.find((l) => l.id === lang);
      code.textContent = !entry || entry.id === 'auto' ? '..' : entry.id.split('-')[0].toUpperCase();
    }

    const body = this.tooltip.querySelector('.hw-ht-body');
    if (body) {
      body.classList.add('hw-ht-loading');
      body.textContent = this.dict.loadingLabel || 'Translating…';
    }
    this.epoch++;
    this.runTranslate(this._spokenText, this._activeRect);
  }

  // ============================================================
  // Word/sentence/paragraph boundary detection at a screen point
  // ============================================================

  detectTextAtPoint(x, y, granularity) {
    if (!document.caretRangeFromPoint) return null;
    const range = document.caretRangeFromPoint(x, y);
    if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null;

    if (granularity === 'paragraph') {
      return this.detectParagraph(range.startContainer);
    }
    return this.detectSegment(range.startContainer, range.startOffset, granularity === 'sentence' ? 'sentence' : 'word');
  }

  // A sentence (or, more rarely, a word) frequently isn't one single DOM
  // Text node — a <strong>/<a>/<em>/<span> in the middle (bolded keyword, a
  // link) splits it into several sibling Text nodes even though it reads as
  // one unbroken sentence. Segmenting only textNode.data, as before, made
  // the segmenter see nothing but whatever fragment happened to be under the
  // cursor, so a bolded phrase or a link got detected as its own "sentence".
  // Fix: flatten the whole containing block's text into one string, segment
  // that, then map the winning segment's [start,end) back onto a Range that
  // is free to start in one Text node and end in another.
  detectSegment(textNode, offset, granularity) {
    const container = this.findBlockContainer(textNode);
    if (!container) return null;

    const { nodes, text } = this.collectTextNodes(container);
    const entry = nodes.find((n) => n.node === textNode);
    if (!entry || !text.trim()) return null;
    const globalOffset = entry.start + offset;

    let segStart = -1;
    let segEnd = -1;
    let segText = '';

    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      try {
        const segmenter = new Intl.Segmenter(undefined, { granularity });
        for (const s of segmenter.segment(text)) {
          const end = s.index + s.segment.length;
          if (globalOffset >= s.index && globalOffset < end) {
            if (granularity === 'word' && !s.isWordLike) return null; // hovering whitespace/punctuation
            segStart = s.index;
            segEnd = end;
            segText = s.segment;
            break;
          }
        }
      } catch (e) {
        // fall through to regex below
      }
    }

    if (segStart === -1) {
      const re = granularity === 'word' ? /[\p{L}\p{N}_'-]+/gu : /[^.!?…]+[.!?…]*\s*/g;
      let m;
      while ((m = re.exec(text))) {
        if (globalOffset >= m.index && globalOffset < m.index + m[0].length) {
          segStart = m.index;
          segEnd = m.index + m[0].length;
          segText = m[0];
          break;
        }
      }
    }

    if (segStart === -1 || !segText.trim()) return null;

    const start = this.offsetToBoundary(nodes, segStart);
    const end = this.offsetToBoundary(nodes, segEnd);
    if (!start || !end) return null;

    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    return { text: segText.trim(), rect, range };
  }

  // Walks up from a hovered Text node to the nearest element worth treating
  // as "one block of text" for flattening — a recognized block tag, or
  // <body> as the last resort.
  findBlockContainer(node) {
    let el = node.parentElement;
    let hops = 0;
    while (el && hops < 8) {
      if (BLOCK_TAGS.has(el.tagName) || el === document.body) return el;
      if (!el.parentElement) return el;
      el = el.parentElement;
      hops++;
    }
    return el;
  }

  // Flattens every descendant Text node of `container`, in document order,
  // into one string, recording each node's starting offset within it — the
  // mapping offsetToBoundary() uses to turn a segment's character range back
  // into real DOM boundary points.
  //
  // Also walks <br> elements (SHOW_ELEMENT, filtered to just those) purely to
  // insert a space at each one — without it, a heading like
  // `<h1>foo <br><span>bar</span></h1>` flattened to "foo" + "bar" with
  // nothing in between the two text nodes, so "foo bar" came out as
  // "foobar" (a real page hit this with a <br> splitting one visual line
  // into two: "...vai trò" / "dựng từ..." merged into "...vai tròdựng từ...").
  // Other block-level splits don't need this: findBlockContainer() already
  // stops at the nearest real block tag, so everything collectTextNodes()
  // walks is inline content where <br> is the only element that introduces
  // a line break without its own text node.
  collectTextNodes(container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return node.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let text = '';
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (text && !/\s$/.test(text)) text += ' ';
        continue;
      }
      nodes.push({ node: n, start: text.length });
      text += n.data;
    }
    return { nodes, text };
  }

  offsetToBoundary(nodes, globalOffset) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const { node, start } = nodes[i];
      if (globalOffset >= start) {
        return { node, offset: Math.min(globalOffset - start, node.data.length) };
      }
    }
    return null;
  }

  detectParagraph(textNode) {
    let el = textNode.parentElement;
    let hops = 0;
    while (el && hops < 6) {
      const text = (el.innerText || el.textContent || '').trim();
      if (text.length >= 20 || BLOCK_TAGS.has(el.tagName)) break;
      if (!el.parentElement) break;
      el = el.parentElement;
      hops++;
    }
    if (!el) return null;

    let text = (el.innerText || el.textContent || '').trim();
    if (!text) return null;
    if (text.length > 800) text = text.slice(0, 800);

    const rect = el.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    const range = document.createRange();
    range.selectNodeContents(el);

    return { text, rect, range };
  }

  // ============================================================
  // Tooltip rendering
  // ============================================================

  showLoadingTooltip(rect, sourceText = '') {
    this.epoch++;
    this._spokenText = sourceText;
    this._activeRect = rect;

    // When pinned and already on screen, reuse the exact same popup in place
    // (preserving its position and any custom resized dimensions) instead of
    // tearing it down and jumping to the new text.
    if (this.isPinned && this.tooltip) {
      const body = this.tooltip.querySelector('.hw-ht-body');
      if (body) {
        body.classList.add('hw-ht-loading');
        body.textContent = this.dict.loadingLabel || 'Translating…';
      }
      const speakBtn = this.tooltip.querySelector('.hw-ht-speak-btn');
      if (speakBtn) {
        speakBtn.style.display = (sourceText && isSpeechAvailable()) ? '' : 'none';
      }
      return;
    }

    this.removeTooltip();

    const isSilent = !!this.settings.silentMode;
    const overlayTheme = this.settings.overlayTheme || 'auto';
    const overlayIsDark = overlayTheme === 'dark'
      || (overlayTheme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);

    const htTheme = isSilent ? 'auto' : (this.settings.hoverTranslateTheme || 'glass-light');
    const resolvedHtTheme = htTheme === 'auto'
      ? (overlayIsDark ? 'glass-dark' : 'glass-light')
      : htTheme;
    const textIsDark = htTheme === 'glass-dark'
      || (htTheme !== 'glass-light' && overlayIsDark);

    const tip = document.createElement('div');
    tip.className = `hw-hover-translate-tip theme-${resolvedHtTheme}${textIsDark ? ' hw-tb-text-light' : ''}${isSilent ? ' hw-ht-silent' : ''}`;
    tip.style.setProperty('--ht-alpha', ((this.settings.hoverTranslateOpacity ?? 90) / 100).toFixed(2));
    tip.style.setProperty('--ht-blur', `${this.settings.hoverTranslateBlur ?? 6}px`);
    tip.style.setProperty('--ht-base-rgb', textIsDark ? '15, 23, 42' : '255, 255, 255');
    tip.style.setProperty('--ht-font-size', `${this.settings.hoverTranslateFontSize ?? 13}px`);
    tip.style.setProperty('--ht-max-width', `${this.settings.hoverTranslateMaxWidth ?? 300}px`);

    const currentGran = this.settings.hoverTranslateGranularity || 'sentence';
    const textLen = (sourceText || '').length;
    const userMaxWidth = this.settings.hoverTranslateMaxWidth ?? 300;
    let effectiveMaxWidth = userMaxWidth;

    // Adaptive max-width (Phương án A):
    // Words stay compact; sentences expand comfortably; paragraphs or long texts expand wide.
    if (currentGran === 'paragraph' || textLen > 120) {
      effectiveMaxWidth = Math.max(560, Math.min(680, window.innerWidth - 40));
    } else if (currentGran === 'sentence' || textLen > 40) {
      effectiveMaxWidth = Math.max(380, Math.min(500, Math.max(userMaxWidth, 380)));
    } else {
      effectiveMaxWidth = Math.min(320, userMaxWidth);
    }
    tip.style.setProperty('--ht-max-width', `${effectiveMaxWidth}px`);

    const granDotsHtml = GRANULARITY_OPTIONS
      .map(({ id, dictKey, icon }) => `
        <button class="hw-ht-gran-dot${id === currentGran ? ' active' : ''}" data-gran="${id}" title="${this.dict[dictKey] || ''}">${icon}</button>
      `)
      .join('');

    // Pronounces the hovered text, not the translation: the reader already
    // reads their own language in the tip — what they cannot do is say the
    // foreign word they just looked up. Same reasoning as the solution card's
    // Listen button (content/overlay/floating-card.js). Omitted entirely where
    // the browser has no speech engine, rather than left there doing nothing.
    const speakBtnHtml = (sourceText && isSpeechAvailable())
      ? `<button class="hw-ht-speak-btn" title="${this.dict.listenSource || ''}">${Icons.volume2(13)}</button>`
      : '';

    if (speakBtnHtml) tip.classList.add('has-speak');

    // Mirrors the speak button on the opposite corner — which language this
    // translates to was otherwise never shown anywhere on the tip itself.
    // Collapsed to the 2-letter code so that's visible without hovering;
    // hovering just widens the chip to reveal the real <select> underneath
    // (see tooltip.css) for changing it. Same setting as the Chat panel's
    // own output-language dropdown (shared/storage.js SUPPORTED_LANGUAGES),
    // not a separate one just for this feature.
    const currentLangId = this.settings.outputLanguage || 'en';
    const currentLang = TRANSLATE_LANGUAGES.find((l) => l.id === currentLangId) || TRANSLATE_LANGUAGES[0];
    const langCode = currentLang.id === 'auto' ? '..' : currentLang.id.split('-')[0].toUpperCase();
    const langOptionsHtml = TRANSLATE_LANGUAGES
      .map((l) => `<option value="${l.id}" ${l.id === currentLangId ? 'selected' : ''}>${l.native || l.name}</option>`)
      .join('');
    const langSwitchHtml = `
      <div class="hw-ht-lang-switch" title="${this.dict.outputLanguageLabel || ''}">
        <span class="hw-ht-lang-code">${langCode}</span>
        <select class="hw-ht-lang-select">${langOptionsHtml}</select>
      </div>
    `;

    const pinBtnHtml = `<button type="button" class="hw-ht-pin-btn${this.isPinned ? ' is-pinned' : ''}" title="Pin">${Icons.pin(11)}</button>`;
    const dragHandleHtml = `
      <div class="hw-ht-drag-handle" title="Move" aria-hidden="true">
        <svg viewBox="0 0 18 8" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
          <circle cx="4" cy="2.2" r="1.2"/>
          <circle cx="9" cy="2.2" r="1.2"/>
          <circle cx="14" cy="2.2" r="1.2"/>
          <circle cx="4" cy="5.8" r="1.2"/>
          <circle cx="9" cy="5.8" r="1.2"/>
          <circle cx="14" cy="5.8" r="1.2"/>
        </svg>
      </div>
    `;
    const resizerHtml = `
      <div class="hw-curved-resizer" aria-hidden="true">
        <svg viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4 15 A11 11 0 0 0 15 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </div>
    `;

    tip.innerHTML = `
      ${speakBtnHtml}
      ${pinBtnHtml}
      ${dragHandleHtml}
      ${langSwitchHtml}
      <div class="hw-ht-gran-switch">${granDotsHtml}</div>
      <div class="hw-ht-body hw-ht-loading">${this.dict.loadingLabel || 'Translating…'}</div>
      ${resizerHtml}
    `;
    tip.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      // Keep clicking buttons inside the tooltip (Pin, Speak, Granularity)
      // from collapsing the page's active text selection before `click` fires
      // (which would trigger selectionchange -> hideTooltip()).
      if (e.target.closest('button')) {
        e.preventDefault();
      }
    });
    tip.querySelectorAll('.hw-ht-gran-dot').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.changeGranularity(btn.dataset.gran);
      });
    });
    tip.querySelector('.hw-ht-speak-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 'auto' — the hovered text carries no declared language, so its script
      // picks the voice, with the page's own lang breaking the Han tie.
      speak(this._spokenText, 'auto', document.documentElement.lang || '');
    });
    tip.querySelector('.hw-ht-pin-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.togglePin();
    });
    tip.querySelector('.hw-ht-lang-select')?.addEventListener('change', (e) => {
      this.changeOutputLanguage(e.target.value);
    });
    this.wireTooltipResize(tip);
    this.wireTooltipDrag(tip);

    getSharedShadowRoot().appendChild(tip);
    this.tooltip = tip;
    if (this._isSelectionTranslation) {
      tip.querySelector('.hw-ht-gran-switch')?.style.setProperty('display', 'none');
    }
    // Fresh per hover (created and .remove()'d — see removeTooltip()) —
    // its destroy() has to run there too, or every hover-translate leaks
    // another filter/ResizeObserver.
    this.tooltipGlass = attachLiquidGlassRefraction(tip, { blur: this.settings.hoverTranslateBlur ?? 6, saturate: 1.8 });
    // .hw-ht-gran-switch grows its own glass pill on :hover (tooltip.css) —
    // same per-tip lifecycle as the tip itself, torn down alongside it below.
    const granSwitchEl = tip.querySelector('.hw-ht-gran-switch');
    if (granSwitchEl && !this._isSelectionTranslation) {
      this.granSwitchGlass = attachLiquidGlassRefraction(granSwitchEl, { blur: this.settings.hoverTranslateBlur ?? 6, saturate: 1.8 });
    }
    this._activeRect = rect;
    this.positionTooltip(tip, rect);
  }

  positionTooltip(tip, rect) {
    if (!tip || !rect) return;
    const margin = 8;
    tip.style.visibility = 'hidden';
    tip.style.display = 'block';
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;

    // Detect if .hw-selection-toolbar is active on page and avoid overlapping it
    const shadow = getSharedShadowRoot();
    const tb = shadow?.querySelector('.hw-selection-toolbar');
    let tbAbove = false;
    let tbBelow = false;
    if (tb && tb.style.visibility !== 'hidden') {
      const tbRect = tb.getBoundingClientRect();
      if (tbRect.bottom <= rect.top + 15) tbAbove = true;
      else if (tbRect.top >= rect.bottom - 15) tbBelow = true;
    }

    let top;
    if (tbAbove) {
      if (rect.bottom + th + 10 <= window.innerHeight - margin) {
        top = window.scrollY + rect.bottom + 10;
      } else {
        top = window.scrollY + rect.top - th - 10;
      }
    } else if (tbBelow) {
      if (rect.top - th - 10 >= margin) {
        top = window.scrollY + rect.top - th - 10;
      } else {
        top = window.scrollY + rect.bottom + 10;
      }
    } else {
      top = window.scrollY + rect.top - th - 10;
      if (rect.top - th - 10 < margin) {
        top = window.scrollY + rect.bottom + 10;
      }
    }

    // Prevent tooltip from overflowing the bottom of the viewport
    if (top + th > window.scrollY + window.innerHeight - margin) {
      top = Math.max(window.scrollY + margin, window.scrollY + window.innerHeight - th - margin);
    }
    if (top < window.scrollY + margin) {
      top = window.scrollY + margin;
    }

    // Centered over the hovered word/sentence/paragraph rather than
    // left-aligned to its start, then clamped back onto the viewport.
    let left = window.scrollX + rect.left + rect.width / 2 - tw / 2;
    if (left + tw > window.scrollX + window.innerWidth - margin) {
      left = window.scrollX + window.innerWidth - tw - margin;
    }
    if (left < window.scrollX + margin) left = window.scrollX + margin;

    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
    tip.style.visibility = 'visible';
    tip.classList.add('show');
  }

  togglePin() {
    if (!this.tooltip) return;
    this.isPinned = !this.isPinned;
    const pinBtn = this.tooltip.querySelector('.hw-ht-pin-btn');
    pinBtn?.classList.toggle('is-pinned', this.isPinned);
    this.tooltip.classList.toggle('is-pinned', this.isPinned);

    const rect = this.tooltip.getBoundingClientRect();
    if (this.isPinned) {
      // Lock into fixed viewport coordinates so scrolling the page keeps the
      // pinned popup right where the user placed it.
      this.tooltip.style.position = 'fixed';
      this.tooltip.style.left = `${rect.left}px`;
      this.tooltip.style.top = `${rect.top}px`;
      clearTimeout(this._selectionTipCloseTimer);
      this._selectionTipCloseTimer = null;
    } else {
      this.tooltip.style.position = 'absolute';
      this.tooltip.style.left = `${rect.left + window.scrollX}px`;
      this.tooltip.style.top = `${rect.top + window.scrollY}px`;
    }
  }

  wireTooltipResize(tip) {
    const resizer = tip.querySelector('.hw-curved-resizer');
    if (!resizer) return;

    let startX = 0;
    let startY = 0;
    let startW = 0;
    let startH = 0;

    const onMove = (e) => {
      if (!this._isResizing) return;
      if (e.buttons === 0) { onUp(); return; }
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const rect = tip.getBoundingClientRect();
      const maxW = Math.max(160, vw - rect.left - 12);
      const maxH = Math.max(44, vh - rect.top - 12);
      const nextW = Math.max(150, Math.min(maxW, startW + (e.clientX - startX)));
      const nextH = Math.max(40, Math.min(maxH, startH + (e.clientY - startY)));
      tip.style.width = `${Math.round(nextW)}px`;
      tip.style.height = `${Math.round(nextH)}px`;
      tip.style.maxWidth = 'none';
      tip.classList.add('hw-ht-resized');
      this._customSize = { width: Math.round(nextW), height: Math.round(nextH) };
      this.tooltipGlass?.refresh();
    };

    const onUp = () => {
      if (!this._isResizing) return;
      this._isResizing = false;
      tip.classList.remove('hw-is-resizing');
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      this.tooltipGlass?.refresh();
    };

    resizer.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = tip.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startW = rect.width;
      startH = rect.height;
      this._isResizing = true;
      tip.classList.add('hw-is-resizing');
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    });
  }

  wireTooltipDrag(tip) {
    let startX = 0;
    let startY = 0;
    let startL = 0;
    let startT = 0;

    const onMove = (e) => {
      if (!this._isDraggingTip) return;
      if (e.buttons === 0) { onUp(); return; }
      const rect = tip.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const left = Math.max(8, Math.min(vw - rect.width - 8, startL + (e.clientX - startX)));
      const top = Math.max(8, Math.min(vh - rect.height - 8, startT + (e.clientY - startY)));
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };

    const onUp = () => {
      if (!this._isDraggingTip) return;
      this._isDraggingTip = false;
      tip.classList.remove('hw-is-dragging');
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
    };

    const startDrag = (e) => {
      if (!this.isPinned || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = tip.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startL = rect.left;
      startT = rect.top;
      this._isDraggingTip = true;
      tip.classList.add('hw-is-dragging');
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    };

    const dragHandle = tip.querySelector('.hw-ht-drag-handle');
    dragHandle?.addEventListener('mousedown', startDrag);

    tip.addEventListener('mousedown', (e) => {
      if (!this.isPinned || e.button !== 0) return;
      if (e.target.closest('button, select, .hw-curved-resizer, .hw-ht-body, .hw-ht-drag-handle')) return;
      startDrag(e);
    });
  }

  renderResult(translation) {
    if (!this.tooltip) return;
    const body = this.tooltip.querySelector('.hw-ht-body');
    if (!body) return;
    body.classList.remove('hw-ht-loading');
    const text = (translation || '').trim();
    body.textContent = text || (this.dict.errorLabel || 'Could not translate');
    if (!this.isPinned && !this._customSize) {
      this.positionTooltip(this.tooltip, this._activeRect);
    } else {
      this.tooltipGlass?.refresh();
    }
  }

  showError() {
    if (!this.tooltip) return;
    const body = this.tooltip.querySelector('.hw-ht-body');
    if (body) {
      body.classList.remove('hw-ht-loading');
      body.textContent = this.dict.errorLabel || 'Could not translate';
    }
  }

  hideTooltip(force = false) {
    if (this.isPinned && !force) return;
    this.isPinned = false;
    this._customSize = null;
    this.epoch++;
    this._lastText = null;
    this._isSelectionTranslation = false;
    clearTimeout(this._selectionTipCloseTimer);
    this._selectionTipCloseTimer = null;
    clearTimeout(this._indicatorHoverTimer);
    this._indicatorHoverTimer = null;
    this.removeTooltip();
  }

  handleMouseUp(e) {
    if (this.tooltip && e.composedPath && e.composedPath().includes(this.tooltip)) return;
    if (this.selectionIndicator && e.composedPath && e.composedPath().includes(this.selectionIndicator)) return;
    setTimeout(() => this.checkSelectionIndicator(), 20);
  }

  handleSelectionChange() {
    const sel = window.getSelection();
    if (!sel || !sel.toString().trim()) {
      this.removeSelectionIndicator();
      if (this._isSelectionTranslation && !this.isPinned) {
        this.hideTooltip();
      }
    }
  }

  handleResize() {
    this.updateSelectionIndicatorPosition();
    if (this.tooltip && !this.isPinned) this.hideTooltip();
  }

  checkSelectionIndicator() {
    if (!this.settings.enableHoverTranslate) {
      this.removeSelectionIndicator();
      return;
    }
    if ((this.settings.disabledSites || []).includes(window.location.hostname)) {
      this.removeSelectionIndicator();
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      this.removeSelectionIndicator();
      return;
    }

    const text = sel.toString().trim();
    if (!text || text.length < 2) {
      this.removeSelectionIndicator();
      return;
    }

    const range = sel.getRangeAt(0);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const anchorRect = rects[rects.length - 1] || range.getBoundingClientRect();
    if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) {
      this.removeSelectionIndicator();
      return;
    }

    this._selectedText = text;
    this._selectionRange = range.cloneRange();
    this._selectionRect = range.getBoundingClientRect();

    this.renderSelectionIndicator(anchorRect);
  }

  applySelectionIndicatorTheme(indicator) {
    if (!indicator) return;

    const isSilent = !!this.settings.silentMode;
    const overlayTheme = this.settings.overlayTheme || 'auto';
    const overlayIsDark = overlayTheme === 'dark'
      || (overlayTheme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);

    // Uses "Chủ đề màu Tooltip" (hoverTranslateTheme), respecting overlayTheme
    // when set to 'auto' (and stripping accent colors in Silent Mode).
    const htTheme = isSilent ? 'auto' : (this.settings.hoverTranslateTheme || 'glass-light');
    const resolvedHtTheme = htTheme === 'auto'
      ? (overlayIsDark ? 'glass-dark' : 'glass-light')
      : htTheme;
    const textIsDark = htTheme === 'glass-dark'
      || (htTheme !== 'glass-light' && overlayIsDark);
    const htAlpha = ((this.settings.hoverTranslateOpacity ?? 90) / 100).toFixed(2);
    const htBlur = `${this.settings.hoverTranslateBlur ?? 6}px`;
    const htBaseRgb = textIsDark ? '15, 23, 42' : '255, 255, 255';

    const isShowing = indicator.classList.contains('show');
    indicator.className = `hw-ht-selection-indicator theme-${resolvedHtTheme}${textIsDark ? ' hw-tb-text-light' : ''}${isSilent ? ' hw-ht-silent' : ''}${isShowing ? ' show' : ''}`;
    indicator.style.setProperty('--ht-alpha', htAlpha);
    indicator.style.setProperty('--ht-blur', htBlur);
    indicator.style.setProperty('--ht-base-rgb', htBaseRgb);
    indicator.style.setProperty('--tb-alpha', htAlpha);
    indicator.style.setProperty('--tb-blur', htBlur);
    indicator.style.setProperty('--tb-base-rgb', htBaseRgb);
  }

  renderSelectionIndicator(anchorRect) {
    this.removeSelectionIndicator();

    const indicator = document.createElement('div');
    this.applySelectionIndicatorTheme(indicator);

    // Position at bottom-right corner of the selection, spaced out slightly
    const top = window.scrollY + anchorRect.bottom + 3;
    const left = window.scrollX + anchorRect.right + 7;

    indicator.style.top = `${Math.max(window.scrollY + 4, top)}px`;
    indicator.style.left = `${Math.min(window.scrollX + window.innerWidth - 16, left)}px`;

    indicator.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    indicator.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(this._indicatorHoverTimer);
      this._indicatorHoverTimer = null;
      this.triggerSelectionTranslate(anchorRect);
    });

    indicator.addEventListener('mouseenter', () => {
      clearTimeout(this._indicatorHoverTimer);
      const delay = this.settings.hoverTranslateDelay || 300;
      this._indicatorHoverTimer = setTimeout(() => {
        this._indicatorHoverTimer = null;
        this.triggerSelectionTranslate(anchorRect);
      }, delay);
    });

    indicator.addEventListener('mouseleave', () => {
      clearTimeout(this._indicatorHoverTimer);
      this._indicatorHoverTimer = null;
    });

    getSharedShadowRoot().appendChild(indicator);
    this.selectionIndicator = indicator;

    requestAnimationFrame(() => {
      if (this.selectionIndicator === indicator) {
        indicator.classList.add('show');
      }
    });
  }

  updateSelectionIndicatorPosition() {
    if (!this.selectionIndicator || !this._selectionRange) return;
    const rects = Array.from(this._selectionRange.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const anchorRect = rects[rects.length - 1] || this._selectionRange.getBoundingClientRect();
    if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) {
      this.removeSelectionIndicator();
      return;
    }
    const top = window.scrollY + anchorRect.bottom + 3;
    const left = window.scrollX + anchorRect.right + 7;
    this.selectionIndicator.style.top = `${Math.max(window.scrollY + 4, top)}px`;
    this.selectionIndicator.style.left = `${Math.min(window.scrollX + window.innerWidth - 16, left)}px`;
  }

  removeSelectionIndicator() {
    clearTimeout(this._indicatorHoverTimer);
    clearTimeout(this._selectionTipCloseTimer);
    this._selectionTipCloseTimer = null;
    if (this.selectionIndicator) {
      this.selectionIndicator.remove();
      this.selectionIndicator = null;
    }
    this._selectedText = '';
    this._selectionRange = null;
    this._selectionRect = null;
  }

  triggerSelectionTranslate(anchorRect) {
    if (!this.settings.enableHoverTranslate) return;
    const sel = window.getSelection();
    const selText = sel ? sel.toString().trim() : '';
    const text = selText || this._selectedText;
    if (!text) return;

    this._isSelectionTranslation = true;
    this._lastText = text;

    const range = (sel && sel.rangeCount > 0) ? sel.getRangeAt(0) : this._selectionRange;
    const rect = range ? range.getBoundingClientRect() : (this._selectionRect || anchorRect);

    this.clearTextEffects();
    this.showLoadingTooltip(rect, text);
    this.runTranslate(text, rect);
  }

  removeTooltip() {
    if (this.tooltip) {
      this.tooltipGlass?.destroy();
      this.tooltipGlass = null;
      this.granSwitchGlass?.destroy();
      this.granSwitchGlass = null;
      this.tooltip.remove();
      this.tooltip = null;
    }
    this._activeRect = null;
    this._spokenText = '';
    this.clearTextEffects();
  }

  // ============================================================
  // Highlight / animation overlay on the source text itself
  //
  // Deliberately never mutates the page's own DOM (no wrapping the text in
  // a <mark>/<span>) — arbitrary third-party pages may run React/Vue/etc.
  // that would immediately revert or error on an unexpected child, and
  // Range.surroundContents() itself throws on a range that only partially
  // selects a node. Instead this overlays plain, pointer-events:none boxes
  // positioned from Range.getClientRects() — one rect per visual line the
  // range spans, so a wrapped sentence/paragraph highlights correctly
  // across line breaks instead of one big rectangle with dead space.
  // ============================================================

  applyTextEffects(range) {
    this.clearTextEffects();
    if (!range) return;

    const highlightOn = !!this.settings.hoverTranslateHighlight;
    const anim = this.settings.hoverTranslateAnimation || 'none';
    if (!highlightOn && anim === 'none') return;

    const style = isValidHighlightStyle(this.settings.hoverTranslateHighlightStyle)
      ? this.settings.hoverTranslateHighlightStyle
      : DEFAULT_HIGHLIGHT_STYLE;
    const hlRgb = hexToRgbString(this.settings.hoverTranslateHighlightColor) || '254, 240, 138';
    const hlAlpha = ((this.settings.hoverTranslateHighlightOpacity ?? 40) / 100).toFixed(2);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);

    this._highlightBoxes = this.mergeRectsByLine(rects)
      .map((r, i) => {
        const box = document.createElement('div');
        box.style.setProperty('--hl-rgb', hlRgb);
        box.style.setProperty('--hl-alpha', hlAlpha);

        // The chosen style (fill/underline/marker/pencil/...) only actually
        // draws when the highlight toggle is on — "glow"/"sweep" below stay
        // available as a lighter decoration even with it off, same as
        // before. A fresh seed per box+render keeps the hand-drawn styles
        // looking freshly stroked every time text is hovered again, instead
        // of the exact same wobble reappearing.
        let pad = { left: 0, right: 0, top: 0, bottom: 0 };
        if (highlightOn) {
          const built = buildHighlight(style, r.width, r.height, (Date.now() ^ (i * 2654435761)) >>> 0);
          box.className = `hw-hlbox ${built.wrapperClass} hw-hl-on`;
          box.innerHTML = built.innerHTML;
          pad = built.pad;
        } else {
          box.className = 'hw-hlbox';
        }
        if (anim !== 'none') box.classList.add(`hw-anim-${anim}`);
        // "draw" mimics a highlighter pen moving across the text: each line
        // rect starts its reveal a little after the previous one instead of
        // all lines filling in at once.
        if (anim === 'draw') box.style.animationDelay = `${i * 120}ms`;
        box.style.top = `${window.scrollY + r.top - pad.top}px`;
        box.style.left = `${window.scrollX + r.left - pad.left}px`;
        box.style.width = `${r.width + pad.left + pad.right}px`;
        box.style.height = `${r.height + pad.top + pad.bottom}px`;
        getSharedShadowRoot().appendChild(box);
        return box;
      });
  }

  // Range.getClientRects() returns one fragment per inline "run" it crosses,
  // not one per visual line — a sentence broken up by a few <b> tags reports
  // a separate rect for every plain/bold run even where two runs sit on the
  // very same line. Bold text's slightly different font metrics then give
  // that run's rect a marginally different top/height than the plain-text
  // run right next to it on the same line, so drawing one highlight box per
  // fragment produced visibly overlapping, unevenly-shaded bands instead of
  // one clean strip per line (see the bug report's screenshot). Fix: merge
  // every fragment whose vertical span overlaps another's into a single
  // line-level box spanning their combined width — same idea PDF.js and
  // other text-highlighting implementations use for this exact quirk.
  mergeRectsByLine(rects) {
    const lines = [];
    for (const r of [...rects].sort((a, b) => a.top - b.top)) {
      const line = lines.find((l) => r.top < l.bottom && r.bottom > l.top);
      if (line) {
        line.left = Math.min(line.left, r.left);
        line.right = Math.max(line.right, r.right);
        line.top = Math.min(line.top, r.top);
        line.bottom = Math.max(line.bottom, r.bottom);
      } else {
        lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      }
    }
    return lines.map((l) => ({ left: l.left, top: l.top, width: l.right - l.left, height: l.bottom - l.top }));
  }

  clearTextEffects() {
    (this._highlightBoxes || []).forEach((box) => box.remove());
    this._highlightBoxes = [];
  }

  // ============================================================
  // Translation — routed through the background service worker's
  // QUICK_TRANSLATE handler (free Google Translate endpoint), never
  // through the AI Key Pool / Gemini Nano.
  // ============================================================

  runTranslate(text, rect) {
    const epoch = this.epoch;
    const targetLang = this.settings.outputLanguage || 'en';

    chrome.runtime.sendMessage(
      { action: 'QUICK_TRANSLATE', payload: { text, targetLang } },
      (res) => {
        if (epoch !== this.epoch) return; // hidden/moved on while the request was in flight
        if (chrome.runtime.lastError || !res?.success) {
          this.showError();
          return;
        }
        this.renderResult(res.translation);
      }
    );
  }
}

export const hoverTranslate = new HoverTranslate();
