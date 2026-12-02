'use strict';
/* Import: choose .md / .txt / .json / .csv files, review a preview (validation, duplicates, errors), then commit.
   Files are read in the browser and sent as text; originals on disk are never touched. Rows become Memory Inbox
   proposals; Markdown/text is kept in inbox/raw for the normal extraction path. */
EXTRA_VIEWS.import = async () => {
  let files = [], preview = null;
  M(h`<h1>Import knowledge <span class="sub">Markdown, text, JSON or CSV. You see a preview first; nothing is saved as a memory without review.</span><a class="btn ghost" href="#/inbox">Back to inbox</a></h1>
    <div class="panel"><div class="row"><input type="file" id="imf" multiple accept=".md,.markdown,.txt,.json,.csv" aria-label="Files to import"><span class="hint">Up to 50 files, 1 MB each.</span></div>
      <details class="exp"><summary><span class="grow"><span class="title">Formats</span></span></summary><div class="body"><div class="dim"><b>Markdown / text</b>: kept as a file in inbox/raw, then processed into proposals by Memory Inbox → Process.<br><b>JSON</b>: an array of objects (or <code>{"memories": [...]}</code>) with <code>title</code>, <code>content</code>, optional <code>type</code>, <code>tags</code>, <code>project</code>.<br><b>CSV</b>: a header row with <code>title</code> and/or <code>content</code>, optional <code>type</code>, <code>tags</code> (separate with ;), <code>project</code>.</div></div></details></div>
    <div id="imp"></div>`);
  const draw = () => {
    if (!preview) { $('#imp').innerHTML = ''; return; }
    const t = preview.totals;
    $('#imp').innerHTML = String(h`<div class="statusrow" style="margin-bottom:var(--s4)"><div><div class="k">Files</div><div class="v">${t.files}</div></div><div><div class="k">Candidate memories</div><div class="v">${t.candidates}</div></div><div><div class="k">Possible duplicates</div><div class="v ${t.duplicates ? 'warn' : ''}">${t.duplicates}</div><div class="s">${t.errors} problem(s)</div></div></div>
      ${preview.items.map((it) => h`<details class="exp" ${it.errors.length ? raw('open') : ''}><summary><span class="grow"><span class="title">${it.name}</span> <span class="sub">${it.format} · ${(it.bytes / 1024).toFixed(1)} KB · ${it.candidates.length} item(s)${it.raw_duplicate ? ' · a file with this name exists; it will not be overwritten' : ''}</span></span>${it.errors.length ? h`<span class="tag err">${it.errors.length} problem(s)</span>` : h`<span class="tag ok">valid</span>`}</summary><div class="body">
        ${it.errors.map((e) => h`<div class="err">${e}</div>`)}
        ${it.candidates.slice(0, 30).map((c) => h`<div class="li"><span class="tag">${c.type}</span><span class="grow">${c.title}${c.in_file_duplicate ? h`<span class="sec warn">repeats an earlier row in this file</span>` : ''}${c.duplicates.length ? h`<span class="sec warn">similar to ${c.duplicates.slice(0, 2).map((d) => h`<a data-neuron="${d.id}">${d.title}</a> (${d.similarity}) `)}</span>` : ''}</span></div>`)}${it.candidates.length > 30 ? h`<div class="hint">…and ${it.candidates.length - 30} more</div>` : ''}</div></details>`)}
      <div class="row" style="margin-top:var(--s4)"><label><input type="checkbox" id="imsk" checked> Skip likely duplicates (≥ 0.8 similar)</label><button class="primary" id="imgo" type="button" ${t.candidates ? '' : 'disabled'}>Import ${t.candidates} item(s)</button></div><div id="imres"></div>`);
    $('#imgo').onclick = act(async () => {
      $('#imgo').disabled = true; $('#imgo').textContent = 'Importing…';
      let r; try { r = await api('/api/import/commit', { method: 'POST', body: { files, skipDuplicates: $('#imsk').checked } }); } catch (e) { $('#imgo').disabled = false; $('#imgo').textContent = 'Import'; throw e; }
      $('#imres').innerHTML = String(h`<div class="notice ok" style="margin-top:var(--s3)"><b>Imported.</b> ${r.proposals} proposal(s) created, ${r.files_written} file(s) kept in inbox/raw, ${r.skipped_duplicates} duplicate(s) skipped${r.errors.length ? `, ${r.errors.length} problem(s) not imported` : ''}. <a href="#/inbox">Review in Memory Inbox</a></div>`);
      toast('Import complete'); $('#imgo').disabled = true; counts.inbox = (counts.inbox || 0) + r.proposals; refreshChrome();
    });
  };
  $('#imf').onchange = act(async (e) => {
    const picked = [...e.target.files]; if (!picked.length) return;
    files = await Promise.all(picked.map(async (f) => ({ name: f.name, text: f.size > 1_000_000 ? '' : await f.text() })));
    preview = await api('/api/import/preview', { method: 'POST', body: { files } }); draw();
  });
};
