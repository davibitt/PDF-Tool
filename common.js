/* Utilitários compartilhados (interface, arquivos, rotas). Tudo roda no navegador. */
(function (w) {
  'use strict';

  var MAX_BYTES = 50 * 1024 * 1024;

  /* ---------- DOM ---------- */
  function h(tag, attrs) {
    var e = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === false || v == null) return;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) append(e, arguments[i]);
    return e;
  }
  function append(e, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(e, x); }); return; }
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }

  /* ---------- formatação ---------- */
  function fmt(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' KB';
    return (n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' MB';
  }
  function pct(a, b) { return Math.round((1 - b / a) * 100); }
  function baseName(name) { return name.replace(/\.[^.]+$/, ''); }
  function uniqueName(name, used) {
    if (!used[name]) { used[name] = 1; return name; }
    var m = name.match(/^(.*?)(\.[^.]+)?$/), i = ++used[name], out;
    do { out = m[1] + ' (' + i + ')' + (m[2] || ''); i++; } while (used[out]);
    used[out] = 1;
    return out;
  }

  /* ---------- tipo real do arquivo ---------- */
  async function sniff(file) {
    var b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
    return null;
  }

  /* ---------- URLs temporárias ---------- */
  var urls = [];
  function objUrl(blob) { var u = URL.createObjectURL(blob); urls.push(u); return u; }
  function revokeAll() { urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; }

  function download(blob, name) {
    var u = URL.createObjectURL(blob);
    var a = h('a', { href: u, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
  }
  async function zip(files, name) {
    var z = new JSZip(), used = {};
    files.forEach(function (f) { z.file(uniqueName(f.name, used), f.blob); });
    var blob = await z.generateAsync({ type: 'blob' });
    download(blob, name);
  }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  /* ---------- avisos ---------- */
  function toast(msg, kind) {
    var box = document.getElementById('toasts');
    if (!box) { box = h('div', { id: 'toasts' }); document.body.appendChild(box); }
    var t = h('div', { class: 'toast ' + (kind || '') }, msg);
    box.appendChild(t);
    setTimeout(function () { t.remove(); }, kind === 'err' ? 7000 : 3500);
  }

  /* ---------- ícones ---------- */
  var ICONS = {
    convert: 'M7 7h11l-3-3M17 17H6l3 3',
    compress: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
    resize: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    imgpdf: 'M5 3h9l5 5v13H5zM14 3v5h5M8 17l3-4 2 2 2-3 2 5',
    exif: 'M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6zM9 12l2 2 4-4',
    bg: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2 2M16 16l2 2M18 6l-2 2M8 16l-2 2',
    merge: 'M5 3v4a5 5 0 0 0 5 5h4a5 5 0 0 1 5 5v4M19 3v4a5 5 0 0 1-5 5',
    split: 'M12 3v18M6 8l-4 4 4 4M18 8l4 4-4 4',
    extract: 'M5 3h9l5 5v13H5zM14 3v5h5M12 11v6M9 14l3 3 3-3',
    rotate: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
    number: 'M4 9h16M4 15h16M10 3L8 21M16 3l-2 18'
  };
  function icon(name) {
    return h('span', {
      class: 'ico',
      html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + (ICONS[name] || '') + '"/></svg>'
    });
  }

  /* ---------- área de arrastar e soltar ---------- */
  function dropzone(o) {
    var input = h('input', { type: 'file', accept: o.accept, multiple: !!o.multiple, hidden: true });
    var zone = h('label', { class: 'drop' }, input,
      h('strong', {}, o.label || (o.multiple ? 'Arraste os arquivos aqui ou clique para selecionar' : 'Arraste o arquivo aqui ou clique para selecionar')),
      h('span', { class: 'hint' }, o.hint + ' · até 50 MB por arquivo'));
    function handle(files) {
      if (!o.multiple) files = files.slice(0, 1);
      var ok = [];
      files.forEach(function (f) {
        if (f.size > MAX_BYTES) toast('"' + f.name + '" passa de 50 MB e foi ignorado.', 'err');
        else if (f.size === 0) toast('"' + f.name + '" está vazio.', 'err');
        else ok.push(f);
      });
      if (ok.length) o.onFiles(ok);
    }
    input.addEventListener('change', function () { handle(Array.prototype.slice.call(input.files)); input.value = ''; });
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
    zone.addEventListener('drop', function (e) {
      e.preventDefault(); zone.classList.remove('over');
      handle(Array.prototype.slice.call(e.dataTransfer.files));
    });
    return zone;
  }

  /* ---------- lista de resultados para download ---------- */
  function resultsList(files, zipName) {
    var box = h('div', { class: 'results' });
    files.forEach(function (f) {
      box.appendChild(h('div', { class: 'result' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, f.name), h('div', { class: 'meta' }, fmt(f.blob.size) + (f.info ? ' · ' + f.info : ''))),
        h('button', { class: 'btn', onclick: function () { download(f.blob, f.name); } }, 'Baixar')));
    });
    if (files.length > 1) {
      box.appendChild(h('button', { class: 'btn primary', onclick: function () { zip(files, zipName || 'arquivos.zip'); } }, 'Baixar tudo (ZIP)'));
    }
    return box;
  }

  function move(arr, i, d) {
    var j = i + d;
    if (j < 0 || j >= arr.length) return;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }

  /* ---------- controles de formulário ---------- */
  function field(label, ctrl, extra) {
    return h('div', { class: 'field' }, label ? h('label', {}, label) : null, ctrl, extra);
  }
  function select(opts, val, onchange) {
    var s = h('select', { onchange: onchange });
    opts.forEach(function (o) { s.appendChild(h('option', { value: o[0] }, o[1])); });
    if (val != null) s.value = val;
    return s;
  }
  function slider(min, max, val, unit, onchange) {
    var out = h('span', { class: 'hint' });
    var r = h('input', { type: 'range', min: min, max: max, value: val });
    function upd() { out.textContent = r.value + unit; }
    r.addEventListener('input', function () { upd(); if (onchange) onchange(); });
    upd();
    return { el: h('div', {}, r, ' ', out), get: function () { return +r.value; } };
  }

  /* ---------- aplicativo (rotas por #/ferramenta) ---------- */
  function init(cfg) {
    var app = document.getElementById('app');
    var ctx = null;

    function route() {
      revokeAll();
      if (ctx) ctx.dispose();
      ctx = null;
      app.innerHTML = '';
      window.scrollTo(0, 0);
      var id = location.hash.replace(/^#\/?/, '');
      var tool = cfg.tools.filter(function (t) { return t.id === id; })[0];
      if (!tool) { document.title = cfg.title; home(); } else { document.title = tool.name + ' · ' + cfg.title; mount(tool); }
    }

    var GEM = '<svg viewBox="0 0 120 132" aria-hidden="true"><defs>' +
      '<linearGradient id="gt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4faff"/><stop offset="1" stop-color="#b6d8ff"/></linearGradient>' +
      '<linearGradient id="gl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9cc6fb"/><stop offset="1" stop-color="#5f93ef"/></linearGradient>' +
      '<linearGradient id="gr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6fa9f6"/><stop offset="1" stop-color="#3a63d8"/></linearGradient></defs>' +
      '<polygon points="60,6 110,34 60,62 10,34" fill="url(#gt)"/>' +
      '<polygon points="10,34 60,62 60,124 10,94" fill="url(#gl)" opacity=".92"/>' +
      '<polygon points="110,34 60,62 60,124 110,94" fill="url(#gr)" opacity=".92"/>' +
      '<polygon points="60,62 85,48 85,104 60,118" fill="#fff" opacity=".18"/>' +
      '<polyline points="10,34 60,62 110,34" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.5"/>' +
      '<line x1="60" y1="62" x2="60" y2="124" stroke="#fff" stroke-opacity=".5" stroke-width="1.5"/></svg>';

    function home() {
      app.appendChild(h('header', { class: 'top' },
        h('h1', {}, cfg.title),
        h('p', { class: 'sub' }, cfg.subtitle),
        h('div', { class: 'gem', html: GEM })));
      app.appendChild(h('div', { class: 'sec' }, h('span', { class: 'spark' }, '✦'), 'Ferramentas'));
      var grid = h('div', { class: 'cards' });
      cfg.tools.forEach(function (t) {
        grid.appendChild(h('a', { class: 'card tool', href: '#/' + t.id },
          icon(t.icon), h('div', { class: 'grow' }, h('h2', {}, t.name), h('p', {}, t.desc)), h('span', { class: 'go' }, 'Abrir →')));
      });
      (cfg.soon || []).forEach(function (t) {
        grid.appendChild(h('div', { class: 'card tool soon' },
          icon(t.icon), h('div', { class: 'grow' }, h('h2', {}, t.name, ' ', h('span', { class: 'badge' }, 'Em breve')), h('p', {}, t.desc))));
      });
      app.appendChild(grid);
      app.appendChild(h('div', { class: 'foot' },
        h('span', {}, 'Tudo é processado no seu navegador'),
        h('span', {}, 'Seus arquivos não saem do seu computador')));
    }

    function mount(tool) {
      var jobs = [], cleanups = [];
      var box = h('div', { class: 'toolbox' });
      ctx = {
        newJob: function () { var j = { cancelled: false }; jobs.push(j); return j; },
        onDispose: function (f) { cleanups.push(f); },
        dispose: function () {
          jobs.forEach(function (j) { j.cancelled = true; });
          cleanups.forEach(function (f) { try { f(); } catch (e) {} });
          cleanups = [];
        },
        restart: function () { ctx.dispose(); revokeAll(); box.innerHTML = ''; jobs = []; tool.render(box, ctx); }
      };
      app.appendChild(h('a', { class: 'back', href: '#/' }, '← Todas as ferramentas'));
      app.appendChild(h('div', { class: 'toolhead' }, icon(tool.icon), h('div', {}, h('h1', {}, tool.name), h('p', { class: 'sub' }, tool.desc))));
      app.appendChild(box);
      tool.render(box, ctx);
    }

    window.addEventListener('hashchange', route);
    route();
  }

  w.Common = {
    h: h, fmt: fmt, pct: pct, baseName: baseName, uniqueName: uniqueName, sniff: sniff,
    objUrl: objUrl, download: download, zip: zip, tick: tick, toast: toast, icon: icon,
    field: field, select: select, slider: slider, dropzone: dropzone, resultsList: resultsList, move: move, init: init, MAX_BYTES: MAX_BYTES
  };
})(window);
