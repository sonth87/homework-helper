/**
 * Minimal Liquid Glass Bottom-Right Model Settings Popup (Silent Mode only)
 * Opens directly from the small #hwFabModel button below the floating buttons
 * without opening the right sidebar. Ultra-compact, flat Liquid Glass:
 * - Collapsed single-row priority model picker (click to expand list; picking
 *   a model promotes it to top priority).
 * - Inline Add (real <select> for models + 1-line <textarea> for API key so
 *   OS/browser Password AutoFill never triggers).
 * - Inline Import (JSON / curl / .json file / URL) with icon-only action buttons.
 */

import { Icons } from '../../shared/icons.js';
import { Storage, DEFAULT_PROVIDERS } from '../../shared/storage.js';
import { parseImportText, configSignature } from '../../shared/import-configs.js';
import { attachLiquidGlassRefraction } from '../../shared/liquid-glass-refraction.js';

const ESCAPE_HTML = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ADDABLE_PROVIDERS = DEFAULT_PROVIDERS.filter((p) => p.id !== 'chrome-builtin');
const CUSTOM_MODEL_VALUE = '__custom__';

export class SilentModelPopup {
  constructor(overlay) {
    this.overlay = overlay;
    this.shadow = overlay.shadow;
    this.isOpen = false;
    this.mode = 'list'; // 'list' | 'add' | 'import'
    this.listExpanded = false;
    this.el = null;
    this.glass = null;
    this._boundOutsideClick = this._onOutsideClick.bind(this);
    this._boundKeyDown = this._onKeyDown.bind(this);
    this.buildDom();
  }

