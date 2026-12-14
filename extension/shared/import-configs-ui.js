// Import-API-keys dialog shared by Options, the in-page overlay modal and the
// sidepanel modal. Inline styles + CSS-variable fallbacks only, so it renders
// the same inside a Shadow DOM as on the Options page.

import { Storage } from './storage.js';
import { parseImportText, configSignature } from './import-configs.js';

const fmt = (str, vars) =>
  Object.entries(vars).reduce((out, [k, v]) => out.replace(`{${k}}`, v), str);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const V = {
  bg: 'var(--hw-bg-primary, var(--bg-primary, #fff))',
  bg2: 'var(--hw-bg-secondary, var(--bg-secondary, #f8fafc))',
  text: 'var(--hw-text-main, var(--text-main, #0f172a))',
  muted: 'var(--hw-text-muted, var(--text-muted, #64748b))',
  border: 'var(--hw-border-color, var(--border-color, #cbd5e1))',
  accent: 'var(--hw-accent, var(--accent, #2563eb))',
};
export const IMPORT_SAMPLE = JSON.stringify([
  { provider: 'custom', label: 'My gateway', baseUrl: 'https://apivn.vn/v1', apiKey: 'sk-...', model: 'claude-opus-4-8' },
  { provider: 'gemini', apiKey: 'AIza...', model: 'gemini-3.8-flash' },
  { provider: 'claude', apiKey: 'sk-ant-...' },
], null, 2);
export const IMPORT_CURL_SAMPLE = `curl https://apivn.vn/v1/chat/completions \\
  -H "Authorization: Bearer sk-..." \\
  -H "Content-Type: application/json" \\
  -d '{"model": "claude-opus-4-8", "messages": [{"role": "user", "content": "Hello"}]}'`;
const FIELD = `box-sizing:border-box;padding:8px 10px;border:1px solid ${V.border};border-radius:8px;background:${V.bg2};color:${V.text};font-size:12.5px;`;
const BTN = `padding:7px 12px;border:1px solid ${V.border};border-radius:8px;background:${V.bg2};color:${V.text};font-size:12.5px;cursor:pointer;`;

/**
 * @param {object} opts
 * @param {object} opts.dict        i18n dictionary (general or options block)
 * @param {Element} [opts.mount]    where to attach (Shadow root element for overlay/sidepanel)
 * @param {(saved: object[]) => void} [opts.onImported]  called with the newly saved configs
 */
