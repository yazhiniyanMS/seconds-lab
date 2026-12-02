import { BrainClient, buildProposal, DEFAULT_API } from './lib.js';

async function client() {
  const { key, api } = await chrome.storage.local.get(['key', 'api']);
  if (!key) throw new Error('Set your BrainOS key in the extension options (brain token create browser --write propose).');
  return new BrainClient(key, api || DEFAULT_API);
}
function badge(text, ok) { chrome.action.setBadgeText({ text }); chrome.action.setBadgeBackgroundColor({ color: ok ? '#486F58' : '#A64B47' }); setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500); }

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'save-selection', title: 'Save selection to BrainOS', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'save-link', title: 'Save link to BrainOS', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'save-page', title: 'Save page to BrainOS', contexts: ['page'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    const c = await client();
    const p = info.menuItemId === 'save-link' ? buildProposal({ url: info.linkUrl, title: info.selectionText || info.linkUrl, kind: 'link' })
      : buildProposal({ url: tab.url, title: tab.title, selection: info.selectionText });
    await c.propose(p);
    badge('✓', true);
  } catch (e) { console.warn('BrainOS:', e.message); badge('!', false); }
});
