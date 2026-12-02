'use strict';
/* Shared form dialog. ui.form({ title, fields, submit, ok }) → resolves with the saved result, or null if cancelled.
   - Validates required fields before calling submit().
   - If submit() throws (validation or server error) the dialog stays open, shows the message, and keeps everything the
     user typed: a failed save never loses input.
   field: { name, label, type: text|textarea|date|number|select|tags|checkbox, required, value, options:[[value,label]], hint, placeholder, rows } */
ui.form = ({ title, fields, submit, ok = 'Save', intro = '', wide = false }) => new Promise((resolve) => {
  const d = document.createElement('dialog'); d.className = 'dlg formdlg' + (wide ? ' wide' : '');
  const ctl = (f) => {
    const id = 'ff-' + f.name, v = f.value ?? '';
    const common = `id="${id}" name="${f.name}" ${f.required ? 'required aria-required="true"' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}`;
    if (f.type === 'textarea') return `<textarea ${common} rows="${f.rows || 5}" style="font-family:var(--sans);font-size:13px">${esc(v)}</textarea>`;
    if (f.type === 'select') return `<select ${common}>${(f.options || []).map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
    if (f.type === 'checkbox') return `<label class="chk"><input type="checkbox" ${common} ${v ? 'checked' : ''}> ${esc(f.hint || '')}</label>`;
    return `<input ${common} type="${f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : f.type === 'password' ? 'password' : 'text'}" ${f.type === 'password' ? 'autocomplete="new-password"' : ''} value="${esc(Array.isArray(v) ? v.join(', ') : v)}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.step ? `step="${f.step}"` : ''}>`;
  };
  d.innerHTML = String(h`<form method="dialog" novalidate><h3>${title}</h3>${intro ? h`<p class="dim">${intro}</p>` : ''}<div class="stack">${fields.map((f) => raw(`<div class="f"><label for="ff-${f.name}">${esc(f.label)}${f.required ? ' <span class="faint">(required)</span>' : ''}</label>${ctl(f)}${f.hint && f.type !== 'checkbox' ? `<span class="hint">${esc(f.hint)}</span>` : ''}<span class="field-err" id="fe-${f.name}" role="alert"></span></div>`))}</div>
    <div class="field-err" id="fe-form" role="alert"></div><div class="acts"><button type="button" id="ff-cancel">Cancel</button><button class="primary" id="ff-ok" type="submit">${ok}</button></div></form>`);
  document.body.append(d);
  const val = () => Object.fromEntries(fields.map((f) => { const el = d.querySelector('#ff-' + f.name); return [f.name, f.type === 'checkbox' ? el.checked : f.type === 'tags' ? el.value.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean) : f.type === 'number' ? (el.value === '' ? undefined : Number(el.value)) : el.value.trim()]; }));
  const close = (r) => { d.close(); d.remove(); resolve(r); };
  d.querySelector('#ff-cancel').onclick = () => close(null);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
  d.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); d.querySelector('form').requestSubmit(); } });
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault(); const v = val(); let bad = false;
    d.querySelectorAll('.field-err').forEach((x) => (x.textContent = ''));
    for (const f of fields) if (f.required && (v[f.name] === '' || v[f.name] === undefined || (Array.isArray(v[f.name]) && !v[f.name].length))) { d.querySelector('#fe-' + f.name).textContent = `${f.label} is required.`; if (!bad) d.querySelector('#ff-' + f.name).focus(); bad = true; }
    if (bad) return;
    const btn = d.querySelector('#ff-ok'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Saving…';
    try { const r = await submit(v); close(r ?? true); }
    catch (ex) { d.querySelector('#fe-form').textContent = ex.message; btn.disabled = false; btn.textContent = label; }
  };
  d.showModal(); d.querySelector('input:not([type=checkbox]),textarea,select')?.focus();
});