export function openImportConfigsDialog({ dict: d = {}, mount = document.body, onImported } = {}) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;';

  const TAB = (on) => `${BTN}flex:1;${on ? `background:${V.accent};border-color:${V.accent};color:#fff;font-weight:600;` : ''}`;
  const NOTE = `display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid ${V.border};border-radius:8px;background:${V.bg2};`;
  const PRE = `margin:0;padding:8px;border-radius:6px;background:${V.bg};border:1px solid ${V.border};font-size:11.5px;overflow:auto;max-height:150px;white-space:pre;`;
  const LABEL = `font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${V.muted};`;
  const DESC = `font-size:12px;color:${V.muted};line-height:1.5;`;

  // Description + sample shown under every source tab so the expected input is always visible.
  const formatBlock = (descText, withUseSample, withCurl = false) => `
    <div style="${NOTE}">
      <div style="${LABEL}">${esc(d.importFormatLabel || 'Expected format')}</div>
      <div style="${DESC}">${esc(descText)}</div>
      <pre style="${PRE}">${esc(IMPORT_SAMPLE)}</pre>
      <div style="display:flex;gap:8px;">
        <button type="button" class="imp-copy-sample" style="${BTN}">${esc(d.importCopySample || 'Copy sample')}</button>
        ${withUseSample ? `<button type="button" class="imp-use-sample" style="${BTN}">${esc(d.importUseSample || 'Use sample')}</button>` : ''}
      </div>
      ${withCurl ? `
      <div style="${LABEL}margin-top:4px;">curl</div>
      <pre style="${PRE}">${esc(IMPORT_CURL_SAMPLE)}</pre>
      <div style="display:flex;gap:8px;">
        <button type="button" class="imp-copy-curl" style="${BTN}">${esc(d.importCopySample || 'Copy sample')}</button>
        <button type="button" class="imp-use-curl" style="${BTN}">${esc(d.importUseSample || 'Use sample')}</button>
      </div>` : ''}
    </div>`;

  overlay.innerHTML = `
    <div style="width:100%;max-width:520px;max-height:90vh;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:12px;background:${V.bg};color:${V.text};border:1px solid ${V.border};box-shadow:0 20px 50px rgba(0,0,0,.3);">
      <div style="display:flex;align-items:center;gap:8px;">
        <div style="font-size:15px;font-weight:700;">${esc(d.importModalTitle || 'Import API keys')}</div>
        <button type="button" class="imp-info-btn" title="${esc(d.importInfoTitle || 'JSON format')}" aria-label="${esc(d.importInfoTitle || 'JSON format')}"
          style="width:22px;height:22px;padding:0;border-radius:50%;border:1px solid ${V.border};background:${V.bg2};color:${V.muted};font-size:12px;font-weight:700;font-style:italic;cursor:pointer;line-height:1;">i</button>
      </div>

      <div class="imp-info" style="${NOTE}display:none;">
        <div style="${LABEL}">${esc(d.importInfoTitle || 'JSON format')}</div>
        <div style="${DESC}">${esc(d.importInfoDesc || '')}</div>
      </div>

      <div style="display:flex;gap:6px;">
        <button type="button" class="imp-tab" data-tab="paste" style="${TAB(true)}">${esc(d.importTabPaste || 'JSON / curl')}</button>
        <button type="button" class="imp-tab" data-tab="file" style="${TAB(false)}">${esc(d.importTabFile || 'File')}</button>
        <button type="button" class="imp-tab" data-tab="url" style="${TAB(false)}">${esc(d.importTabUrl || 'Link')}</button>
      </div>

      <div class="imp-pane" data-pane="paste" style="display:flex;flex-direction:column;gap:10px;">
        <textarea class="imp-text" rows="7" spellcheck="false" style="${FIELD}width:100%;font-family:monospace;font-size:12px;resize:vertical;"
          placeholder='curl https://example.com/v1/chat/completions -H "Authorization: Bearer sk-..." -d &apos;{"model":"model-name"}&apos;'></textarea>
        ${formatBlock(d.importPasteDesc || 'Paste JSON like the sample below, or a curl example from your provider docs (URL, Bearer key and model are picked up automatically).', true, true)}
      </div>

      <div class="imp-pane" data-pane="file" style="display:none;flex-direction:column;gap:10px;">
        <div style="display:flex;gap:10px;align-items:center;">
          <button type="button" class="imp-file-btn" style="${BTN}">${esc(d.importFileBtn || 'Choose .json file')}</button>
          <span class="imp-file-name" style="font-size:12px;color:${V.muted};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
          <input type="file" class="imp-file" accept=".json,application/json,text/plain" style="display:none;">
        </div>
        ${formatBlock(d.importFileDesc || 'The file must contain JSON text: an array of key objects like the sample below.', false)}
      </div>

      <div class="imp-pane" data-pane="url" style="display:none;flex-direction:column;gap:10px;">
        <div style="display:flex;gap:8px;">
          <input type="url" class="imp-url" style="${FIELD}flex:1;min-width:160px;" placeholder="${esc(d.importUrlPlaceholder || 'https://example.com/keys.json')}">
          <button type="button" class="imp-url-load" style="${BTN}">${esc(d.importUrlLoad || 'Load from link')}</button>
        </div>
        ${formatBlock(d.importUrlDesc || 'The link must return raw JSON text (not an HTML page) and allow cross-origin requests, e.g. a raw GitHub file or Gist. Same structure as the sample below.', false)}
      </div>

      <div class="imp-status" style="font-size:12.5px;min-height:18px;"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="imp-cancel" style="${BTN}">${esc(d.importCancel || 'Cancel')}</button>
        <button type="button" class="imp-confirm" style="${BTN}background:${V.accent};border-color:${V.accent};color:#fff;font-weight:600;">${esc(d.importConfirm || 'Import')}</button>
      </div>
    </div>`;
  mount.appendChild(overlay);

  const $ = (sel) => overlay.querySelector(sel);
  const textEl = $('.imp-text');
  const statusEl = $('.imp-status');
  const setStatus = (msg, ok = false) => {
    statusEl.style.color = ok ? '#16a34a' : '#ef4444';
    statusEl.textContent = msg;
  };
  const close = () => overlay.remove();

  // What "Import" reads: the textarea on the first tab, the loaded text on File / Link.
  let activeTab = 'paste';
  let loadedText = '';
  const currentText = () => (activeTab === 'paste' ? textEl.value : loadedText);

  // Keep keystrokes inside the dialog — page/overlay hotkeys must not see them.
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  $('.imp-cancel').onclick = close;

  const infoEl = $('.imp-info');
  $('.imp-info-btn').onclick = () => {
    infoEl.style.display = infoEl.style.display === 'none' ? 'flex' : 'none';
  };

  overlay.querySelectorAll('.imp-copy-sample').forEach((btn) => {
    btn.onclick = async () => {
      try { await navigator.clipboard.writeText(IMPORT_SAMPLE); } catch { /* clipboard may be blocked */ }
      const label = btn.textContent;
      btn.textContent = d.importCopied || 'Copied!';
      setTimeout(() => { btn.textContent = label; }, 1200);
    };
  });
  const copyCurl = $('.imp-copy-curl');
  if (copyCurl) {
    copyCurl.onclick = async () => {
      try { await navigator.clipboard.writeText(IMPORT_CURL_SAMPLE); } catch { /* clipboard may be blocked */ }
      const label = copyCurl.textContent;
      copyCurl.textContent = d.importCopied || 'Copied!';
      setTimeout(() => { copyCurl.textContent = label; }, 1200);
    };
  }
  const useCurl = $('.imp-use-curl');
  if (useCurl) useCurl.onclick = () => { textEl.value = IMPORT_CURL_SAMPLE; setStatus(''); };
  const useSample = $('.imp-use-sample');
  if (useSample) useSample.onclick = () => { textEl.value = IMPORT_SAMPLE; setStatus(''); };

  overlay.querySelectorAll('.imp-tab').forEach((tab) => {
    tab.onclick = () => {
      activeTab = tab.dataset.tab;
      loadedText = '';
      setStatus('');
      overlay.querySelectorAll('.imp-tab').forEach((t) => { t.style.cssText = TAB(t === tab); });
      overlay.querySelectorAll('.imp-pane').forEach((p) => {
        p.style.display = p.dataset.pane === activeTab ? 'flex' : 'none';
      });
    };
  });

  // Validate right after loading so the user sees what was found before importing.
  const acceptLoaded = (text, name) => {
    loadedText = text;
    const { configs, error } = parseImportText(text);
    if (error) return setStatus(d.importErrorParse || 'Could not read any API key from this content.');
    setStatus(fmt(d.importLoaded || '{name}: found {count} key(s), ready to import.', { name, count: configs.length }), true);
  };

  $('.imp-file-btn').onclick = () => $('.imp-file').click();
  $('.imp-file').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('.imp-file-name').textContent = file.name;
    acceptLoaded(await file.text(), file.name);
  };

  $('.imp-url-load').onclick = async () => {
    const url = $('.imp-url').value.trim();
    if (!url) return;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      acceptLoaded(await res.text(), (() => { try { return new URL(url).host; } catch { return url; } })());
    } catch (err) {
      loadedText = '';
      setStatus(fmt(d.importErrorFetch || 'Could not load the link: {error}', { error: err.message }));
    }
  };

  $('.imp-confirm').onclick = async () => {
    const { configs, error } = parseImportText(currentText());
    if (error === 'empty') return setStatus(d.importErrorEmpty || 'Nothing to import yet.');
    if (error) return setStatus(d.importErrorParse || 'Could not read any API key from this content.');

    const { apiConfigs = [] } = await Storage.getApiConfigs();
    const seen = new Set(apiConfigs.map(configSignature));
    const saved = [];
    let skipped = 0;
    for (const cfg of configs) {
      const sig = configSignature(cfg);
      if (seen.has(sig)) { skipped++; continue; }
      seen.add(sig);
      const full = { ...cfg, id: `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` };
      await Storage.saveApiConfig(full);
      saved.push(full);
    }
    setStatus(fmt(d.importResult || 'Imported {added}, skipped {skipped} duplicate(s).', { added: saved.length, skipped }), true);
    if (saved.length) onImported?.(saved);
    setTimeout(close, 1200);
  };

  textEl.focus();
}
