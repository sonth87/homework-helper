import { Icons } from '../../shared/icons.js';
import { Storage, DEFAULT_SETTINGS } from '../../shared/storage.js';
import { getSelectionTooltipI18n, getOptionsI18n } from '../../shared/i18n.js';
import { TOOLBAR_ITEM_ICONS, DEFAULT_TOOLBAR_LAYOUT, normalizeToolbarLayout } from '../../shared/toolbar-items.js';
import { HOVER_HIGHLIGHT_COLORS } from '../../shared/hover-highlight-colors.js';
import { HIGHLIGHT_STYLES, DEFAULT_HIGHLIGHT_STYLE, buildHighlight } from '../../shared/highlight-styles.js';
import { TOOLBAR_THEME_COLORS, DARK_THEME_TEXT_COLORS } from '../../shared/toolbar-theme-colors.js';
import { attachLiquidGlassRefraction, setGlobalGlassParams } from '../../shared/liquid-glass-refraction.js';

// shared/highlight-styles.js only knows style ids — the display name/desc for
// each lives in i18n (options block) like every other user-facing string.
const STYLE_I18N_KEYS = {
  fill: ['hlStyleFill', 'hlStyleFillDesc'],
  underline: ['hlStyleUnderline', 'hlStyleUnderlineDesc'],
  'wavy-underline': ['hlStyleWavyUnderline', 'hlStyleWavyUnderlineDesc'],
  'double-underline': ['hlStyleDoubleUnderline', 'hlStyleDoubleUnderlineDesc'],
  marker: ['hlStyleMarker', 'hlStyleMarkerDesc'],
  circle: ['hlStyleCircle', 'hlStyleCircleDesc'],
  rectangle: ['hlStyleRectangle', 'hlStyleRectangleDesc'],
  'natural-underline': ['hlStyleNaturalUnderline', 'hlStyleNaturalUnderlineDesc'],
  pencil: ['hlStylePencil', 'hlStylePencilDesc'],
  scribble: ['hlStyleScribble', 'hlStyleScribbleDesc'],
};