  buildDom() {
    const el = document.createElement('div');
    el.id = 'hwSilentModelPopup';
    el.className = 'hw-silent-model-popup';
    el.style.display = 'none';
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('mouseup', (e) => e.stopPropagation());
    this.shadow.appendChild(el);
    this.el = el;
    this.glass = attachLiquidGlassRefraction(el, { blur: 14, saturate: 1.8 });
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  async open() {
    if (!this.el) return;
    this.isOpen = true;
    this.mode = 'list';
    this.listExpanded = false;
    await this.render();
    this.el.style.display = 'flex';
    this.glass?.refresh();
    document.addEventListener('mousedown', this._boundOutsideClick, true);
    window.addEventListener('keydown', this._boundKeyDown, true);
  }

  close() {
    if (!this.isOpen || !this.el) return;
    this.isOpen = false;
    this.mode = 'list';
    this.listExpanded = false;
    this.el.style.display = 'none';
    document.removeEventListener('mousedown', this._boundOutsideClick, true);
    window.removeEventListener('keydown', this._boundKeyDown, true);
  }

  _onOutsideClick(e) {
    if (!this.isOpen) return;
    const path = e.composedPath ? e.composedPath() : [];
    const fabModel = this.shadow.getElementById('hwFabModel');
    if (path.includes(this.el) || (fabModel && path.includes(fabModel))) return;
    this.close();
  }

  _onKeyDown(e) {
    if (e.key === 'Escape' && this.isOpen) {
      if (this.mode !== 'list') {
        this.mode = 'list';
        this.render();
      } else if (this.listExpanded) {
        this.listExpanded = false;
        this.render();
      } else {
        this.close();
      }
    }
  }

  async render() {
    if (!this.el) return;
    const { apiConfigs = [], routingStrategy = 'prefer_config' } = await Storage.get([
      'apiConfigs',
      'routingStrategy',
    ]);

    const bodyHtml = this.mode === 'add'
      ? this._renderAddBody()
      : this.mode === 'import'
        ? this._renderImportBody()
        : this._renderListBody(apiConfigs, routingStrategy);

    this.el.innerHTML = `
      <div class="hw-sm-header">
        <span class="hw-sm-title">${this.mode === 'import' ? 'Import' : this.mode === 'add' ? 'Add' : 'Model'}</span>
        <div class="hw-sm-header-actions">
          <button type="button" class="hw-sm-icon-btn${this.mode === 'import' ? ' is-active' : ''}" id="hwSmBtnImport" title="Import" aria-label="Import">${Icons.download(11)}</button>
          <button type="button" class="hw-sm-icon-btn${this.mode === 'add' ? ' is-active' : ''}" id="hwSmBtnAdd" title="Add" aria-label="Add">${Icons.plus(11)}</button>
          <button type="button" class="hw-sm-icon-btn" id="hwSmBtnClose" title="Close" aria-label="Close">${Icons.x(11)}</button>
        </div>
      </div>
      ${bodyHtml}
    `;

    this._bindEvents(apiConfigs);
    this.glass?.refresh();
  }

  _renderListBody(apiConfigs, routingStrategy) {
    const primaryCfg = apiConfigs.find((c) => c.isEnabled) || apiConfigs[0] || null;
    const primaryLabel = primaryCfg
      ? (primaryCfg.model || primaryCfg.provider || 'model')
      : 'Empty';

    const listHtml = this.listExpanded && apiConfigs.length > 0
      ? `<div class="hw-sm-list" id="hwSmList">
          ${apiConfigs.map((cfg) => {
            const isTop = primaryCfg && cfg.id === primaryCfg.id;
            return `
              <div class="hw-sm-row${isTop ? ' is-top' : ''}${cfg.isEnabled ? '' : ' is-disabled'}" data-id="${ESCAPE_HTML(cfg.id)}">
                <input type="checkbox" class="hw-sm-check" ${cfg.isEnabled ? 'checked' : ''} aria-label="Enable">
                <button type="button" class="hw-sm-pick" title="${ESCAPE_HTML(cfg.provider || 'custom')}">${ESCAPE_HTML(cfg.model || cfg.provider || 'model')}</button>
                <button type="button" class="hw-sm-del" aria-label="Remove">${Icons.x(10)}</button>
              </div>
            `;
          }).join('')}
        </div>`
      : '';

    return `
      <div class="hw-sm-selector-wrap">
        <button type="button" class="hw-sm-trigger${this.listExpanded ? ' is-open' : ''}" id="hwSmTrigger" ${apiConfigs.length === 0 ? 'disabled' : ''}>
          <span class="hw-sm-trigger-label">${ESCAPE_HTML(primaryLabel)}</span>
          ${apiConfigs.length > 0 ? `<span class="hw-sm-trigger-caret">${Icons.chevronDown(11)}</span>` : ''}
        </button>
        ${listHtml}
      </div>
      <div class="hw-sm-footer">
        <span class="hw-sm-footer-label">Route</span>
        <select class="hw-sm-select" id="hwSmRouting">
          <option value="prefer_config" ${routingStrategy === 'prefer_config' ? 'selected' : ''}>API → Nano</option>
          <option value="prefer_nano" ${routingStrategy === 'prefer_nano' ? 'selected' : ''}>Nano → API</option>
          <option value="config_only" ${routingStrategy === 'config_only' ? 'selected' : ''}>API only</option>
          <option value="nano_only" ${routingStrategy === 'nano_only' ? 'selected' : ''}>Nano only</option>
        </select>
      </div>
    `;
  }

  _renderModelOptionsHtml(provider) {
    const models = provider?.models || [];
    return [
      ...models.map((m) => `<option value="${ESCAPE_HTML(m.id)}">${ESCAPE_HTML(m.id)}</option>`),
      `<option value="${CUSTOM_MODEL_VALUE}">Custom...</option>`,
    ].join('');
  }

  _renderAddBody() {
    const defaultProvider = ADDABLE_PROVIDERS[0];
    const providerOptions = ADDABLE_PROVIDERS.map(
      (p) => `<option value="${ESCAPE_HTML(p.id)}">${ESCAPE_HTML(p.id)}</option>`
    ).join('');

    return `
      <div class="hw-sm-panel">
        <div class="hw-sm-add-row">
          <select class="hw-sm-input" id="hwSmNewProvider" autocomplete="off">${providerOptions}</select>
          <select class="hw-sm-input" id="hwSmNewModelSelect" autocomplete="off">${this._renderModelOptionsHtml(defaultProvider)}</select>
        </div>
        <input type="text" class="hw-sm-input" id="hwSmNewModelCustom" placeholder="model-id" style="display:none;" autocomplete="off" spellcheck="false">
        <textarea rows="1" class="hw-sm-input hw-sm-key-area" id="hwSmNewKey" placeholder="sk-... / AIza..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>
        <input type="text" class="hw-sm-input" id="hwSmNewUrl" placeholder="Base URL" style="display:none;" autocomplete="off" spellcheck="false">
        <div class="hw-sm-actions">
          <button type="button" class="hw-sm-icon-action" id="hwSmBack" title="Back" aria-label="Back">${Icons.chevronLeft(12)}</button>
          <span style="flex:1;"></span>
          <button type="button" class="hw-sm-icon-action hw-sm-btn-primary" id="hwSmNewSave" title="Save" aria-label="Save">${Icons.check(12)}</button>
        </div>
      </div>
    `;
  }

  _renderImportBody() {
    return `
      <div class="hw-sm-panel">
        <textarea class="hw-sm-textarea" id="hwSmImpText" rows="3" spellcheck="false" placeholder="JSON, curl, or https://...json"></textarea>
        <div class="hw-sm-imp-status" id="hwSmImpStatus"></div>
        <div class="hw-sm-actions">
          <button type="button" class="hw-sm-icon-action" id="hwSmBack" title="Back" aria-label="Back">${Icons.chevronLeft(12)}</button>
          <button type="button" class="hw-sm-icon-action" id="hwSmImpFileBtn" title=".json" aria-label="Choose JSON file">${Icons.fileText(12)}</button>
          <input type="file" id="hwSmImpFile" accept=".json,application/json,text/plain" style="display:none;">
          <span style="flex:1;"></span>
          <button type="button" class="hw-sm-icon-action hw-sm-btn-primary" id="hwSmImpConfirm" title="Import" aria-label="Import">${Icons.download(12)}</button>
        </div>
      </div>
    `;
  }

  _bindEvents(apiConfigs) {
    this.el.querySelector('#hwSmBtnClose')?.addEventListener('click', () => this.close());

    this.el.querySelector('#hwSmBtnAdd')?.addEventListener('click', () => {
      this.mode = this.mode === 'add' ? 'list' : 'add';
      this.listExpanded = false;
      this.render();
    });

    this.el.querySelector('#hwSmBtnImport')?.addEventListener('click', () => {
      this.mode = this.mode === 'import' ? 'list' : 'import';
      this.listExpanded = false;
      this.render();
    });

    this.el.querySelector('#hwSmBack')?.addEventListener('click', () => {
      this.mode = 'list';
      this.render();
    });

    if (this.mode === 'list') {
      this.el.querySelector('#hwSmTrigger')?.addEventListener('click', () => {
        if (apiConfigs.length === 0) return;
        this.listExpanded = !this.listExpanded;
        this.render();
      });

      this.el.querySelectorAll('.hw-sm-row').forEach((row) => {
        const id = row.dataset.id;
        const cfg = apiConfigs.find((c) => c.id === id);
        if (!cfg) return;

        row.querySelector('.hw-sm-check')?.addEventListener('change', async (e) => {
          e.stopPropagation();
          await Storage.saveApiConfig({ ...cfg, isEnabled: e.target.checked });
          this.overlay.drawer?.updateActiveModelBadge();
          await this.render();
        });

        // Clicking a model promotes it to top priority (index 0, enabled) and collapses the list.
        row.querySelector('.hw-sm-pick')?.addEventListener('click', async () => {
          const promoted = { ...cfg, isEnabled: true };
          const reordered = [promoted, ...apiConfigs.filter((c) => c.id !== id)];
          await Storage.set({ apiConfigs: reordered });
          this.listExpanded = false;
          this.overlay.drawer?.updateActiveModelBadge();
          await this.render();
        });

        row.querySelector('.hw-sm-del')?.addEventListener('click', async (e) => {
          e.stopPropagation();
          await Storage.removeApiConfig(id);
          this.overlay.drawer?.updateActiveModelBadge();
          await this.render();
        });
      });

      this.el.querySelector('#hwSmRouting')?.addEventListener('change', async (e) => {
        await Storage.set({ routingStrategy: e.target.value });
        this.overlay.drawer?.updateActiveModelBadge();
      });
      return;
    }

    if (this.mode === 'add') {
      const providerSel = this.el.querySelector('#hwSmNewProvider');
      const modelSel = this.el.querySelector('#hwSmNewModelSelect');
      const modelCustom = this.el.querySelector('#hwSmNewModelCustom');
      const keyIn = this.el.querySelector('#hwSmNewKey');
      const urlIn = this.el.querySelector('#hwSmNewUrl');

      const syncCustomVisibility = () => {
        if (!modelCustom || !modelSel) return;
        const isCustom = modelSel.value === CUSTOM_MODEL_VALUE;
        modelCustom.style.display = isCustom ? 'block' : 'none';
      };

      providerSel?.addEventListener('change', () => {
        const p = DEFAULT_PROVIDERS.find((x) => x.id === providerSel.value);
        if (!p) return;
        if (modelSel) {
          modelSel.innerHTML = this._renderModelOptionsHtml(p);
          if (p.id === 'custom') modelSel.value = CUSTOM_MODEL_VALUE;
        }
        syncCustomVisibility();
        if (urlIn) {
          urlIn.style.display = p.requiresBaseUrl ? 'block' : 'none';
          urlIn.value = p.defaultBaseUrl || '';
        }
        if (keyIn) {
          keyIn.style.display = p.requiresKey === false ? 'none' : 'block';
        }
      });

      modelSel?.addEventListener('change', syncCustomVisibility);

      const doSave = async () => {
        const providerId = providerSel?.value || 'gemini';
        const p = DEFAULT_PROVIDERS.find((x) => x.id === providerId);
        const model = modelSel?.value === CUSTOM_MODEL_VALUE
          ? (modelCustom?.value.trim() || '')
          : (modelSel?.value || p?.models?.[0]?.id || '');
        const apiKey = (keyIn?.value || '').trim();
        const baseUrl = p?.requiresBaseUrl ? (urlIn?.value.trim() || p.defaultBaseUrl || '') : (p?.defaultBaseUrl || '');
        if (!model) {
          modelCustom?.focus();
          return;
        }
        if (p?.requiresKey !== false && !apiKey) {
          keyIn?.focus();
          return;
        }
        await Storage.saveApiConfig({
          id: `cfg_${Date.now()}`,
          provider: providerId,
          name: p?.name || providerId,
          model,
          apiKey,
          baseUrl,
          isEnabled: true,
        });
        this.mode = 'list';
        this.overlay.drawer?.updateActiveModelBadge();
        await this.render();
      };

      // Prevent newlines in the 1-line key textarea; Enter submits directly.
      keyIn?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doSave();
        }
      });

