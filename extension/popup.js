import { BrainClient, buildProposal, DEFAULT_API } from './lib.js';
const $ = (s) => document.querySelector(s);
const msg = (t, err) => { $('#msg').textContent = t; $('#msg').className = err ? 'err' : 'dim'; };
let tab;
(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('#page').textContent = tab?.title || tab?.url || '';
})();
async function client() {
  const { key, api } = await chrome.storage.local.get(['key', 'api']);
  if (!key) throw new Error('Add your key in Options (brain token create browser --write propose).');
  return new BrainClient(key, api || DEFAULT_API);
}
async function selection() {
  try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()) }); return r?.result || ''; } catch { return ''; } // activeTab: only the tab you opened this on
}
$('#save').onclick = async () => {
  try {
    const sel = await selection();
    await (await client()).propose(buildProposal({ url: tab.url, title: tab.title, selection: sel, note: $('#note').value }));
    msg('Saved. Review it in the BrainOS Memory Inbox.'); $('#note').value = '';
  } catch (e) { msg(e.message, true); }
};
$('#search').onclick = async () => {
  const q = $('#note').value.trim() || tab?.title || ''; $('#results').replaceChildren();
  try {
    const r = await (await client()).search(q);
    for (const h of r.results ?? []) { const li = document.createElement('li'); li.textContent = h.title; const d = document.createElement('div'); d.className = 'dim'; d.textContent = [h.type || h.kind, h.project].filter(Boolean).join(' · '); li.append(d); $('#results').append(li); }
    msg(`${(r.results ?? []).length} result(s)`);
  } catch (e) { msg(e.message, true); }
};
$('#opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
