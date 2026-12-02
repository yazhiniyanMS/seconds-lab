import { BrainClient, DEFAULT_API } from './lib.js';
const $ = (s) => document.querySelector(s);
chrome.storage.local.get(['key', 'api']).then(({ key, api }) => { $('#key').value = key || ''; $('#api').value = api || ''; });
$('#save').onclick = async () => {
  const api = $('#api').value.trim() || DEFAULT_API, key = $('#key').value.trim();
  try { const me = await new BrainClient(key, api).whoami(); await chrome.storage.local.set({ key, api }); $('#msg').textContent = `Connected as ${me.agent} (write: ${me.capability.write}).`; }
  catch (e) { $('#msg').textContent = `Could not connect: ${e.message}`; }
};