      this.el.querySelector('#hwSmNewSave')?.addEventListener('click', doSave);
      return;
    }

    if (this.mode === 'import') {
      const textEl = this.el.querySelector('#hwSmImpText');
      const statusEl = this.el.querySelector('#hwSmImpStatus');
      const fileEl = this.el.querySelector('#hwSmImpFile');
      const setStatus = (msg) => {
        if (statusEl) statusEl.textContent = msg;
      };

      this.el.querySelector('#hwSmImpFileBtn')?.addEventListener('click', () => fileEl?.click());
      fileEl?.addEventListener('change', async () => {
        const file = fileEl.files?.[0];
        if (!file) return;
        try {
          textEl.value = await file.text();
          setStatus(file.name);
        } catch {
          setStatus('Read error');
        }
      });

      this.el.querySelector('#hwSmImpConfirm')?.addEventListener('click', async () => {
        let raw = (textEl?.value || '').trim();
        if (!raw) {
          textEl?.focus();
          return;
        }
        if (/^https?:\/\/\S+$/i.test(raw)) {
          setStatus('Loading...');
          try {
            const res = await fetch(raw);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            raw = await res.text();
          } catch (err) {
            setStatus(err?.message || 'Fetch error');
            return;
          }
        }
        const { configs, error } = parseImportText(raw);
        if (error || !configs?.length) {
          setStatus(error || 'Invalid format');
          return;
        }
        const existing = (await Storage.getApiConfigs()).apiConfigs || [];
        const seen = new Set(existing.map(configSignature));
        let added = 0;
        for (const cfg of configs) {
          const sig = configSignature(cfg);
          if (seen.has(sig)) continue;
          seen.add(sig);
          await Storage.saveApiConfig(cfg);
          added++;
        }
        this.overlay.drawer?.updateActiveModelBadge();
        if (added === 0) {
          setStatus('All duplicates');
          return;
        }
        this.mode = 'list';
        await this.render();
      });
    }
  }
}
