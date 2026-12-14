/**
 * Action Popup — quick translator
 *
 * Clicking the toolbar icon opens this, not the chat side panel (see the
 * setPanelBehavior note in background/service-worker.js). The panel keeps its
 * own entry points: Alt+K / Cmd+K, the in-page floating button, and the AI Chat
 * widget below.
 */

import { Icons } from '../shared/icons.js';
import { Storage, TRANSLATE_LANGUAGES, isSameTranslation } from '../shared/storage.js';
import { getPopupI18n, getOptionsI18n } from '../shared/i18n.js';
import { EnginePicker } from '../shared/engine-picker.js';
import { LanguageCombobox } from '../shared/language-combobox.js';
import { AI_PROVIDER_ID, PICKABLE_PROVIDER_IDS, providerName } from '../shared/translate-providers.js';
import { TranslateHistorySheet } from '../shared/translate-history-sheet.js';
import { renderAnswer, bindCopyCodeButtons } from '../shared/markdown-katex.js';
import { speak, isSpeechAvailable, bindSpeakButtons } from '../shared/tts.js';
import { setGlobalGlassParams } from '../shared/liquid-glass-refraction.js';
import { PopupTooltips } from './popup-tooltips.js';

document.addEventListener('DOMContentLoaded', async () => {
  Storage.get(['liquidGlassScale', 'liquidGlassChroma']).then(({ liquidGlassScale, liquidGlassChroma }) => {
    setGlobalGlassParams({ scale: liquidGlassScale, chroma: liquidGlassChroma });
  });
  // navigator.clipboard.readText() (see pickUpClipboard() near the bottom)
  // throws "Document is not focused" unless this window actually holds OS
  // focus, not just DOM element focus. A toolbar-icon click normally grants
  // that immediately, but asking for it explicitly, this early — before any
  // of the setup below runs — costs nothing and closes the gap if it doesn't.
  window.focus();

  const $ = (id) => document.getElementById(id);

  const els = {
    logo: $('popLogo'),
    btnOptions: $('popBtnOptions'),
    btnHistory: $('popBtnHistory'),
    btnShortcuts: $('popBtnShortcuts'),
    brandSub: $('popBrandSub'),
    langFrom: $('popLangFrom'),
    langTo: $('popLangTo'),
    btnSwap: $('popBtnSwap'),
    engineLabel: $('popEngineLabel'),
    enginePicker: $('popEnginePicker'),
    input: $('popInput'),
    btnClear: $('popBtnClear'),
    inputHint: $('popInputHint'),
    clipboardNote: $('popClipboardNote'),
    clipboardNoteText: $('popClipboardNoteText'),
    btnTranslate: $('popBtnTranslate'),
    btnTranslateText: $('popBtnTranslateText'),
    iconTranslate: $('popIconTranslate'),
    resultBox: $('popResultBox'),
    resultMeta: $('popResultMeta'),
    result: $('popResult'),
    btnCopy: $('popBtnCopy'),
    btnFavorite: $('popBtnFavorite'),
    btnSpeakSource: $('popBtnSpeakSource'),
    btnSpeakResult: $('popBtnSpeakResult'),
    error: $('popError'),
    keyStatus: $('popKeyStatus'),
  };

  // ---------- Icons ----------
  els.logo.innerHTML = Icons.appLogo(24);
  $('popBtnSilent').innerHTML = Icons.eyeOff(16);
  els.btnOptions.innerHTML = Icons.settings(16);
  els.btnHistory.innerHTML = Icons.history(16);
  els.btnShortcuts.innerHTML = Icons.keyboard(16);
  els.btnFavorite.innerHTML = Icons.star(13);
  els.btnSwap.innerHTML = Icons.refresh(14);
  els.btnClear.innerHTML = Icons.x(13);
  $('popBtnCloseShortcuts').innerHTML = Icons.x(13);
  els.iconTranslate.innerHTML = Icons.languages(15);
  els.btnSpeakSource.innerHTML = Icons.volume2(13);
  els.btnSpeakResult.innerHTML = Icons.volume2(13);
  $('popIconChat').innerHTML = Icons.messageCircle(17);
  $('popIconCapture').innerHTML = Icons.scissors(17);
  $('popIconHover').innerHTML = Icons.mousePointer(17);
  $('popIconFab').innerHTML = Icons.sparkles(17);
  $('popIconSettings').innerHTML = Icons.settings(17);
  $('popIconGear').innerHTML = Icons.settings(14);

  const settings = await Storage.get();
  const {
    apiConfigs = [],
    rotationStrategy,
    enableFormsAdapter = true,
    enableTextTooltip = true,
    enableHoverTranslate = true,
    enableFloatingButton = true,
    silentMode = false,
    hoverTranslateModifiers = ['alt'],
    popupTranslateEngine = 'bing',
    popupTranslateSource = 'auto',
    popupTranslateTarget = 'vi',
    popupAutoTranslateClipboard = true,
    popupClipboardMaxLength = 2000,
    uiLanguage = 'vi',
    overlayTheme = 'auto',
  } = settings;

  // 'auto' leaves it to the @media (prefers-color-scheme) block in popup.css;
  // an explicit light/dark choice is applied here so it wins regardless of
  // the OS setting — same override semantics as getOverlayThemeAttr() in
  // shared/theme.js, inlined rather than making a second Storage round trip
  // for a value already sitting in `settings`.
  if (overlayTheme === 'light' || overlayTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', overlayTheme);
  }

  let dict = getPopupI18n(uiLanguage);
  // Only for the 4 generic modifier-key names (Ctrl/Shift/Alt/Cmd) in the
  // Hover Translate tooltip below — reuses Options' own translations for
  // those instead of duplicating them into the popup block, same as
  // content/overlay.js's feature-guide panel already does for the same 4
  // strings (see its optDict.hoverModCtrl usage).
  const optDict = getOptionsI18n(uiLanguage);

  // Real, currently-bound accelerator for each declared command (manifest.json
  // 'commands') — not just the manifest's suggested_key. Chrome silently
  // leaves a suggested_key unbound when it collides with another extension or
  // a browser/OS shortcut, so reading the actual binding here is what lets
  // the tooltips below show the truth (including "not bound") instead of
  // repeating a suggestion that may never have taken effect.
  const commandShortcuts = await new Promise((resolve) => {
    chrome.commands.getAll((cmds) => resolve(Object.fromEntries((cmds || []).map((c) => [c.name, c.shortcut]))));
  });

  const enabledKeys = apiConfigs.filter(
    (c) => c.isEnabled && (c.apiKey || c.provider === 'ollama' || c.provider === 'lmstudio' || c.provider === 'chrome-builtin')
  );

  // ---------- Selects ----------
  const langName = (id) => TRANSLATE_LANGUAGES.find((l) => l.id === id)?.native || id;
  const targetLangs = TRANSLATE_LANGUAGES;

  let langFromPicker = null;
  let langToPicker = null;

  const getLangFrom = () => (langFromPicker ? langFromPicker.getValue() : popupTranslateSource || 'auto');
  const getLangTo = () => (langToPicker ? langToPicker.getValue() : popupTranslateTarget || 'vi');

  function buildLangSelects() {
    langFromPicker = new LanguageCombobox(els.langFrom, {
      value: popupTranslateSource || 'auto',
      includeAuto: true,
      autoLabel: dict.sourceAuto || 'Tự động nhận diện',
      placeholder: dict.searchLang || 'Tìm ngôn ngữ...',
      pinnedGroupLabel: dict.groupPinned || 'Phổ biến',
      allGroupLabel: dict.groupAll || 'Tất cả ngôn ngữ',
      onChange: (val) => {
        syncSwapButton();
        Storage.set({ popupTranslateSource: val });
      },
    });

    langToPicker = new LanguageCombobox(els.langTo, {
      value: popupTranslateTarget || 'vi',
      includeAuto: false,
      placeholder: dict.searchLang || 'Tìm ngôn ngữ...',
      pinnedGroupLabel: dict.groupPinned || 'Phổ biến',
      allGroupLabel: dict.groupAll || 'Tất cả ngôn ngữ',
      onChange: (val) => {
        syncSwapButton();
        Storage.set({ popupTranslateTarget: val });
      },
    });
  }

  // Which service does the translating. Held here rather than read off a
  // <select>, because the picker is a custom dropdown — a native option list
  // cannot show each provider's mark, and the mark is what makes the list
  // scannable at a glance.
  let engineValue = PICKABLE_PROVIDER_IDS.includes(popupTranslateEngine) ? popupTranslateEngine : 'bing';
  let enginePicker = null;

  // The AI option is offered even with no key configured: routingStrategy can
  // still reach Chrome's on-device Gemini Nano, and the failure message from
  // AiEngine is clearer than hiding the option would be.
  function engineLabels() {
    return {
      groupFree: dict.engineGroupFree,
      groupAi: dict.engineGroupAi,
      ai: enabledKeys.length > 0 ? `${dict.engineAi} (${enabledKeys.length})` : dict.engineAi,
    };
  }

  function buildEnginePicker() {
    enginePicker = new EnginePicker(els.enginePicker, {
      value: engineValue,
      labels: engineLabels(),
      onChange: (id) => {
        engineValue = id;
        Storage.set({ popupTranslateEngine: id });
      },
    });
  }

  // Past translations, shared with the in-page card's translate mode (see
  // Storage.addTranslateHistory()) — never with the AI chat history. Mounted
  // into .pop-container itself so the sheet's position:absolute; inset:0
  // covers exactly the popup's own content area.
  const historySheet = new TranslateHistorySheet(document.querySelector('.pop-container'), {
    labels: historyLabels(),
    speakLabel: () => dict.listen,
    // A shown translation result can already make .pop-body taller than
    // Chrome's max popup size, so the popup document itself picks up a
    // native scrollbar — on top of the sheet's own .hw-th-list scroll,
    // giving two independently-scrollable regions stacked on each other.
    // Lock the outer document while the sheet covers it; see the option's
    // doc comment in translate-history-sheet.js for why this lives here
    // and not inside that shared module.
    onToggle: (isOpen) => document.body.classList.toggle('hw-th-sheet-open', isOpen),
  });

  function historyLabels() {
    return {
      title: dict.historyTitle,
      tabHistory: dict.historyTabHistory,
      tabFavorite: dict.historyTabFavorite,
      close: dict.historyClose,
      favorite: dict.historyFavorite,
      emptyHistory: dict.historyEmpty,
      emptyFavorite: dict.historyEmptyFavorite,
      clear: dict.historyClear,
      confirmClear: dict.historyConfirmClear,
      deleteAll: dict.historyDeleteAll,
      moreDeleteOptions: dict.historyMoreDeleteOptions,
      confirmClearAll: dict.historyConfirmClearAll,
      selectedCount: dict.historySelectedCount,
    };
  }

  // ---------- Tooltips ----------
  // Rich (non-native) tooltips for the 4 quick-action widgets and the 3
  // feature toggles below them — see popup-tooltips.js. Called from
  // applyLanguage() purely so it sits next to the rest of this popup's
  // one-time text setup, not because uiLanguage can change mid-session here.
  function setTooltip(el, title, desc, shortcut) {
    if (!el) return;
    el.setAttribute('data-tooltip-title', title);
    if (desc) el.setAttribute('data-tooltip-desc', desc);
    if (shortcut) el.setAttribute('data-tooltip-shortcut', shortcut);
  }

  function formatHoverModifierShortcut() {
    const modNames = {
      ctrl: optDict.hoverModCtrl,
      shift: optDict.hoverModShift,
      alt: optDict.hoverModAlt,
      meta: optDict.hoverModMeta,
    };
    const active = (hoverTranslateModifiers || []).map((m) => modNames[m]).filter(Boolean);
    return active.length > 0 ? `${dict.hoverShortcutHeld} ${active.join(' + ')}` : dict.hoverShortcutNone;
  }

  function applyTooltips() {
    setTooltip(
      $('popWidgetChat'),
      dict.widgetChat,
      dict.widgetChatDesc,
      commandShortcuts.chat || dict.shortcutNotSet
    );
    setTooltip(
      $('popWidgetCapture'),
      dict.widgetCapture,
      dict.widgetCaptureDesc,
      commandShortcuts.screenshot || dict.shortcutNotSet
    );
    setTooltip($('popWidgetHover'), dict.widgetHover, dict.widgetHoverDesc, formatHoverModifierShortcut());
    setTooltip($('popWidgetFab'), dict.widgetFab, dict.widgetFabDesc);
    setTooltip($('popWidgetSettings'), dict.widgetSettings, dict.widgetSettingsDesc);

    // On the checkbox itself, not the whole row — hovering the label text
    // too felt cumbersome (e.g. it fought with clicking the text to toggle).
    setTooltip(
      $('popBtnSilent'),
      dict.silentMode,
      dict.silentModeDesc,
      commandShortcuts['toggle-silent'] || dict.shortcutNotSet
    );
    setTooltip(
      $('popToggleSilent'),
      dict.silentMode,
      dict.silentModeDesc,
      commandShortcuts['toggle-silent'] || dict.shortcutNotSet
    );
    setTooltip($('popToggleForms'), dict.formsAssistant, dict.formsAssistantDesc);
    setTooltip($('popToggleTooltip'), dict.selectionTooltip, dict.selectionTooltipDesc);
    setTooltip($('popToggleAutoClipboard'), dict.autoClipboard, dict.autoClipboardDesc);
  }

  // ---------- Keyboard Shortcuts panel ----------
  // Same 3 entries as the widget tooltips above (reuses their title/desc
  // strings) collected into one list — for "is any shortcut actually working"
  // to be answerable at a glance instead of hovering each button in turn.
  function renderShortcutsList() {
    const rows = [
      { title: dict.widgetChat, desc: dict.widgetChatDesc, key: commandShortcuts.chat },
      { title: dict.widgetCapture, desc: dict.widgetCaptureDesc, key: commandShortcuts.screenshot },
      { title: dict.silentMode, desc: dict.silentModeDesc, key: commandShortcuts['toggle-silent'] },
      { title: dict.widgetHover, desc: dict.widgetHoverDesc, key: formatHoverModifierShortcut(), alwaysSet: true },
    ];
    $('popShortcutsList').innerHTML = rows.map((r) => {
      // Only the two real chrome.commands entries can come back unbound
      // (Chrome silently drops a suggested_key that collides with another
      // extension or the OS/browser) — the hover-modifier "shortcut" is a
      // Storage setting, always has a value, never needs the warning style.
      const isUnset = !r.alwaysSet && !r.key;
      const keyLabel = isUnset ? (dict.shortcutNotSet || 'Chưa gán') : r.key;
      const clickAttr = isUnset ? ` role="button" tabindex="0" title="${dict.shortcutsSettingsBtn || 'Cài đặt phím tắt'}"` : '';
      return `
        <div class="pop-shortcut-row">
          <div class="pop-shortcut-info">
            <div class="pop-shortcut-title">${r.title}</div>
            <div class="pop-shortcut-desc">${r.desc}</div>
          </div>
          <span class="pop-shortcut-key${isUnset ? ' is-unset' : ''}"${clickAttr}>${keyLabel}</span>
        </div>
      `;
    }).join('');

    $('popShortcutsList').querySelectorAll('.pop-shortcut-key.is-unset').forEach((badge) => {
      badge.addEventListener('click', () => {
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      });
      badge.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
        }
      });
    });
  }

  function openShortcutsPanel() {
    renderShortcutsList();
    const headerRect = document.querySelector('.pop-header').getBoundingClientRect();
    $('popShortcutsPanel').style.top = `${headerRect.bottom}px`;
    $('popShortcutsPanel').hidden = false;
    $('popShortcutsBackdrop').hidden = false;
  }

  function closeShortcutsPanel() {
    $('popShortcutsPanel').hidden = true;
    $('popShortcutsBackdrop').hidden = true;
  }

  els.btnShortcuts.addEventListener('click', () => {
    if ($('popShortcutsPanel').hidden) openShortcutsPanel();
    else closeShortcutsPanel();
  });
  $('popBtnCloseShortcuts').addEventListener('click', closeShortcutsPanel);
  $('popShortcutsBackdrop').addEventListener('click', closeShortcutsPanel);
  $('popBtnOpenShortcutsSettings')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  // ---------- i18n ----------
  function applyLanguage() {
    dict = getPopupI18n(uiLanguage);
    els.brandSub.textContent = dict.brandSub;
    els.engineLabel.textContent = dict.engineLabel;
    els.input.placeholder = dict.inputPlaceholder;
    els.btnTranslateText.textContent = dict.btnTranslate;
    els.btnCopy.textContent = dict.btnCopy;
    els.btnSwap.title = dict.swapLang;
    els.inputHint.textContent = dict.inputHint;
    enginePicker?.setLabels(engineLabels());
    els.btnClear.title = dict.btnClear;
    els.btnShortcuts.title = dict.shortcutsPanelTitle;
    $('popShortcutsTitle').textContent = dict.shortcutsPanelTitle;
    if ($('popShortcutsSettingsText')) {
      $('popShortcutsSettingsText').textContent = dict.shortcutsSettingsBtn || 'Cài đặt phím tắt';
    }
    els.btnSpeakSource.title = dict.listen;
    els.btnSpeakResult.title = dict.listen;
    els.btnOptions.title = dict.widgetSettings;
    els.btnHistory.title = dict.historyBtn;
    els.btnFavorite.title = dict.historyFavorite;
    historySheet.setLabels(historyLabels());

    $('popWidgetChatText').textContent = dict.widgetChat;
    $('popWidgetCaptureText').textContent = dict.widgetCapture;
    $('popWidgetHoverText').textContent = dict.widgetHover;
    $('popWidgetFabText').textContent = dict.widgetFab;
    $('popWidgetSettingsText').textContent = dict.widgetSettings;

    $('popLabelSilent').textContent = dict.silentMode;
    $('popLabelForms').textContent = dict.formsAssistant;
    $('popLabelTooltip').textContent = dict.selectionTooltip;
    $('popLabelAutoClipboard').textContent = dict.autoClipboard;
    $('popConfigureBtnText').textContent = dict.configureBtn;

    applyTooltips();

    const mode = rotationStrategy === 'random' ? dict.rotationRandom : dict.rotationRoundRobin;
    els.keyStatus.textContent = `${dict.keysPool} ${enabledKeys.length} · ${dict.rotationMode} ${mode}`;
  }

  PopupTooltips.init();
  applyLanguage();
  buildLangSelects();
  buildEnginePicker();
  bindSpeakButtons(document);
  bindCopyCodeButtons(document);

  // ---------- Toggles ----------
  const btnSilent = $('popBtnSilent');
  const toggleSilent = $('popToggleSilent');
  const toggleForms = $('popToggleForms');
  const toggleTooltip = $('popToggleTooltip');
  const toggleAutoClipboard = $('popToggleAutoClipboard');

  const syncSilentUi = (active) => {
    const isOn = !!active;
    btnSilent.dataset.active = String(isOn);
    toggleSilent.checked = isOn;
  };

  syncSilentUi(silentMode);
  toggleForms.checked = enableFormsAdapter;
  toggleTooltip.checked = enableTextTooltip;
  toggleAutoClipboard.checked = popupAutoTranslateClipboard;

  btnSilent.addEventListener('click', async () => {
    const next = btnSilent.dataset.active !== 'true';
    syncSilentUi(next);
    await Storage.setSilentMode(next);
  });
  toggleSilent.addEventListener('change', async () => {
    const next = toggleSilent.checked;
    syncSilentUi(next);
    await Storage.setSilentMode(next);
  });
  toggleForms.addEventListener('change', () => Storage.set({ enableFormsAdapter: toggleForms.checked }));
  toggleTooltip.addEventListener('change', () => Storage.set({ enableTextTooltip: toggleTooltip.checked }));
  toggleAutoClipboard.addEventListener('change', () =>
    Storage.set({ popupAutoTranslateClipboard: toggleAutoClipboard.checked })
  );

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.silentMode) syncSilentUi(changes.silentMode.newValue);
      if (changes.enableFormsAdapter) toggleForms.checked = changes.enableFormsAdapter.newValue !== false;
      if (changes.enableTextTooltip) toggleTooltip.checked = changes.enableTextTooltip.newValue !== false;
      if (changes.enableHoverTranslate) $('popWidgetHover').dataset.active = String(changes.enableHoverTranslate.newValue !== false);
      if (changes.enableFloatingButton) $('popWidgetFab').dataset.active = String(changes.enableFloatingButton.newValue !== false);
    });
  }

  // ---------- Translation ----------
  let busy = false;
  // Last language an engine reported detecting, normalized to SUPPORTED_LANGUAGES.
  // The swap button needs it to resolve an 'auto' source into a real target.
  let lastDetectedLang = null;
  // What the two listen buttons should pronounce. For a dictionary card these
  // are the headword and its primary translation, not the whole rendered card.
  let spoken = { source: '', target: '' };
  // The Storage.translateHistory entry the currently displayed result was
  // recorded as — null until a translation succeeds, so the favorite button
  // (which needs an id to toggle) knows there's nothing to favorite yet.
  let currentHistoryEntryId = null;

  /**
   * Only meaningful once a translation has actually been recorded in
   * history — an always-visible star with nothing to attach to would be
   * worse than none, same reasoning as the Listen buttons.
   */
  function syncFavoriteButton(isFavorite) {
    els.btnFavorite.hidden = !currentHistoryEntryId;
    els.btnFavorite.classList.toggle('is-active', !!isFavorite);
  }

  function showError(message) {
    els.error.textContent = message;
    els.error.hidden = false;
  }

  function clearError() {
    els.error.hidden = true;
    els.error.textContent = '';
  }

  function syncClearButton() {
    els.btnClear.hidden = els.input.value.length === 0;
  }

  /**
   * The popup exists to translate something, and the only thing it needs from
   * the user is the text — so the caret starts there, ready for a paste or a
   * first keystroke without a click. The caret goes to the end rather than
   * selecting everything: text picked up from the clipboard is usually what
   * the user wants, and a select-all would have the next keystroke wipe it.
   */
  function focusInput() {
    els.input.focus();
    const end = els.input.value.length;
    try { els.input.setSelectionRange(end, end); } catch { /* not focusable yet */ }
  }

  /**
   * Swapping is only meaningful when the source resolves to a language that
   * differs from the target. While the source is 'auto' and nothing has been
   * translated yet there is nothing to resolve it to, so the button is disabled
   * rather than silently producing a same-language pair.
   */
  function syncSwapButton() {
    const from = getLangFrom() === 'auto' ? lastDetectedLang : getLangFrom();
    els.btnSwap.disabled = !from || from === getLangTo() || !targetLangs.some((l) => l.id === from);
  }

  /**
   * Show a listen button only when there is something to say and a voice able
   * to say it. Speech is unavailable in some builds and locked-down profiles,
   * where an always-visible button that does nothing would be worse than none.
   */
  function syncSpeakButtons() {
    const speechOk = isSpeechAvailable();
    // A dictionary reply draws its own listen buttons — one beside the
    // phonetic, one beside the translation (shared/markdown-katex.js). Where
    // those are on screen, this pair would be a second control for exactly
    // the same two sounds, so it steps aside.
    const showingResult = !els.resultBox.hidden;
    const inlineSource = showingResult && !!els.result.querySelector('.hw-dict-headword [data-hw-speak]');
    const inlineTarget = showingResult && !!els.result.querySelector('.hw-dict-desc [data-hw-speak]');
    els.btnSpeakSource.hidden = !speechOk || !spoken.source || inlineSource;
    els.btnSpeakResult.hidden = !speechOk || !spoken.target || !showingResult || inlineTarget;
  }

  function engineDisplayName(id) {
    return id === AI_PROVIDER_ID ? dict.engineAi : providerName(id);
  }

  // When clipboard auto-translation returns identical output to input, we hide
  // the result card initially. If the user then actively clicks "Translate"
  // (or presses Enter), we reuse this cached result to immediately display it
  // without redundant network delays, while still keeping it out of history.
  let pendingSameClipboardResult = null;
  let userRequestedTranslate = false;

  async function runTranslate({ fromClipboard = false } = {}) {
    const text = els.input.value.trim();
    if (!text) return;

    if (!fromClipboard) {
      userRequestedTranslate = true;

      // If we already have the completed identical translation from the recent
      // clipboard auto-fetch for this exact query, display it immediately!
      if (
        pendingSameClipboardResult &&
        pendingSameClipboardResult.text === text &&
        pendingSameClipboardResult.from === getLangFrom() &&
        pendingSameClipboardResult.to === getLangTo() &&
        pendingSameClipboardResult.engine === engineValue
      ) {
        const { res } = pendingSameClipboardResult;
        pendingSameClipboardResult = null;
        userRequestedTranslate = false;

        clearError();
        els.result.innerHTML = renderAnswer(res.translation, {
          speakLabel: dict.listen,
          targetLang: getLangTo(),
        });
        els.resultBox.hidden = false;

        lastDetectedLang = targetLangs.some((l) => l.id === res.detectedLang) ? res.detectedLang : null;
        spoken = res.spoken || { source: text, target: els.result.textContent || '' };
        syncSpeakButtons();

        const parts = [];
        if (res.isAi && res.model) parts.push(res.model);
        else if (res.isDictionary) parts.push(dict.engineDictionary);
        else if (res.fellBack) parts.push(`${dict.engineFallback} ${engineDisplayName(res.engine)}`);
        else parts.push(engineDisplayName(res.engine));
        if (res.detectedLang && getLangFrom() === 'auto') parts.push(langName(res.detectedLang));
        els.resultMeta.textContent = parts.join(' · ');
        syncSwapButton();

        currentHistoryEntryId = null;
        syncFavoriteButton(false);
        return;
      }
    }

    if (busy) return;

    busy = true;
    clearError();
    // Only disable button during manual translate so clicks during in-flight
    // clipboard auto-translate are captured to force displaying the result.
    if (!fromClipboard) {
      els.btnTranslate.disabled = true;
    }
    els.btnTranslateText.textContent = dict.btnTranslating;

    try {
      const res = await chrome.runtime.sendMessage({
        action: 'TRANSLATE_TEXT',
        payload: {
          text,
          from: getLangFrom(),
          to: getLangTo(),
          engine: engineValue,
        },
      });

      // If user typed or cleared while translation was in flight, discard this result
      if (els.input.value.trim() !== text) return;

      if (!res?.success) throw new Error(res?.error || dict.errorTranslate);

      const isSame = isSameTranslation(text, res.translation);

      // Auto-translate triggered by clipboard: if input and output are identical,
      // and user has NOT actively clicked Translate during the request,
      // do not show the translation result card and do not save to history.
      if (fromClipboard && isSame && !userRequestedTranslate) {
        pendingSameClipboardResult = {
          text,
          res,
          from: getLangFrom(),
          to: getLangTo(),
          engine: engineValue,
        };
        els.resultBox.hidden = true;
        currentHistoryEntryId = null;
        syncFavoriteButton(false);
        spoken = { source: text, target: '' };
        syncSpeakButtons();
        return;
      }

      // Either manual translate OR clipboard translate where output differed
      // (or user clicked Translate while in-flight): display the result card.
      pendingSameClipboardResult = null;
      userRequestedTranslate = false;

      // An AI reply can be a dictionary-schema JSON object for a single word;
      // renderAnswer detects that shape and renders the card, otherwise it
      // formats the plain translation as markdown.
      els.result.innerHTML = renderAnswer(res.translation, {
        speakLabel: dict.listen,
        targetLang: getLangTo(),
      });
      els.resultBox.hidden = false;

      lastDetectedLang = targetLangs.some((l) => l.id === res.detectedLang) ? res.detectedLang : null;

      // A dictionary reply names what to pronounce; a plain one is spoken as-is.
      spoken = res.spoken || { source: text, target: els.result.textContent || '' };
      syncSpeakButtons();

      const parts = [];
      if (res.isAi && res.model) parts.push(res.model);
      else if (res.isDictionary) parts.push(dict.engineDictionary);
      else if (res.fellBack) parts.push(`${dict.engineFallback} ${engineDisplayName(res.engine)}`);
      else parts.push(engineDisplayName(res.engine));
      if (res.detectedLang && getLangFrom() === 'auto') parts.push(langName(res.detectedLang));
      els.resultMeta.textContent = parts.join(' · ');
      syncSwapButton();

      if (!isSame) {
        const historyEntry = await Storage.addTranslateHistory({
          sourceText: text,
          translatedRaw: res.translation,
          sourceLang: res.detectedLang || getLangFrom(),
          targetLang: getLangTo(),
        });
        currentHistoryEntryId = historyEntry?.id || null;
        syncFavoriteButton(historyEntry?.isFavorite);
        historySheet.refresh();
      } else {
        currentHistoryEntryId = null;
        syncFavoriteButton(false);
      }
    } catch (err) {
      if (els.input.value.trim() !== text) return;
      els.resultBox.hidden = true;
      showError(`${dict.errorTranslate} (${err.message})`);
    } finally {
      busy = false;
      els.btnTranslate.disabled = false;
      els.btnTranslateText.textContent = dict.btnTranslate;
    }
  }

  els.btnTranslate.addEventListener('click', () => {
    runTranslate({ fromClipboard: false });
  });

  // Enter translates; a new line needs Shift+Enter. The box is a scratch pad
  // for a phrase to look up, not a place to compose in, so the key pressed
  // after typing it should do the one thing the popup exists for.
  // `isComposing` keeps the Enter that commits an IME candidate — Vietnamese
  // telex, Chinese/Japanese/Korean input — from firing a translation of the
  // half-typed word instead.
  els.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    runTranslate({ fromClipboard: false });
  });

  els.input.addEventListener('input', () => {
    syncClearButton();
    els.clipboardNote.hidden = true;
    pendingSameClipboardResult = null;
    userRequestedTranslate = false;
  });

  els.btnClear.addEventListener('click', () => {
    els.input.value = '';
    els.resultBox.hidden = true;
    els.clipboardNote.hidden = true;
    clearError();
    syncClearButton();
    spoken = { source: '', target: '' };
    syncSpeakButtons();
    currentHistoryEntryId = null;
    syncFavoriteButton(false);
    pendingSameClipboardResult = null;
    userRequestedTranslate = false;
    els.input.focus();
  });

  els.btnHistory.addEventListener('click', () => historySheet.toggle());

  els.btnFavorite.addEventListener('click', async () => {
    if (!currentHistoryEntryId) return;
    const updated = await Storage.toggleTranslateFavorite(currentHistoryEntryId);
    syncFavoriteButton(updated?.isFavorite);
    historySheet.refresh();
  });

  els.btnSwap.addEventListener('click', () => {
    const to = getLangTo();
    // The target side has no 'auto' entry, so swapping while the source is
    // 'auto' has to resolve it first — otherwise both sides land on the same
    // language and the next translation echoes its input back.
    const from = getLangFrom() === 'auto' ? lastDetectedLang : getLangFrom();
    if (!from || from === to || !targetLangs.some((l) => l.id === from)) return;

    langFromPicker?.setValue(to);
    langToPicker?.setValue(from);

    // Send the translation back the other way rather than making the user
    // re-type it; its language is now the source language.
    const translated = els.result.textContent?.trim();
    if (translated && !els.resultBox.hidden) {
      els.input.value = translated;
      els.resultBox.hidden = true;
      syncClearButton();
    }
    spoken = { source: els.input.value, target: '' };
    syncSpeakButtons();
    lastDetectedLang = null;
    syncSwapButton();
    Storage.set({ popupTranslateSource: to, popupTranslateTarget: from });
  });

  els.btnSpeakSource.addEventListener('click', () => {
    speak(spoken.source, lastDetectedLang || getLangFrom());
  });

  els.btnSpeakResult.addEventListener('click', () => {
    speak(spoken.target, getLangTo());
  });

  els.btnCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.result.textContent || '');
      els.btnCopy.textContent = dict.btnCopied;
      setTimeout(() => { els.btnCopy.textContent = dict.btnCopy; }, 1400);
    } catch { /* clipboard write refused — nothing useful to show */ }
  });

  // ---------- Clipboard pickup ----------
  // Reading the clipboard needs the `clipboardRead` permission and a focused
  // document; the popup is focused the moment it opens. It still fails in some
  // contexts (no permission prompt is possible here), so every failure just
  // leaves the textarea empty for the user to paste into by hand.
  /**
   * navigator.clipboard.readText() throws "Document is not focused" unless
   * document.hasFocus() is genuinely true — confirmed via a real
   * NotAllowedError report, not just a guess. Opening the popup requests
   * that focus (window.focus() above), but the browser doesn't always
   * finish handing it over by the time this async chain of Storage.get()
   * calls and DOM setup gets here. Wait for the real 'focus' event rather
   * than assuming it already landed, with a timeout in case it never fires
   * at all (some window states never do).
   */
  function waitForFocus(timeout = 250) {
    if (document.hasFocus()) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('focus', finish);
        resolve();
      };
      window.addEventListener('focus', finish);
      setTimeout(finish, timeout);
    });
  }

  /**
   * A single retry wasn't enough in practice: the 'focus' event (and even
   * document.hasFocus() reporting true) can fire before Chrome has *fully*
   * committed focus internally, so readText() keeps losing the race for
   * longer than one 150ms gap on a loaded machine. Retry several times with
   * a growing delay instead — cheap when focus already landed (first
   * attempt succeeds immediately, loop exits), resilient when it hasn't.
   */
  async function readClipboardText() {
    const maxAttempts = 6;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await waitForFocus();
      try {
        return (await navigator.clipboard.readText())?.trim() || '';
      } catch (err) {
        if (attempt === maxAttempts - 1 || err?.name !== 'NotAllowedError') {
          // Every failure here used to be silently swallowed — no permission
          // prompt is possible from inside a popup, so there was never
          // anything actionable to show the user, but that also meant a
          // genuine failure (focus lost, permission revoked) was
          // indistinguishable from "nothing to paste" with no way to tell
          // them apart from DevTools. Logging it costs nothing and turns "it
          // just doesn't work" into a diagnosable error name/message.
          console.warn('[HomeworkAI] Could not read clipboard for auto-translate:', err?.name, err?.message);
          return '';
        }
        await new Promise((r) => setTimeout(r, 100 + attempt * 100));
      }
    }
    return '';
  }

  /**
   * Guards pickUpClipboard() against auto-translating clipboard content that
   * was never meant to be read as prose: a URL, an email address, a base64/
   * data blob, a hex hash or UUID, a bare file path, or SVG/HTML/XML markup —
   * all things people routinely have sitting in their clipboard for reasons
   * that have nothing to do with translation, and which used to trigger an
   * unwanted auto-translate the instant this popup opened.
   *
   * Deliberately errs toward skipping when unsure — worst case a real short
   * phrase that happens to look structured just waits for the user to press
   * Translate themselves, which costs nothing; auto-translating a clipboard
   * full of noise on every open is the actual annoyance this fixes.
   */
  function looksTranslatable(text) {
    const t = text.trim();
    if (!t) return false;

    if (/^(https?:\/\/|www\.)\S+$/i.test(t)) return false; // URL
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return false; // email
    if (/^data:[\w/+.-]+;base64,/i.test(t)) return false; // data: URI
    if (/^<[\s\S]*>$/.test(t)) return false; // wrapped in markup start-to-end (SVG/HTML/XML)

    // A single "word" with no whitespace at all is either a real short word
    // or name (fine — this is exactly what the single-word dictionary
    // lookup is for) or one of: a base64 blob, a hex hash, a UUID, a file
    // path, a long opaque identifier — none of which are prose.
    if (!/\s/.test(t)) {
      if (t.length >= 24 && /^[A-Za-z0-9+/=_-]+$/.test(t)) return false; // base64-ish blob
      if (/^[0-9a-f]{32,}$/i.test(t)) return false; // hex hash
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return false; // UUID
      if (/^(?:[a-zA-Z]:)?[/\\][^\s]*$|^\.{1,2}[/\\][^\s]*$/.test(t)) return false; // absolute/relative file path
      if (!/\p{L}/u.test(t)) return false; // no letters at all — pure symbols/digits
    }

    return true;
  }

  async function pickUpClipboard() {
    if (!popupAutoTranslateClipboard) return;
    const text = await readClipboardText();
    if (!text) return;
    if (!looksTranslatable(text)) return;
    // readClipboardText()'s retry loop can take up to ~1.7s in the worst
    // case. If the user already started typing during that wait, don't yank
    // it out from under them with clipboard text they didn't ask for.
    if (els.input.value.trim() !== '') return;

    const { popupLastClipboard = '' } = await Storage.get(['popupLastClipboard']);
    // Re-translating the same clipboard on every open would be noise; the user
    // can still press Translate to force it.
    if (text === popupLastClipboard) return;

    els.input.value = text;
    syncClearButton();
    focusInput();
    await Storage.set({ popupLastClipboard: text });

    if (text.length > popupClipboardMaxLength) {
      els.clipboardNoteText.textContent = dict.clipboardTooLong;
      els.clipboardNote.hidden = false;
      return;
    }

    els.clipboardNoteText.textContent = dict.clipboardPasted;
    els.clipboardNote.hidden = false;
    runTranslate({ fromClipboard: true });
  }

  // ---------- Quick actions ----------
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }

  $('popWidgetChat').addEventListener('click', async () => {
    const tab = await activeTab();
    if (tab && chrome.sidePanel) {
      await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
      window.close();
    }
  });

  $('popWidgetCapture').addEventListener('click', async () => {
    const tab = await activeTab();
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { action: 'START_CROP' }).catch(() => {});
      window.close();
    }
  });

  const widgetHover = $('popWidgetHover');
  widgetHover.dataset.active = String(enableHoverTranslate);
  widgetHover.addEventListener('click', async () => {
    const next = widgetHover.dataset.active !== 'true';
    widgetHover.dataset.active = String(next);
    await Storage.set({ enableHoverTranslate: next });
  });

  const widgetFab = $('popWidgetFab');
  widgetFab.dataset.active = String(enableFloatingButton);
  widgetFab.addEventListener('click', async () => {
    const next = widgetFab.dataset.active !== 'true';
    widgetFab.dataset.active = String(next);
    await Storage.set({ enableFloatingButton: next });
  });

  const openOptions = () => {
    chrome.runtime.openOptionsPage();
    window.close();
  };
  $('popWidgetSettings').addEventListener('click', openOptions);
  els.btnOptions.addEventListener('click', openOptions);
  $('popBtnConfigure').addEventListener('click', openOptions);

  syncClearButton();
  syncSwapButton();
  syncSpeakButtons();
  focusInput();
  pickUpClipboard();
});
