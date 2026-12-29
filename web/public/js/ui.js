// Small DOM helpers. Text is always set as text, never as HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    // Custom properties such as --hours can only be set by name.
    else if (k === 'style') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, x) : el.style[p] = x;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

export const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export async function api(path, { method = 'GET', body, query } = {}) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v)) : '';
  let res;
  try {
    res = await fetch(`/api/${path}${qs}`, {
      method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
  } catch { throw new Error('The server could not be reached. Check your connection.'); }
  const data = await res.json().catch(() => ({ error: 'The server sent an unreadable answer.' }));
  if (!res.ok) throw Object.assign(new Error(data.error || 'The request failed.'), { status: res.status });
  return data;
}

export function toast(message, bad = false) {
  const el = h('div', { class: bad ? 'toast bad' : 'toast' }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 6000 : 3500);
}

// A dialog with a form. `fields` describe the inputs; `submit` receives their values.
export function formDialog({ title, note, fields, action = 'Save', submit }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const inputs = fields.map(f => {
    const input = f.options
      ? h('select', { name: f.name, required: f.required !== false }, f.options.map(([v, label]) => h('option', { value: v }, label)))
      : f.type === 'textarea' ? h('textarea', { name: f.name, rows: 7, required: f.required !== false, placeholder: f.placeholder })
        : h('input', { name: f.name, type: f.type || 'text', required: f.required !== false, placeholder: f.placeholder, min: f.min, max: f.max, step: f.step, minLength: f.minLength, autocomplete: f.autocomplete || 'off' });
    if (f.value !== undefined && f.value !== null) input.value = f.value;
    return h('label', { class: 'field', 'data-field': f.name }, h('span', null, f.label), input, f.hint && h('small', null, f.hint));
  });
  const button = h('button', { class: 'btn primary', type: 'submit' }, action);
  const form = h('form', {
    onsubmit: async e => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        await submit(Object.fromEntries(new FormData(form)), form);
        dialog.close();
      } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    },
  }, h('h2', null, title), note && h('p', { class: 'muted' }, note), inputs, error,
  h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel'), button));
  const dialog = h('dialog', { onclose: () => dialog.remove() }, form);
  document.body.append(dialog);
  dialog.showModal();
  return form;
}

export function confirmDialog(title, note, action, run) {
  formDialog({ title, note, fields: [], action, submit: run });
}

export function csv(filename, rows) {
  // A leading = + - @ would be run as a formula by spreadsheet programs.
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const url = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseCsv(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); rows.push([]); cell = ''; }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter(r => r.some(v => v.trim()));
}

// Numbers count up once; with reduced motion they appear at once.
export function count(value, decimals = 0) {
  const el = h('span', { class: 'num' }, Number(value).toFixed(decimals));
  if (reduced.matches || !value) return el;
  const start = performance.now();
  el.textContent = (0).toFixed(decimals);
  const step = now => {
    const k = Math.min(1, (now - start) / 700);
    el.textContent = (value * (1 - (1 - k) ** 3)).toFixed(decimals);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return el;
}

export const head = (title, note, ...actions) => h('div', { class: 'page-head' },
  h('div', null, h('h1', null, title), note && h('p', null, note)), h('div', { class: 'actions' }, actions));
export const button = (label, onclick, kind = '') => h('button', { class: `btn ${kind}`, type: 'button', onclick }, label);
export const empty = (message, ...actions) => h('div', { class: 'empty' }, h('p', null, message), h('div', { class: 'actions' }, actions));
export const tag = (text, kind = '') => h('span', { class: `tag ${kind}` }, text);
export function table(columns, rows, none) {
  if (!rows.length) return empty(none);
  return h('div', { class: 'scroll' }, h('table', null,
    h('thead', null, h('tr', null, columns.map(([label]) => h('th', { scope: 'col' }, label)))),
    h('tbody', null, rows.map((row, i) => h('tr', { style: { '--i': Math.min(i, 14) } }, columns.map(([label, cell]) => h('td', { 'data-label': label }, cell(row))))))));
}
export const section = (title, ...children) => h('section', null, title && h('h2', null, title), children);
export const select = (label, options, value, onchange) => {
  const el = h('select', { 'aria-label': label, onchange: () => onchange(el.value) }, options.map(([v, text]) => h('option', { value: v }, text)));
  el.value = value;
  return el;
};
export const day = v => new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const when = v => new Date(v).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const attempt = async run => { try { await run(); } catch (e) { toast(e.message, true); } };