// '#rrggbb' -> 'R, G, B', matching content/hover-translate.js's own
// hexToRgbString() — the preview here and the real highlight boxes both
// need bare components to compose rgba(var(--hl-rgb), alpha).
function hexToRgbString(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export class AppearanceTab {
  constructor(optionsController) {
    this.controller = optionsController;
  }

  async init() {
    await this.loadAppearanceSettings();
  }

  async loadAppearanceSettings() {
    const {
      overlayTheme = 'auto',
      liquidGlassScale = DEFAULT_SETTINGS.liquidGlassScale,
      liquidGlassChroma = DEFAULT_SETTINGS.liquidGlassChroma,
      enableFloatingButton = true,
      fabSize = 'normal',
      fabOpacity = 90,
      fabBlur = 8,
      fabAutoHide = true,
      popupOpacity = 60,
      popupBlur = 6,
      popupCardSize = 'normal',
      popupCardTheme = 'auto',
      enableTextTooltip = true,
      toolbarShowText = true,
      toolbarSize = 'normal',
      toolbarTheme = 'auto',
      toolbarPosition = 'above',
      toolbarOpacity = 25,
      toolbarBlur = 6,
      toolbarLayout,
      enableHoverTranslate = true,
      hoverTranslateModifiers = ['ctrl'],
      hoverTranslateGranularity = 'sentence',
      hoverTranslateDelay = 350,
      hoverTranslateTheme = 'auto',
      hoverTranslateHighlight = true,
      hoverTranslateHighlightColor = '#fef08a',
      hoverTranslateHighlightOpacity = 30,
      hoverTranslateHighlightStyle = 'marker',
      hoverTranslateAnimation = 'draw',
      hoverTranslateOpacity = 60,
      hoverTranslateBlur = 6,
      hoverTranslateFontSize = 13,
      hoverTranslateMaxWidth = 300,
      uiLanguage = 'vi',
    } = await Storage.get();

    const dict = getOptionsI18n(uiLanguage);

    // DOM Controls
    const overlayThemeSelect = document.getElementById('optOverlayThemeSelect');
    const rangeLiquidGlassScale = document.getElementById('optRangeLiquidGlassScale');
    const valLiquidGlassScale = document.getElementById('valLiquidGlassScale');
    const rangeLiquidGlassChroma = document.getElementById('optRangeLiquidGlassChroma');
    const valLiquidGlassChroma = document.getElementById('valLiquidGlassChroma');
    const btnResetLiquidGlass = document.getElementById('optBtnResetLiquidGlass');
    const checkFab = document.getElementById('optCheckFab');
    const fabSizeSelect = document.getElementById('optFabSizeSelect');
    const rangeFabOpacity = document.getElementById('optRangeFabOpacity');
    const valFabOpacity = document.getElementById('valFabOpacity');
    const rangeFabBlur = document.getElementById('optRangeFabBlur');
    const valFabBlur = document.getElementById('valFabBlur');
    const checkFabAutoHide = document.getElementById('optCheckFabAutoHide');
    const btnResetFab = document.getElementById('optBtnResetFab');
    const fabSettingsSub = document.getElementById('optFabSettingsSub');
    const checkToolbarEnableInline = document.getElementById('optCheckToolbarEnableInline');
    const toolbarSettingsSub = document.getElementById('optToolbarSettingsSub');
    const checkToolbarText = document.getElementById('optCheckToolbarText');
    const toolbarSizeSelect = document.getElementById('optToolbarSizeSelect');
    const toolbarThemeSelect = document.getElementById('optToolbarThemeSelect');
    const toolbarPositionSelect = document.getElementById('optToolbarPositionSelect');

    const rangeToolbarOpacity = document.getElementById('optRangeToolbarOpacity');
    const valToolbarOpacity = document.getElementById('valToolbarOpacity');
    const rangeToolbarBlur = document.getElementById('optRangeToolbarBlur');
    const valToolbarBlur = document.getElementById('valToolbarBlur');

    const checkHoverTranslateInline = document.getElementById('optCheckHoverTranslateInline');
    const checkHoverMods = {
      ctrl: document.getElementById('optHoverModCtrl'),
      shift: document.getElementById('optHoverModShift'),
      alt: document.getElementById('optHoverModAlt'),
      meta: document.getElementById('optHoverModMeta'),
    };
    const hoverGranularitySelect = document.getElementById('optHoverGranularitySelect');
    const rangeHoverDelay = document.getElementById('optRangeHoverDelay');
    const valHoverDelay = document.getElementById('valHoverDelay');
    const checkHoverHighlight = document.getElementById('optCheckHoverHighlight');
    const swatchGroupHoverHighlight = document.getElementById('optHoverHighlightSwatches');
    const rangeHoverHighlightOpacity = document.getElementById('optRangeHoverHighlightOpacity');
    const valHoverHighlightOpacity = document.getElementById('valHoverHighlightOpacity');
    const styleSwatchGroup = document.getElementById('optHoverHighlightStyles');
    const hoverAnimationSelect = document.getElementById('optHoverAnimationSelect');
    const hoverThemeSelect = document.getElementById('optHoverThemeSelect');
    const rangeHoverOpacity = document.getElementById('optRangeHoverOpacity');
    const valHoverOpacity = document.getElementById('valHoverOpacity');
    const rangeHoverBlur = document.getElementById('optRangeHoverBlur');
    const valHoverBlur = document.getElementById('valHoverBlur');
    const rangeHoverFontSize = document.getElementById('optRangeHoverFontSize');
    const valHoverFontSize = document.getElementById('valHoverFontSize');
    const rangeHoverMaxWidth = document.getElementById('optRangeHoverMaxWidth');
    const valHoverMaxWidth = document.getElementById('valHoverMaxWidth');
    const btnResetHover = document.getElementById('optBtnResetHover');
    const hoverSettingsSub = document.getElementById('optHoverSettingsSub');
    const prevHoverTip = document.getElementById('prevHoverTip');

    const popupCardSizeSelect = document.getElementById('optPopupCardSizeSelect');
    const popupThemeSelect = document.getElementById('optPopupThemeSelect');
    const rangePopupOpacity = document.getElementById('optRangePopupOpacity');
    const valPopupOpacity = document.getElementById('valPopupOpacity');
    const rangePopupBlur = document.getElementById('optRangePopupBlur');
    const valPopupBlur = document.getElementById('valPopupBlur');
    const btnResetPopup = document.getElementById('optBtnResetPopup');

    // Live Preview Elements
    const optMockPage = document.getElementById('optMockPage');
    const prevToolbar = document.getElementById('prevToolbar');
    const prevPopup = document.getElementById('prevPopup');
    const prevFab = document.getElementById('prevFab');
    // Minimize mode has no card mockup of its own in the markup — it swaps
    // prevPopup out for this circle+popup pair (see the 'isMinimize' branch
    // in updatePreview() below).
    const prevMiniWrap = document.getElementById('prevMiniWrap');
    const prevMiniPopup = document.getElementById('prevMiniPopup');
    const prevMiniAnswerHeading = document.getElementById('prevMiniAnswerHeading');
    const prevMiniCircle = document.getElementById('prevMiniCircle');

    // Same real per-instance refraction as the actual in-page popup card
    // (content/overlay.js), mini-popup (minimized-card.js), toolbar
    // (selection-tooltip.js) and hover-translate tooltip (hover-translate.js),
    // applied here too so every effect is visible without leaving this page.
    // Attached once (loadAppearanceSettings() only ever runs once per page
    // load, unlike updatePreview() below it) — the Liquid Glass card's Scale/
    // Chroma sliders below DO affect all four (setGlobalGlassParams() reaches
    // every attached surface in this document at once, this page included);
    // Popup Opacity/Blur and the Toolbar/Hover-Translate Blur sliders instead
    // only ever affect their own element, via each one's own filterId lookup
    // in updatePreview() below.
    const prevPopupGlass = prevPopup ? attachLiquidGlassRefraction(prevPopup, { blur: 16, saturate: 1.8 }) : null;
    const prevMiniPopupGlass = prevMiniPopup ? attachLiquidGlassRefraction(prevMiniPopup, { blur: 6, saturate: 1.8 }) : null;
    const prevToolbarGlass = prevToolbar ? attachLiquidGlassRefraction(prevToolbar, { blur: 16, saturate: 1.8 }) : null;
    const prevHoverTipGlass = prevHoverTip ? attachLiquidGlassRefraction(prevHoverTip, { blur: 16, saturate: 1.8 }) : null;
    const prevFabCrop = document.getElementById('prevFabCrop');
    const prevFabToggle = document.getElementById('prevFabToggle');
    const prevFabCropGlass = prevFabCrop ? attachLiquidGlassRefraction(prevFabCrop, { blur: 8, saturate: 1.8, border: 0.15 }) : null;
    const prevFabToggleGlass = prevFabToggle ? attachLiquidGlassRefraction(prevFabToggle, { blur: 8, saturate: 1.8, border: 0.15 }) : null;

    if (!checkFab) return;

    // Dims (and truly disables, not just visually) a card's own sub-settings
    // while its "enable this whole feature" checkbox above it is off — those
    // controls have nothing to act on until the feature is back on.
    const setSubDimmed = (subEl, dimmed) => {
      if (!subEl) return;
      subEl.classList.toggle('is-dimmed', dimmed);
      subEl.querySelectorAll('input, select, button, textarea').forEach((el) => {
        el.disabled = dimmed;
      });
    };

    // Curated pastel swatches for hoverTranslateHighlightColor (see
    // shared/hover-highlight-colors.js) — rebuilt (not just re-marked) each
    // call since it's also how loadAppearanceSettings()'s one-time initial
    // render and btnResetHover's reset both populate it.
    function renderHoverHighlightSwatches(selected) {
      if (!swatchGroupHoverHighlight) return;
      swatchGroupHoverHighlight.innerHTML = HOVER_HIGHLIGHT_COLORS.map((hex) => `
        <button type="button" class="opt-color-swatch${hex === selected ? ' active' : ''}" data-color="${hex}" style="background:${hex};" aria-label="${hex}"></button>
      `).join('');
      swatchGroupHoverHighlight.querySelectorAll('.opt-color-swatch').forEach((btn) => {
        btn.addEventListener('click', () => {
          Storage.set({ hoverTranslateHighlightColor: btn.dataset.color });
          swatchGroupHoverHighlight.querySelectorAll('.opt-color-swatch').forEach((b) => b.classList.toggle('active', b === btn));
          updatePreview();
        });
      });
    }

    function currentHlRgb() {
      const hex = swatchGroupHoverHighlight?.querySelector('.opt-color-swatch.active')?.dataset.color;
      return hexToRgbString(hex) || '254, 240, 138';
    }

    function currentHlAlpha() {
      return ((parseInt(rangeHoverHighlightOpacity?.value, 10) || 40) / 100).toFixed(2);
    }

    // Paints one swatch button with a real, tiny rendering of its style (via
    // shared/highlight-styles.js) over a plain "Aa" sample — the same
    // generator the real page overlay uses, so the swatch is never just an
    // icon standing in for the look.
    // Fixed sample geometry (not the "Aa" span's real offsetWidth/Height):
    // this swatch grid is built during loadAppearanceSettings(), which runs
    // on every page load regardless of which tab is actually visible —
    // usually not this one, since it's not the default. A hidden
    // `.opt-section` is `display:none`, so any live measurement here would
    // read 0x0 and silently paint nothing. A fixed box sidesteps that
    // entirely (the tiny preview doesn't need to hug the real glyph size).
    const SWATCH_SAMPLE = { w: 24, h: 16, left: 26, top: 13 };

    function paintStyleSwatch(btn) {
      btn.querySelectorAll('.hw-hlbox').forEach((b) => b.remove());
      const { w, h, left, top } = SWATCH_SAMPLE;
      const built = buildHighlight(btn.dataset.style, w, h, 777);
      const box = document.createElement('div');
      box.className = `hw-hlbox ${built.wrapperClass} hw-hl-on`;
      box.innerHTML = built.innerHTML;
      box.style.setProperty('--hl-rgb', currentHlRgb());
      box.style.setProperty('--hl-alpha', currentHlAlpha());
      box.style.top = `${top - built.pad.top}px`;
      box.style.left = `${left - built.pad.left}px`;
      box.style.width = `${w + built.pad.left + built.pad.right}px`;
      box.style.height = `${h + built.pad.top + built.pad.bottom}px`;
      btn.appendChild(box);
    }

    // Rebuilt (not just re-marked) each call, same reasoning as
    // renderHoverHighlightSwatches() above — it's also how the initial
    // render and btnResetHover's reset both populate it.
    function renderHighlightStyleSwatches(selected) {
      if (!styleSwatchGroup) return;
      styleSwatchGroup.innerHTML = HIGHLIGHT_STYLES.map(({ id }) => {
        const [titleKey, descKey] = STYLE_I18N_KEYS[id];
        return `
          <button type="button" class="opt-style-swatch${id === selected ? ' active' : ''}" data-style="${id}" data-tooltip-title="${dict[titleKey] || id}" data-tooltip-desc="${dict[descKey] || ''}">
            <span class="opt-style-swatch-sample">Aa</span>
          </button>
        `;
      }).join('');
      styleSwatchGroup.querySelectorAll('.opt-style-swatch').forEach((btn) => {
        paintStyleSwatch(btn);
        btn.addEventListener('click', () => {
          Storage.set({ hoverTranslateHighlightStyle: btn.dataset.style });
          styleSwatchGroup.querySelectorAll('.opt-style-swatch').forEach((b) => b.classList.toggle('active', b === btn));
          updatePreview();
        });
      });
    }

    // Populate initial values
    if (overlayThemeSelect) overlayThemeSelect.value = overlayTheme;
    if (rangeLiquidGlassScale) {
      rangeLiquidGlassScale.value = liquidGlassScale;
      if (valLiquidGlassScale) valLiquidGlassScale.textContent = `${liquidGlassScale}`;
    }
    if (rangeLiquidGlassChroma) {
      rangeLiquidGlassChroma.value = liquidGlassChroma;
      if (valLiquidGlassChroma) valLiquidGlassChroma.textContent = `${liquidGlassChroma}`;
    }
    checkFab.checked = enableFloatingButton;
    setSubDimmed(fabSettingsSub, !enableFloatingButton);
    if (fabSizeSelect) fabSizeSelect.value = fabSize;
    if (rangeFabOpacity) {
      rangeFabOpacity.value = fabOpacity;
      if (valFabOpacity) valFabOpacity.textContent = `${fabOpacity}%`;
    }
    if (rangeFabBlur) {
      rangeFabBlur.value = fabBlur;
      if (valFabBlur) valFabBlur.textContent = `${fabBlur}px`;
    }
    if (checkFabAutoHide) checkFabAutoHide.checked = fabAutoHide;
    if (checkToolbarEnableInline) checkToolbarEnableInline.checked = enableTextTooltip;
    setSubDimmed(toolbarSettingsSub, !enableTextTooltip);
    if (checkToolbarText) checkToolbarText.checked = toolbarShowText;
    if (toolbarSizeSelect) toolbarSizeSelect.value = toolbarSize;
    if (toolbarThemeSelect) toolbarThemeSelect.value = toolbarTheme;
    if (toolbarPositionSelect) toolbarPositionSelect.value = toolbarPosition;

    if (rangeToolbarOpacity) {
      rangeToolbarOpacity.value = toolbarOpacity;
      if (valToolbarOpacity) valToolbarOpacity.textContent = `${toolbarOpacity}%`;
    }
    if (rangeToolbarBlur) {
      rangeToolbarBlur.value = toolbarBlur;
      if (valToolbarBlur) valToolbarBlur.textContent = `${toolbarBlur}px`;
    }

    if (checkHoverTranslateInline) checkHoverTranslateInline.checked = enableHoverTranslate;
    setSubDimmed(hoverSettingsSub, !enableHoverTranslate);
    Object.entries(checkHoverMods).forEach(([mod, el]) => {
      if (el) el.checked = hoverTranslateModifiers.includes(mod);
    });
    if (hoverGranularitySelect) hoverGranularitySelect.value = hoverTranslateGranularity;
    if (rangeHoverDelay) {
      rangeHoverDelay.value = hoverTranslateDelay;
      if (valHoverDelay) valHoverDelay.textContent = `${hoverTranslateDelay}ms`;
    }
    if (checkHoverHighlight) checkHoverHighlight.checked = hoverTranslateHighlight;
    renderHoverHighlightSwatches(hoverTranslateHighlightColor);
    if (rangeHoverHighlightOpacity) {
      rangeHoverHighlightOpacity.value = hoverTranslateHighlightOpacity;
      if (valHoverHighlightOpacity) valHoverHighlightOpacity.textContent = `${hoverTranslateHighlightOpacity}%`;
    }
    renderHighlightStyleSwatches(hoverTranslateHighlightStyle);
    if (hoverAnimationSelect) hoverAnimationSelect.value = hoverTranslateAnimation;
    if (hoverThemeSelect) hoverThemeSelect.value = hoverTranslateTheme;
    if (rangeHoverOpacity) {
      rangeHoverOpacity.value = hoverTranslateOpacity;
      if (valHoverOpacity) valHoverOpacity.textContent = `${hoverTranslateOpacity}%`;
    }
    if (rangeHoverBlur) {
      rangeHoverBlur.value = hoverTranslateBlur;
      if (valHoverBlur) valHoverBlur.textContent = `${hoverTranslateBlur}px`;
    }
    if (rangeHoverFontSize) {
      rangeHoverFontSize.value = hoverTranslateFontSize;
      if (valHoverFontSize) valHoverFontSize.textContent = `${hoverTranslateFontSize}px`;
    }
    if (rangeHoverMaxWidth) {
      rangeHoverMaxWidth.value = hoverTranslateMaxWidth;
      if (valHoverMaxWidth) valHoverMaxWidth.textContent = `${hoverTranslateMaxWidth}px`;
    }

    if (popupCardSizeSelect) popupCardSizeSelect.value = popupCardSize;
    if (popupThemeSelect) popupThemeSelect.value = popupCardTheme;
    if (rangePopupOpacity) {
      rangePopupOpacity.value = popupOpacity;
      if (valPopupOpacity) valPopupOpacity.textContent = `${popupOpacity}%`;
    }
    if (rangePopupBlur) {
      rangePopupBlur.value = popupBlur;
      if (valPopupBlur) valPopupBlur.textContent = `${popupBlur}px`;
    }

    this.initToolbarLayoutEditor(normalizeToolbarLayout(toolbarLayout), getSelectionTooltipI18n(uiLanguage));

    // Live update function
    const updatePreview = () => {
      // Mirrors getOverlayThemeAttr()'s real resolution (shared/theme.js): an
      // explicit 'light'/'dark' wins outright, 'auto' falls through to the OS
      // preference — same as :host([data-theme="dark"]) vs the plain
      // @media (prefers-color-scheme: dark) block in overlay.css. Every mock
      // below that doesn't have its own explicit light/dark override (glass-
      // light/glass-dark selections, which force it regardless — same as the
      // real .hw-solution-card.theme-glass-light/dark classes) should read
      // this instead of assuming light, since that's what the corresponding
      // real element actually inherits from :host in that case.
      const ovTheme = overlayThemeSelect?.value || 'auto';
      const effectiveOverlayDark = ovTheme === 'dark'
        || (ovTheme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      optMockPage?.classList.toggle('theme-dark', effectiveOverlayDark);

      // 1. FAB
      if (prevFab) {
        const isFabVisible = checkFab.checked;
        const fSize = fabSizeSelect?.value || 'normal';
        const fabAlpha = rangeFabOpacity ? (parseInt(rangeFabOpacity.value, 10) / 100).toFixed(2) : '0.9';
        const fabBlurVal = rangeFabBlur ? parseInt(rangeFabBlur.value, 10) : 8;
        prevFab.style.display = isFabVisible ? 'flex' : 'none';
        prevFab.classList.toggle('prev-fab-static', checkFabAutoHide ? !checkFabAutoHide.checked : false);

        const cropGlassId = prevFabCropGlass?.filterId;
        const toggleGlassId = prevFabToggleGlass?.filterId;
        const cropBackdrop = cropGlassId
          ? `url(#${cropGlassId}) blur(${fabBlurVal}px) saturate(180%)`
          : `blur(${fabBlurVal}px) saturate(180%)`;
        const toggleBackdrop = toggleGlassId
          ? `url(#${toggleGlassId}) blur(${fabBlurVal}px) saturate(180%)`
          : `blur(${fabBlurVal}px) saturate(180%)`;

        if (prevFabCrop) {
          prevFabCrop.style.backdropFilter = cropBackdrop;
          prevFabCrop.style.webkitBackdropFilter = cropBackdrop;
        }
        if (prevFabToggle) {
          prevFabToggle.style.backdropFilter = toggleBackdrop;
          prevFabToggle.style.webkitBackdropFilter = toggleBackdrop;
        }

        prevFab.querySelectorAll('.prev-fab-btn').forEach((btn) => {
          if (fSize === 'tiny') {
            btn.style.width = '22px';
            btn.style.height = '22px';
          } else if (fSize === 'small') {
            btn.style.width = '28px';
            btn.style.height = '28px';
          } else if (fSize === 'large') {
            btn.style.width = '42px';
            btn.style.height = '42px';
          } else {
            btn.style.width = '34px';
            btn.style.height = '34px';
          }
          // All floating buttons follow the active light/dark glass theme
          // with translucent opacity (matching .hw-fab-btn in overlay.css).
          const effectiveFabAlpha = (parseFloat(fabAlpha) * 0.72).toFixed(2);
          btn.style.background = effectiveOverlayDark
            ? `rgba(15, 23, 42, ${effectiveFabAlpha})`
            : `rgba(255, 255, 255, ${effectiveFabAlpha})`;
          btn.style.color = btn.classList.contains('prev-fab-primary')
            ? (effectiveOverlayDark ? '#38bdf8' : '#0284c7')
            : (effectiveOverlayDark ? '#f8fafc' : '#0f172a');
        });
        prevFabCropGlass?.refresh();
        prevFabToggleGlass?.refresh();
      }

      // 2. Toolbar
      if (prevToolbar && rangeToolbarOpacity && rangeToolbarBlur && toolbarThemeSelect) {
        const tbAlpha = (parseInt(rangeToolbarOpacity.value, 10) / 100).toFixed(2);
        const tbBlurVal = parseInt(rangeToolbarBlur.value, 10);
        // 'auto' isn't a real skin of its own — on a real page,
        // content/selection-tooltip.js resolves it against the OS's own
        // prefers-color-scheme, completely independent of overlayTheme. This
        // preview deliberately does NOT mirror that: from the Options page,
        // the "Giao diện overlay" dropdown above is the one dark/light knob
        // in front of the user, so 'auto' here follows effectiveOverlayDark
        // instead — otherwise a user whose OS is light but who picked "Tối"
        // up top would see this preview stay light and reasonably read that
        // as broken, even though the real toolbar's own OS-driven behavior on
        // an actual page is unaffected by this and unchanged.
        const tbThemeSetting = toolbarThemeSelect.value;
        const tbTheme = tbThemeSetting === 'auto'
          ? (effectiveOverlayDark ? 'glass-dark' : 'glass-light')
          : tbThemeSetting;
        const tbSize = toolbarSizeSelect?.value || 'normal';
        const showText = checkToolbarText ? checkToolbarText.checked : true;

        prevToolbar.classList.remove('size-compact', 'size-large');
        if (tbSize === 'compact' || tbSize === 'large') prevToolbar.classList.add(`size-${tbSize}`);

        prevToolbar.querySelectorAll('.prev-tb-label').forEach((lbl) => {
          lbl.style.display = showText ? 'inline' : 'none';
        });

        // prevToolbarGlass: this mock's own per-instance filter (see attach
        // above) — reference it by id, or this write (which reruns on every
        // preview tick) would silently strip the filter back out the first
        // time Blur moves. glassId is only null if attach itself failed
        // (unsupported browser), in which case there's no filter id at all
        // to reference.
        const tbGlassId = prevToolbarGlass?.filterId;
        const tbBackdrop = tbGlassId
          ? `url(#${tbGlassId}) blur(${tbBlurVal}px) saturate(180%)`
          : `blur(${tbBlurVal}px) saturate(180%)`;
        prevToolbar.style.backdropFilter = tbBackdrop;
        prevToolbar.style.webkitBackdropFilter = tbBackdrop;

        const tbTextIsDark = tbThemeSetting === 'glass-dark'
          || (tbThemeSetting !== 'glass-light' && effectiveOverlayDark);
        const tbBaseRgb = tbTextIsDark ? '15, 23, 42' : '255, 255, 255';
        const tbSolidRgb = TOOLBAR_THEME_COLORS[tbTheme];
        // Background: 3-way, purely about which theme is picked.
        prevToolbar.style.background = tbTheme === 'glass-dark'
          ? `rgba(15, 23, 42, ${tbAlpha})`
          : tbSolidRgb
            ? `linear-gradient(135deg, rgba(${tbSolidRgb}, 0.22) 0%, rgba(${tbSolidRgb}, 0.10) 100%), rgba(${tbBaseRgb}, ${tbAlpha})`
            : `rgba(255, 255, 255, ${tbAlpha})`;
        prevToolbar.style.borderColor = tbTheme === 'glass-dark'
          ? 'rgba(255, 255, 255, 0.2)'
          : tbSolidRgb
            ? `rgba(${tbSolidRgb}, 0.38)`
            : 'rgba(255, 255, 255, 0.5)';

        // Text/icon colour: a SEPARATE decision from the background above —
        // mirrors content/selection-tooltip.js's own textIsDark exactly.
        // 'glass-light'/'glass-dark' force their own text regardless of
        // overlayTheme; 'auto' AND every accent colour instead defer to
        // effectiveOverlayDark, never a fixed color of their own. Checked
        // against tbThemeSetting (the raw select value), not tbTheme, since
        // 'auto' has already been resolved into 'glass-light'/'glass-dark'
        // by then and would otherwise short-circuit this the wrong way.
        const tbTextColor = tbTextIsDark
          ? (DARK_THEME_TEXT_COLORS[tbThemeSetting] || '#f8fafc')
          : '#1e293b';
        prevToolbar.style.color = tbTextColor;
        prevToolbar.querySelectorAll('.prev-tb-btn, .prev-tb-label').forEach((el) => {
          el.style.color = tbTextColor;
        });
        prevToolbar.style.textShadow = tbTextIsDark ? '0 1px 3px rgba(0, 0, 0, 0.35)' : '';
        prevToolbar.classList.toggle('prev-accent-text', tbTextIsDark);
      }

      // 2.5a Hover-translate highlight/animation preview — reuses the existing
      // .highlight-text demo paragraph as a stand-in for "text on the page",
      // since applyTextEffects() in hover-translate.js styles real page text
      // directly rather than a tooltip; there's nothing else in this mock to
      // point it at. The shape itself is a real .hw-hlbox overlay built by
      // shared/highlight-styles.js — same code path as the real content
      // script — appended as a sibling of the paragraph inside the anchor,
      // rather than a background/class on the paragraph itself, so every
      // style (not just "fill") can be previewed accurately.
      const prevDemoHighlightAnchor = document.getElementById('prevDemoHighlightAnchor');
      const prevDemoHighlight = document.getElementById('prevDemoHighlight');
      if (prevDemoHighlightAnchor && prevDemoHighlight) {
        prevDemoHighlightAnchor.querySelectorAll('.hw-hlbox').forEach((b) => b.remove());
        const animVal = hoverAnimationSelect?.value || 'none';
        const highlightOn = !!checkHoverHighlight?.checked;
        if (highlightOn || animVal !== 'none') {
          const box = document.createElement('div');
          box.style.setProperty('--hl-rgb', currentHlRgb());
          box.style.setProperty('--hl-alpha', currentHlAlpha());
          let pad = { left: 0, right: 0, top: 0, bottom: 0 };
          if (highlightOn) {
            const activeStyle = styleSwatchGroup?.querySelector('.opt-style-swatch.active')?.dataset.style || DEFAULT_HIGHLIGHT_STYLE;
            const built = buildHighlight(activeStyle, prevDemoHighlight.offsetWidth, prevDemoHighlight.offsetHeight, 42);
            box.className = `hw-hlbox ${built.wrapperClass} hw-hl-on`;
            box.innerHTML = built.innerHTML;
            pad = built.pad;
          } else {
            box.className = 'hw-hlbox';
          }
          if (animVal !== 'none') box.classList.add(`hw-anim-${animVal}`);
          box.style.top = `${prevDemoHighlight.offsetTop - pad.top}px`;
          box.style.left = `${prevDemoHighlight.offsetLeft - pad.left}px`;
          box.style.width = `${prevDemoHighlight.offsetWidth + pad.left + pad.right}px`;
          box.style.height = `${prevDemoHighlight.offsetHeight + pad.top + pad.bottom}px`;
          prevDemoHighlightAnchor.appendChild(box);
        }
        // Style-swatch previews stay in sync with the live color/opacity too.
        styleSwatchGroup?.querySelectorAll('.hw-hlbox').forEach((b) => {
          b.style.setProperty('--hl-rgb', currentHlRgb());
          b.style.setProperty('--hl-alpha', currentHlAlpha());
        });
      }

      // 2.5 Quick Hover Translate tooltip
      if (prevHoverTip && rangeHoverOpacity && rangeHoverBlur && hoverThemeSelect) {
        const htAlpha = (parseInt(rangeHoverOpacity.value, 10) / 100).toFixed(2);
        const htBlurVal = parseInt(rangeHoverBlur.value, 10);
        const htFontSize = rangeHoverFontSize ? parseInt(rangeHoverFontSize.value, 10) : 13;
        const htMaxWidth = rangeHoverMaxWidth ? parseInt(rangeHoverMaxWidth.value, 10) : 300;
        // Same 'auto' resolution as the Toolbar preview above (see its
        // comment) — follows effectiveOverlayDark, not content/hover-
        // translate.js's own real, independent OS-preference check.
        const htThemeSetting = hoverThemeSelect.value;
        const htTheme = htThemeSetting === 'auto'
          ? (effectiveOverlayDark ? 'glass-dark' : 'glass-light')
          : htThemeSetting;

        prevHoverTip.style.setProperty('--ht-max-width', `${htMaxWidth}px`);
        prevHoverTip.style.fontSize = `${htFontSize}px`;
        // prevHoverTipGlass: same filterId-reference pattern as the Toolbar
        // preview above (see the comment there).
        const htGlassId = prevHoverTipGlass?.filterId;
        const htBackdrop = htGlassId
          ? `url(#${htGlassId}) blur(${htBlurVal}px) saturate(180%)`
          : `blur(${htBlurVal}px) saturate(180%)`;
        prevHoverTip.style.backdropFilter = htBackdrop;
        prevHoverTip.style.webkitBackdropFilter = htBackdrop;

        const htTextIsDark = htThemeSetting === 'glass-dark'
          || (htThemeSetting !== 'glass-light' && effectiveOverlayDark);
        const htBaseRgb = htTextIsDark ? '15, 23, 42' : '255, 255, 255';
        const htSolidRgb = TOOLBAR_THEME_COLORS[htTheme];
        // Background: 3-way, purely about which theme is picked — same
        // pattern as the Toolbar preview above.
        prevHoverTip.style.background = htTheme === 'glass-dark'
          ? `rgba(15, 23, 42, ${htAlpha})`
          : htSolidRgb
            ? `linear-gradient(135deg, rgba(${htSolidRgb}, 0.20) 0%, rgba(${htSolidRgb}, 0.08) 100%), rgba(${htBaseRgb}, ${htAlpha})`
            : `rgba(255, 255, 255, ${htAlpha})`;
        prevHoverTip.style.borderColor = htTheme === 'glass-dark'
          ? 'rgba(255, 255, 255, 0.2)'
          : htSolidRgb
            ? `rgba(${htSolidRgb}, 0.38)`
            : 'rgba(255, 255, 255, 0.5)';

        // Text/icon colour: same textIsDark split as the Toolbar preview
        // above and content/hover-translate.js's own real logic (see their
        // comments) — 'glass-light'/'glass-dark' force it, 'auto' and every
        // accent colour instead defer to effectiveOverlayDark.
        const htTextColor = htTextIsDark
          ? (DARK_THEME_TEXT_COLORS[htThemeSetting] || '#f8fafc')
          : '#1e293b';
        prevHoverTip.style.color = htTextColor;
        prevHoverTip.style.textShadow = htTextIsDark ? '0 1px 3px rgba(0, 0, 0, 0.35)' : '';
      }

      // 3. Popup
      if (prevPopup && rangePopupOpacity && rangePopupBlur) {
        const popAlpha = (parseInt(rangePopupOpacity.value, 10) / 100).toFixed(2);
        const popBlurVal = parseInt(rangePopupBlur.value, 10);
        const popSizeVal = popupCardSizeSelect?.value || 'normal';
        prevPopup.classList.toggle('compact', popSizeVal === 'compact');

        // Mirrors the real card's isAccentTheme branch in
        // applyAppearanceSettings() (content/overlay.js): an explicit
        // 'glass-light'/'glass-dark' choice forces its own look regardless of
        // overlayTheme (same override .hw-solution-card.theme-glass-light/dark
        // gets over :host([data-theme]) in the real thing) — but 'auto' AND
        // every accent colour (cyber-blue/emerald/purple/rose/amber/indigo)
        // both inherit the light/dark glass tokens from :host, i.e.
        // effectiveOverlayDark above (accent theme classes only ever touch
        // --hw-accent/--hw-accent-rgb, never --hw-text-main/--hw-glass-rgb).
        // An accent colour additionally tints the background itself (Glass
        // Tint Overlay) — the primary button/ANSWER heading below always get
        // this same tint regardless of dark/light.
        const popThemeSetting = popupThemeSelect?.value || 'auto';
        const popRgb = TOOLBAR_THEME_COLORS[popThemeSetting] || '2, 132, 199';
        const popIsAccent = !['auto', 'glass-light', 'glass-dark'].includes(popThemeSetting);
        const popIsDark = popThemeSetting === 'glass-dark'
          || (popThemeSetting !== 'glass-light' && effectiveOverlayDark);
        const popBaseRgb = popIsDark ? '15, 23, 42' : '255, 255, 255';
        const popBg = popIsAccent
          ? `linear-gradient(135deg, rgba(${popRgb}, 0.20) 0%, rgba(${popRgb}, 0.08) 100%), rgba(${popBaseRgb}, ${popAlpha})`
          : popIsDark
            ? `rgba(15, 23, 42, ${popAlpha})`
            : `rgba(255, 255, 255, ${popAlpha})`;
        const popBorder = popIsAccent
          ? `rgba(${popRgb}, 0.38)`
          : popIsDark
            ? 'rgba(255, 255, 255, 0.2)'
            : 'rgba(255, 255, 255, 0.5)';
        const popColor = popIsDark
          ? (popIsAccent ? (DARK_THEME_TEXT_COLORS[popThemeSetting] || '#f8fafc') : '#f8fafc')
          : '#1e293b';
        // Same light/dark pair as --hw-text-muted in overlay.css's :host —
        // #prevDemoStep is this mock's only secondary/muted text (the real
        // card has plenty, e.g. .hw-card-source-text), and needs its own
        // adaptive shade distinct from popColor rather than inheriting it
        // outright, or dark mode would make step text and answer text
        // indistinguishable.
        const prevDemoStepEl = document.getElementById('prevDemoStep');
        if (prevDemoStepEl) prevDemoStepEl.style.color = popIsDark ? '#94a3b8' : '#64748b';

        // glassId: each of these two mocks got its own per-instance filter
        // above (prevPopupGlass/prevMiniPopupGlass) — reference that one
        // specifically, or this write (which reruns on every preview tick)
        // would silently strip the filter back out the first time Opacity/
        // Blur moves.
        const applyPopupGlass = (el, glass) => {
          if (!el) return;
          el.style.background = popBg;
          el.style.borderColor = popBorder;
          el.style.color = popColor;
          const glassId = glass?.filterId;
          const backdrop = glassId
            ? `url(#${glassId}) blur(${popBlurVal}px) saturate(180%)`
            : `blur(${popBlurVal}px) saturate(180%)`;
          el.style.backdropFilter = backdrop;
          el.style.webkitBackdropFilter = backdrop;
        };
        applyPopupGlass(prevPopup, prevPopupGlass);

        const primaryBtn = prevPopup.querySelector('.prev-btn-blue');
        const answerHeading = document.getElementById('prevPopupAnswerHeading');
        if (primaryBtn) primaryBtn.style.background = `rgba(${popRgb}, 0.88)`;
        if (answerHeading) answerHeading.style.color = `rgb(${popRgb})`;

        // Minimize mode has no card at all in real usage — a small circle that
        // reveals a popup above it on hover — so swap in a dedicated mockup
        // instead of trying to squeeze that behavior out of the card preview.
        const isMinimize = popSizeVal === 'minimize';
        prevPopup.style.display = isMinimize ? 'none' : '';
        if (prevMiniWrap) {
          prevMiniWrap.style.display = isMinimize ? '' : 'none';
          if (isMinimize) {
            applyPopupGlass(prevMiniPopup, prevMiniPopupGlass);
            if (prevMiniAnswerHeading) prevMiniAnswerHeading.style.color = `rgb(${popRgb})`;
            if (prevMiniCircle) {
              prevMiniCircle.style.borderColor = `rgba(${popRgb}, 0.35)`;
              prevMiniCircle.style.setProperty('--prev-mini-rgb', popRgb);
            }
          }
        }
      }
    };

    updatePreview();

    // This tab's data loads unconditionally on page init (see options.js's
    // init()), regardless of which nav tab is actually visible — usually not
    // this one. A hidden `.opt-section` is `display:none`, so at that first
    // updatePreview() call the highlight preview's real text box measures
    // 0x0 and the shape overlay silently skips itself. Re-running once the
    // section actually gets laid out (display:none -> real size fires this
    // the same as any other resize) means it's correct as soon as the user
    // switches to the tab, without needing options.js's nav code to know
    // anything about this tab's internals.
    const appearanceSection = document.getElementById('tabAppearance');
    if (appearanceSection && typeof ResizeObserver !== 'undefined') {
      let lastWidth = 0;
      const ro = new ResizeObserver(() => {
        if (appearanceSection.offsetWidth !== lastWidth) {
          lastWidth = appearanceSection.offsetWidth;
          updatePreview();
        }
      });
      ro.observe(appearanceSection);
    }

    // Event Listeners
    overlayThemeSelect?.addEventListener('change', () => {
      Storage.set({ overlayTheme: overlayThemeSelect.value });
      updatePreview();
    });

    // setGlobalGlassParams() reaches every attached surface in this
    // document's own copy of shared/liquid-glass-refraction.js at once
    // (including the four preview mocks above), so this alone makes the
    // whole page's glass warp update live, no separate preview-specific
    // code needed the way the other appearance sliders require.
    rangeLiquidGlassScale?.addEventListener('input', () => {
      const scale = Number(rangeLiquidGlassScale.value);
      if (valLiquidGlassScale) valLiquidGlassScale.textContent = `${scale}`;
      setGlobalGlassParams({ scale });
      Storage.set({ liquidGlassScale: scale });
    });

    rangeLiquidGlassChroma?.addEventListener('input', () => {
      const chroma = Number(rangeLiquidGlassChroma.value);
      if (valLiquidGlassChroma) valLiquidGlassChroma.textContent = `${chroma}`;
      setGlobalGlassParams({ chroma });
      Storage.set({ liquidGlassChroma: chroma });
    });

    btnResetLiquidGlass?.addEventListener('click', () => {
      const d = DEFAULT_SETTINGS;
      if (rangeLiquidGlassScale) {
        rangeLiquidGlassScale.value = d.liquidGlassScale;
        if (valLiquidGlassScale) valLiquidGlassScale.textContent = `${d.liquidGlassScale}`;
      }
      if (rangeLiquidGlassChroma) {
        rangeLiquidGlassChroma.value = d.liquidGlassChroma;
        if (valLiquidGlassChroma) valLiquidGlassChroma.textContent = `${d.liquidGlassChroma}`;
      }
      setGlobalGlassParams({ scale: d.liquidGlassScale, chroma: d.liquidGlassChroma });
      Storage.set({ liquidGlassScale: d.liquidGlassScale, liquidGlassChroma: d.liquidGlassChroma });
    });

    checkFab.addEventListener('change', () => {
      Storage.set({ enableFloatingButton: checkFab.checked });
      setSubDimmed(fabSettingsSub, !checkFab.checked);
      updatePreview();
    });

    let fabPeekTimer = null;
    const peekFab = () => {
      if (!prevFab) return;
      prevFab.classList.add('prev-fab-peeking');
      clearTimeout(fabPeekTimer);
      fabPeekTimer = setTimeout(() => {
        prevFab?.classList.remove('prev-fab-peeking');
      }, 1400);
    };

    fabSizeSelect?.addEventListener('change', () => {
      Storage.set({ fabSize: fabSizeSelect.value });
      updatePreview();
      peekFab();
    });

    rangeFabOpacity?.addEventListener('input', () => {
      if (valFabOpacity) valFabOpacity.textContent = `${rangeFabOpacity.value}%`;
      Storage.set({ fabOpacity: parseInt(rangeFabOpacity.value, 10) });
      updatePreview();
      peekFab();
    });

    rangeFabBlur?.addEventListener('input', () => {
      if (valFabBlur) valFabBlur.textContent = `${rangeFabBlur.value}px`;
      Storage.set({ fabBlur: parseInt(rangeFabBlur.value, 10) });
      updatePreview();
      peekFab();
    });

    checkFabAutoHide?.addEventListener('change', () => {
      Storage.set({ fabAutoHide: checkFabAutoHide.checked });
      updatePreview();
    });

    // Resets every control in this card back to DEFAULT_SETTINGS — deliberately
    // leaves enableFloatingButton (and fabAutoHide, same reasoning) untouched:
    // on/off is a separate decision from "what should the default
    // behavior/appearance be".
    btnResetFab?.addEventListener('click', () => {
      const d = DEFAULT_SETTINGS;

      if (fabSizeSelect) fabSizeSelect.value = d.fabSize;
      if (rangeFabOpacity) {
        rangeFabOpacity.value = d.fabOpacity;
        if (valFabOpacity) valFabOpacity.textContent = `${d.fabOpacity}%`;
      }
      if (rangeFabBlur) {
        rangeFabBlur.value = d.fabBlur;
        if (valFabBlur) valFabBlur.textContent = `${d.fabBlur}px`;
      }

      Storage.set({
        fabSize: d.fabSize,
        fabOpacity: d.fabOpacity,
        fabBlur: d.fabBlur,
      });
      updatePreview();
      peekFab();
    });

    // Same setting (enableTextTooltip) as General tab's own "Text Selection
    // Quick Tooltip" checkbox (#optCheckTooltip) — kept in sync both ways,
    // same pattern as checkHoverTranslateInline below.
    checkToolbarEnableInline?.addEventListener('change', () => {
      Storage.set({ enableTextTooltip: checkToolbarEnableInline.checked });
      setSubDimmed(toolbarSettingsSub, !checkToolbarEnableInline.checked);
      const generalCheck = document.getElementById('optCheckTooltip');
      if (generalCheck) generalCheck.checked = checkToolbarEnableInline.checked;
    });

    checkToolbarText?.addEventListener('change', () => {
      Storage.set({ toolbarShowText: checkToolbarText.checked });
      updatePreview();
    });

    toolbarSizeSelect?.addEventListener('change', () => {
      Storage.set({ toolbarSize: toolbarSizeSelect.value });
      updatePreview();
    });

    toolbarThemeSelect?.addEventListener('change', () => {
      Storage.set({ toolbarTheme: toolbarThemeSelect.value });
      updatePreview();
    });

    toolbarPositionSelect?.addEventListener('change', () => {
      Storage.set({ toolbarPosition: toolbarPositionSelect.value });
    });

    rangeToolbarOpacity?.addEventListener('input', () => {
      if (valToolbarOpacity) valToolbarOpacity.textContent = `${rangeToolbarOpacity.value}%`;
      Storage.set({ toolbarOpacity: parseInt(rangeToolbarOpacity.value, 10) });
      updatePreview();
    });

    rangeToolbarBlur?.addEventListener('input', () => {
      if (valToolbarBlur) valToolbarBlur.textContent = `${rangeToolbarBlur.value}px`;
      Storage.set({ toolbarBlur: parseInt(rangeToolbarBlur.value, 10) });
      updatePreview();
    });

    checkHoverTranslateInline?.addEventListener('change', () => {
      Storage.set({ enableHoverTranslate: checkHoverTranslateInline.checked });
      setSubDimmed(hoverSettingsSub, !checkHoverTranslateInline.checked);
      const generalCheck = document.getElementById('optCheckHoverTranslate');
      if (generalCheck) generalCheck.checked = checkHoverTranslateInline.checked;
    });

    Object.entries(checkHoverMods).forEach(([mod, el]) => {
      el?.addEventListener('change', () => {
        const active = Object.entries(checkHoverMods)
          .filter(([, m]) => m?.checked)
          .map(([key]) => key);
        Storage.set({ hoverTranslateModifiers: active });
      });
    });

    hoverGranularitySelect?.addEventListener('change', () => {
      Storage.set({ hoverTranslateGranularity: hoverGranularitySelect.value });
    });

    rangeHoverDelay?.addEventListener('input', () => {
      if (valHoverDelay) valHoverDelay.textContent = `${rangeHoverDelay.value}ms`;
      Storage.set({ hoverTranslateDelay: parseInt(rangeHoverDelay.value, 10) });
    });

    checkHoverHighlight?.addEventListener('change', () => {
      Storage.set({ hoverTranslateHighlight: checkHoverHighlight.checked });
      updatePreview();
    });

    rangeHoverHighlightOpacity?.addEventListener('input', () => {
      if (valHoverHighlightOpacity) valHoverHighlightOpacity.textContent = `${rangeHoverHighlightOpacity.value}%`;
      Storage.set({ hoverTranslateHighlightOpacity: parseInt(rangeHoverHighlightOpacity.value, 10) });
      updatePreview();
    });

    hoverAnimationSelect?.addEventListener('change', () => {
      Storage.set({ hoverTranslateAnimation: hoverAnimationSelect.value });
      updatePreview();
    });

    hoverThemeSelect?.addEventListener('change', () => {
      Storage.set({ hoverTranslateTheme: hoverThemeSelect.value });
      updatePreview();
    });

    rangeHoverOpacity?.addEventListener('input', () => {
      if (valHoverOpacity) valHoverOpacity.textContent = `${rangeHoverOpacity.value}%`;
      Storage.set({ hoverTranslateOpacity: parseInt(rangeHoverOpacity.value, 10) });
      updatePreview();
    });

    rangeHoverBlur?.addEventListener('input', () => {
      if (valHoverBlur) valHoverBlur.textContent = `${rangeHoverBlur.value}px`;
      Storage.set({ hoverTranslateBlur: parseInt(rangeHoverBlur.value, 10) });
      updatePreview();
    });

    rangeHoverFontSize?.addEventListener('input', () => {
      if (valHoverFontSize) valHoverFontSize.textContent = `${rangeHoverFontSize.value}px`;
      Storage.set({ hoverTranslateFontSize: parseInt(rangeHoverFontSize.value, 10) });
      updatePreview();
    });

    rangeHoverMaxWidth?.addEventListener('input', () => {
      if (valHoverMaxWidth) valHoverMaxWidth.textContent = `${rangeHoverMaxWidth.value}px`;
      Storage.set({ hoverTranslateMaxWidth: parseInt(rangeHoverMaxWidth.value, 10) });
      updatePreview();
    });

    // Resets every control in this card back to DEFAULT_SETTINGS — deliberately
    // leaves enableHoverTranslate untouched, since on/off is a separate decision
    // from "what should the default behavior/appearance be".
    btnResetHover?.addEventListener('click', () => {
      const d = DEFAULT_SETTINGS;

      Object.entries(checkHoverMods).forEach(([mod, el]) => {
        if (el) el.checked = d.hoverTranslateModifiers.includes(mod);
      });
      if (hoverGranularitySelect) hoverGranularitySelect.value = d.hoverTranslateGranularity;
      if (rangeHoverDelay) {
        rangeHoverDelay.value = d.hoverTranslateDelay;
        if (valHoverDelay) valHoverDelay.textContent = `${d.hoverTranslateDelay}ms`;
      }
      if (checkHoverHighlight) checkHoverHighlight.checked = d.hoverTranslateHighlight;
      renderHoverHighlightSwatches(d.hoverTranslateHighlightColor);
      if (rangeHoverHighlightOpacity) {
        rangeHoverHighlightOpacity.value = d.hoverTranslateHighlightOpacity;
        if (valHoverHighlightOpacity) valHoverHighlightOpacity.textContent = `${d.hoverTranslateHighlightOpacity}%`;
      }
      renderHighlightStyleSwatches(d.hoverTranslateHighlightStyle);
      if (hoverAnimationSelect) hoverAnimationSelect.value = d.hoverTranslateAnimation;
      if (hoverThemeSelect) hoverThemeSelect.value = d.hoverTranslateTheme;
      if (rangeHoverOpacity) {
        rangeHoverOpacity.value = d.hoverTranslateOpacity;
        if (valHoverOpacity) valHoverOpacity.textContent = `${d.hoverTranslateOpacity}%`;
      }
      if (rangeHoverBlur) {
        rangeHoverBlur.value = d.hoverTranslateBlur;
        if (valHoverBlur) valHoverBlur.textContent = `${d.hoverTranslateBlur}px`;
      }
      if (rangeHoverFontSize) {
        rangeHoverFontSize.value = d.hoverTranslateFontSize;
        if (valHoverFontSize) valHoverFontSize.textContent = `${d.hoverTranslateFontSize}px`;
      }
      if (rangeHoverMaxWidth) {
        rangeHoverMaxWidth.value = d.hoverTranslateMaxWidth;
        if (valHoverMaxWidth) valHoverMaxWidth.textContent = `${d.hoverTranslateMaxWidth}px`;
      }

      Storage.set({
        hoverTranslateModifiers: [...d.hoverTranslateModifiers],
        hoverTranslateGranularity: d.hoverTranslateGranularity,
        hoverTranslateDelay: d.hoverTranslateDelay,
        hoverTranslateHighlight: d.hoverTranslateHighlight,
        hoverTranslateHighlightColor: d.hoverTranslateHighlightColor,
        hoverTranslateHighlightOpacity: d.hoverTranslateHighlightOpacity,
        hoverTranslateHighlightStyle: d.hoverTranslateHighlightStyle,
        hoverTranslateAnimation: d.hoverTranslateAnimation,
        hoverTranslateTheme: d.hoverTranslateTheme,
        hoverTranslateOpacity: d.hoverTranslateOpacity,
        hoverTranslateBlur: d.hoverTranslateBlur,
        hoverTranslateFontSize: d.hoverTranslateFontSize,
        hoverTranslateMaxWidth: d.hoverTranslateMaxWidth,
      });
      updatePreview();
    });

    popupCardSizeSelect?.addEventListener('change', () => {
      Storage.set({ popupCardSize: popupCardSizeSelect.value });
      updatePreview();
    });

    popupThemeSelect?.addEventListener('change', () => {
      Storage.set({ popupCardTheme: popupThemeSelect.value });
      updatePreview();
    });

    rangePopupOpacity?.addEventListener('input', () => {
      if (valPopupOpacity) valPopupOpacity.textContent = `${rangePopupOpacity.value}%`;
      Storage.set({ popupOpacity: parseInt(rangePopupOpacity.value, 10) });
      updatePreview();
    });

    rangePopupBlur?.addEventListener('input', () => {
      if (valPopupBlur) valPopupBlur.textContent = `${rangePopupBlur.value}px`;
      Storage.set({ popupBlur: parseInt(rangePopupBlur.value, 10) });
      updatePreview();
    });

    // Resets every control in this card back to DEFAULT_SETTINGS. Unlike FAB/
    // Hover, this card has no "enable this whole feature" checkbox of its own
    // to leave untouched — the Homework Helper Popup's own on/off lives
    // elsewhere (General tab), not here.
    btnResetPopup?.addEventListener('click', () => {
      const d = DEFAULT_SETTINGS;

      if (popupCardSizeSelect) popupCardSizeSelect.value = d.popupCardSize;
      if (popupThemeSelect) popupThemeSelect.value = d.popupCardTheme;
      if (rangePopupOpacity) {
        rangePopupOpacity.value = d.popupOpacity;
        if (valPopupOpacity) valPopupOpacity.textContent = `${d.popupOpacity}%`;
      }
      if (rangePopupBlur) {
        rangePopupBlur.value = d.popupBlur;
        if (valPopupBlur) valPopupBlur.textContent = `${d.popupBlur}px`;
      }

      Storage.set({
        popupCardSize: d.popupCardSize,
        popupCardTheme: d.popupCardTheme,
        popupOpacity: d.popupOpacity,
        popupBlur: d.popupBlur,
      });
      updatePreview();
    });

    // Keeps this tab's two enable checkboxes correct when the underlying
    // setting changes from somewhere with no direct line to this page's own
    // DOM — the popup's quick-action widgets, or a second Options tab/window
    // — none of which this tab hears about otherwise. The change-event
    // dispatch below re-triggers the existing 'change' listeners above (same
    // element, same handler), so dimming and the General-tab mirror both
    // still update correctly instead of only the checkbox's visual state.
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.enableFloatingButton && checkFab &&
          checkFab.checked !== changes.enableFloatingButton.newValue) {
          checkFab.checked = changes.enableFloatingButton.newValue;
          setSubDimmed(fabSettingsSub, !checkFab.checked);
          updatePreview();
        }
        if (changes.enableTextTooltip && checkToolbarEnableInline &&
          checkToolbarEnableInline.checked !== changes.enableTextTooltip.newValue) {
          checkToolbarEnableInline.checked = changes.enableTextTooltip.newValue;
          setSubDimmed(toolbarSettingsSub, !checkToolbarEnableInline.checked);
          const generalCheck = document.getElementById('optCheckTooltip');
          if (generalCheck) generalCheck.checked = checkToolbarEnableInline.checked;
        }
        if (changes.enableHoverTranslate && checkHoverTranslateInline &&
          checkHoverTranslateInline.checked !== changes.enableHoverTranslate.newValue) {
          checkHoverTranslateInline.checked = changes.enableHoverTranslate.newValue;
          setSubDimmed(hoverSettingsSub, !checkHoverTranslateInline.checked);
          const generalCheck = document.getElementById('optCheckHoverTranslate');
          if (generalCheck) generalCheck.checked = checkHoverTranslateInline.checked;
        }
        if (changes.popupCardSize && popupCardSizeSelect &&
          popupCardSizeSelect.value !== changes.popupCardSize.newValue) {
          popupCardSizeSelect.value = changes.popupCardSize.newValue;
          updatePreview();
        }
        if (changes.toolbarSize && toolbarSizeSelect &&
          toolbarSizeSelect.value !== changes.toolbarSize.newValue) {
          toolbarSizeSelect.value = changes.toolbarSize.newValue;
          updatePreview();
        }
        if (changes.enableFormsAdapter) {
          const generalForms = document.getElementById('optCheckForms');
          if (generalForms) generalForms.checked = changes.enableFormsAdapter.newValue !== false;
        }
      });
    }
  }

  // Drag-and-drop editor for which selection-toolbar tools sit directly on
  // the toolbar vs. inside its "..." dropdown, and their order within each.
  // Plain HTML5 drag-and-drop (no library): dragging a row over a lane
  // relocates it live via insertBefore/appendChild, and every drop persists
  // the two <ul>s' current DOM order straight to storage as the new layout.
  initToolbarLayoutEditor(layout, dict) {
    const mainList = document.getElementById('optLayoutMainList');
    const dropdownList = document.getElementById('optLayoutDropdownList');
    const resetBtn = document.getElementById('optBtnResetToolbarLayout');
    if (!mainList || !dropdownList) return;

    const lists = [mainList, dropdownList];

    const buildItem = (id) => {
      const li = document.createElement('li');
      li.className = 'opt-tb-layout-item';
      li.draggable = true;
      li.dataset.id = id;
      const iconFn = Icons[TOOLBAR_ITEM_ICONS[id]];
      li.innerHTML = `
        <span class="opt-tb-layout-drag-handle">${Icons.gripHorizontal(14)}</span>
        <span class="opt-tb-layout-item-icon">${iconFn ? iconFn(15) : ''}</span>
        <span class="opt-tb-layout-item-label">${dict[id] || id}</span>
      `;
      li.addEventListener('dragstart', onDragStart);
      li.addEventListener('dragend', onDragEnd);
      return li;
    };

    const render = (layoutToRender) => {
      mainList.innerHTML = '';
      dropdownList.innerHTML = '';
      layoutToRender.forEach(({ id, area }) => {
        (area === 'main' ? mainList : dropdownList).appendChild(buildItem(id));
      });
    };

    // Mirrors the editor's current state into the "Live Preview" toolbar on
    // the right (#prevTbItems — logo and the "..." button stay static, only
    // this wrapper's contents change) so dragging a tool between lanes shows
    // up there immediately, not just after leaving the page and coming back.
    const updateLivePreview = (currentLayout) => {
      const prevItems = document.getElementById('prevTbItems');
      if (!prevItems) return;
      prevItems.innerHTML = currentLayout
        .filter((item) => item.area === 'main')
        .map(({ id }) => {
          const iconFn = Icons[TOOLBAR_ITEM_ICONS[id]];
          return `<div class="prev-tb-btn">${iconFn ? iconFn(13) : ''}<span class="prev-tb-label">${dict[id] || id}</span></div>`;
        })
        .join('');
      // A fresh set of buttons needs the current "show text" toggle applied —
      // the toggle's own change handler only updates labels that already
      // existed when it last ran.
      const showText = document.getElementById('optCheckToolbarText')?.checked ?? true;
      prevItems.querySelectorAll('.prev-tb-label').forEach((lbl) => {
        lbl.style.display = showText ? 'inline' : 'none';
      });
    };

    const persist = () => {
      const result = [];
      lists.forEach((list) => {
        list.querySelectorAll('.opt-tb-layout-item').forEach((li) => {
          result.push({ id: li.dataset.id, area: list.dataset.area });
        });
      });
      Storage.set({ toolbarLayout: result });
      updateLivePreview(result);
    };

    const getDragAfterElement = (list, y) => {
      const items = [...list.querySelectorAll('.opt-tb-layout-item:not(.dragging)')];
      return items.reduce(
        (closest, child) => {
          const box = child.getBoundingClientRect();
          const offset = y - box.top - box.height / 2;
          return offset < 0 && offset > closest.offset ? { offset, element: child } : closest;
        },
        { offset: Number.NEGATIVE_INFINITY, element: null }
      ).element;
    };

    let draggedEl = null;

    function onDragStart(e) {
      draggedEl = e.currentTarget;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', draggedEl.dataset.id); // required by Firefox to start a drag
      requestAnimationFrame(() => draggedEl?.classList.add('dragging'));
    }

    function onDragEnd() {
      draggedEl?.classList.remove('dragging');
      draggedEl = null;
      lists.forEach((l) => l.classList.remove('drag-over'));
    }

    lists.forEach((list) => {
      list.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!draggedEl) return;
        list.classList.add('drag-over');
        const afterEl = getDragAfterElement(list, e.clientY);
        if (afterEl == null) list.appendChild(draggedEl);
        else list.insertBefore(draggedEl, afterEl);
      });
      list.addEventListener('dragleave', (e) => {
        if (e.target === list) list.classList.remove('drag-over');
      });
      list.addEventListener('drop', (e) => {
        e.preventDefault();
        list.classList.remove('drag-over');
        persist();
      });
    });

    render(layout);
    updateLivePreview(layout);

    // Despite living right under the drag-and-drop layout editor, this is the
    // ONLY reset control anywhere in the Selection Toolbar card — every other
    // card (Hover Translate, Homework Helper Popup, FAB) resets its whole
    // card from one button, so this one resets the card's theme/position/
    // text/size/opacity/blur too, not just the tool ordering. Rather than
    // duplicating each control's own Storage.set + live-preview logic here
    // (out of reach anyway — updatePreview() is a closure local to
    // loadAppearanceSettings(), a different method), this just sets each
    // control's value/checked state and dispatches the same event type its
    // own listener (wired in loadAppearanceSettings()) already reacts to —
    // reusing that existing plumbing instead of re-implementing it.
    resetBtn?.addEventListener('click', () => {
      render(DEFAULT_TOOLBAR_LAYOUT.map((entry) => ({ ...entry })));
      persist();

      const d = DEFAULT_SETTINGS;
      const fire = (id, prop, value, eventName) => {
        const el = document.getElementById(id);
        if (!el) return;
        el[prop] = value;
        el.dispatchEvent(new Event(eventName, { bubbles: true }));
      };
      fire('optToolbarThemeSelect', 'value', d.toolbarTheme, 'change');
      // toolbarPosition has no DEFAULT_SETTINGS entry of its own — every
      // reader (this file, selection-tooltip.js) falls back to 'above'
      // inline instead, so that's hardcoded here to match.
      fire('optToolbarPositionSelect', 'value', 'above', 'change');
      fire('optCheckToolbarText', 'checked', d.toolbarShowText, 'change');
      fire('optToolbarSizeSelect', 'value', d.toolbarSize, 'change');
      fire('optRangeToolbarOpacity', 'value', d.toolbarOpacity, 'input');
      fire('optRangeToolbarBlur', 'value', d.toolbarBlur, 'input');
    });
  }
}
