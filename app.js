/* Kit PDF — tudo roda localmente no navegador */
(function () {
  'use strict';
  var C = Common, h = C.h, fmt = C.fmt;
  var PDFDocument = PDFLib.PDFDocument, PDFName = PDFLib.PDFName, PDFRawStream = PDFLib.PDFRawStream;
  var MAX_THUMBS = 150, THUMB = 96;
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  /* ---------- abrir PDF ---------- */
  async function loadPdf(file) {
    if ((await C.sniff(file)) !== 'pdf') throw new Error('"' + file.name + '" não é um PDF válido.');
    var bytes = new Uint8Array(await file.arrayBuffer()), doc;
    try { doc = await PDFDocument.load(bytes); }
    catch (e) {
      if (/encrypt/i.test(e.message || '')) throw new Error('"' + file.name + '" está protegido por senha. Remova a proteção e tente de novo.');
      throw new Error('Não foi possível abrir "' + file.name + '". O arquivo pode estar corrompido.');
    }
    return { file: file, bytes: bytes, doc: doc, count: doc.getPageCount(), name: file.name };
  }
  async function openViewer(info, ctx) {
    var p = pdfjsLib.getDocument({ data: info.bytes.slice() });
    var pdf = await p.promise;
    ctx.onDispose(function () { try { pdf.destroy(); } catch (e) {} });
    return pdf;
  }
  async function renderPage(pdf, n, maxSide, maxWidth) {
    var pg = await pdf.getPage(n), vp = pg.getViewport({ scale: 1 });
    var s = maxWidth ? maxWidth / vp.width : maxSide / Math.max(vp.width, vp.height);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var v = pg.getViewport({ scale: s * dpr });
    var c = document.createElement('canvas');
    c.width = Math.round(v.width); c.height = Math.round(v.height);
    c.style.width = Math.round(vp.width * s) + 'px'; c.style.height = Math.round(vp.height * s) + 'px';
    await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    return { canvas: c, w: vp.width, h: vp.height };
  }

  /* ---------- intervalos de páginas ---------- */
  function parseGroups(str, max) {
    var parts = str.split(/[,;\s]+/).filter(Boolean);
    if (!parts.length) throw new Error('Informe as páginas (ex.: 1-3, 5, 8-10).');
    return parts.map(function (p) {
      var m = p.match(/^(\d+)(?:[-–—](\d+))?$/);
      if (!m) throw new Error('Intervalo inválido: "' + p + '". Use o formato 1-3, 5, 8-10.');
      var a = +m[1], b = m[2] ? +m[2] : a;
      var bad = (a < 1 || a > max) ? a : ((b < 1 || b > max) ? b : null);
      if (bad !== null) throw new Error('A página ' + bad + ' não existe: o documento tem ' + max + ' página(s).');
      var pages = [], i;
      if (a <= b) for (i = a; i <= b; i++) pages.push(i); else for (i = a; i >= b; i--) pages.push(i);
      return { label: a === b ? String(a) : a + '-' + b, pages: pages };
    });
  }
  function parseRanges(str, max) {
    return parseGroups(str, max).reduce(function (acc, g) { return acc.concat(g.pages); }, []);
  }
  function formatRanges(list) {
    var out = [], i = 0;
    while (i < list.length) {
      var j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      out.push(j > i ? list[i] + '-' + list[j] : String(list[i]));
      i = j + 1;
    }
    return out.join(', ');
  }

  /* ---------- peças de interface ---------- */
  function fileBar(info, ctx) {
    return h('div', { class: 'panel actions' },
      h('div', { class: 'grow' }, h('div', { class: 'name', style: 'font-weight:600;overflow-wrap:anywhere' }, info.name),
        h('div', { class: 'meta hint' }, info.count + ' página(s) · ' + fmt(info.file.size))),
      h('button', { class: 'btn', onclick: ctx.restart }, 'Trocar arquivo / Reiniciar'));
  }
  function singleTool(build) {
    return function (box, ctx) {
      var holder = h('div', { class: 'toolbox' });
      var drop = C.dropzone({ accept: 'application/pdf,.pdf', multiple: false, hint: 'Arquivo PDF', onFiles: async function (files) {
        try {
          var info = await loadPdf(files[0]);
          drop.remove();
          holder.appendChild(fileBar(info, ctx));
          await build(holder, ctx, info);
        } catch (e) { C.toast(e.message, 'err'); }
      } });
      box.append(drop, holder);
    };
  }
  async function guarded(ctx, btn, status, fn, cancelBtn) {
    var job = ctx.newJob();
    btn.disabled = true; status.className = 'status'; status.textContent = 'Processando…';
    if (cancelBtn) { cancelBtn.hidden = false; cancelBtn.onclick = function () { job.cancelled = true; }; }
    await C.tick();
    try { await fn(job); }
    catch (e) { status.textContent = e.message || 'Erro ao processar.'; status.className = 'status err'; }
    btn.disabled = false;
    if (cancelBtn) cancelBtn.hidden = true;
  }
  function saveBlob(doc) {
    return doc.save().then(function (b) { return new Blob([b], { type: 'application/pdf' }); });
  }

  /* seletor de páginas com miniaturas */
  function pagePicker(info, ctx, o) {
    var sel = [], locked = false, saved = [], cells = [], canvases = [];
    var grid = h('div', { class: 'pages' });
    for (var i = 1; i <= info.count; i++) (function (n) {
      var cell = h('div', { class: 'pg', onclick: function () { toggle(n); } },
        h('div', { class: 'box' }), h('div', { class: 'lab' }, String(n)));
      cells[n] = cell; grid.appendChild(cell);
    })(i);

    function toggle(n) {
      if (locked) return;
      var k = sel.indexOf(n);
      if (k < 0) sel.push(n); else sel.splice(k, 1);
      paint(); if (o.onChange) o.onChange(sel.slice());
    }
    function paint() {
      for (var n = 1; n <= info.count; n++) {
        var k = sel.indexOf(n), on = k >= 0;
        cells[n].classList.toggle('sel', on);
        cells[n].querySelector('.lab').textContent = n + (on && o.showOrder ? ' (#' + (k + 1) + ')' : '');
        var c = canvases[n];
        if (c) c.style.transform = on && o.angle ? 'rotate(' + o.angle() + 'deg)' : '';
      }
    }
    async function thumbs() {
      var pdf = await openViewer(info, ctx), job = ctx.newJob();
      for (var n = 1; n <= Math.min(info.count, MAX_THUMBS); n++) {
        if (job.cancelled) return;
        try {
          var r = await renderPage(pdf, n, THUMB);
          cells[n].querySelector('.box').appendChild(r.canvas);
          canvases[n] = r.canvas;
        } catch (e) { /* miniatura indisponível; a página continua selecionável */ }
        if (sel.indexOf(n) >= 0) paint();
      }
    }
    thumbs();
    var el = h('div', {}, grid, info.count > MAX_THUMBS ? h('div', { class: 'note' }, 'Miniaturas mostradas para as primeiras ' + MAX_THUMBS + ' páginas. As demais continuam selecionáveis pelo campo de texto.') : null);
    return {
      el: el,
      get: function () { return locked ? Array.apply(null, { length: info.count }).map(function (_, k) { return k + 1; }) : sel.slice(); },
      set: function (list) { sel = list.filter(function (n) { return n >= 1 && n <= info.count; }); paint(); },
      lock: function (on) {
        if (on === locked) return;
        if (on) { saved = sel.slice(); sel = Array.apply(null, { length: info.count }).map(function (_, k) { return k + 1; }); }
        else sel = saved;
        locked = on; grid.style.opacity = on ? '.75' : ''; paint();
      },
      repaint: paint
    };
  }
  function rangeInput(info, picker, onUserChange) {
    var inp = h('input', { type: 'text', placeholder: 'Ex.: 1-3, 5, 8-10', autocomplete: 'off' });
    inp.addEventListener('input', function () {
      try { picker.set(inp.value.trim() ? parseRanges(inp.value, info.count) : []); inp.style.outline = ''; }
      catch (e) { inp.style.outline = '2px solid var(--err)'; }
      if (onUserChange) onUserChange();
    });
    return { el: inp, sync: function (list) { inp.value = formatRanges(list); inp.style.outline = ''; } };
  }
  function statusRow(btn, extra) {
    var status = h('span', { class: 'status' });
    return { status: status, el: h('div', { class: 'actions' }, btn, extra || null, status) };
  }

  /* ---------- 2.1 Juntar ---------- */
  function merge(box, ctx) {
    var docs = [];
    var list = h('div', { class: 'rows' }), out = h('div');
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Juntar PDFs');
    var st = statusRow(btn, h('button', { class: 'btn', onclick: ctx.restart }, 'Reiniciar'));
    box.append(
      C.dropzone({ accept: 'application/pdf,.pdf', multiple: true, hint: 'Arquivos PDF', onFiles: add }),
      list,
      h('div', { class: 'note' }, 'Marcadores e campos de formulário dos arquivos originais não são mantidos no PDF unido.'),
      st.el, out);

    async function add(files) {
      for (var i = 0; i < files.length; i++) {
        try { docs.push(await loadPdf(files[i])); } catch (e) { C.toast(e.message, 'err'); }
      }
      render();
    }
    function render() {
      list.innerHTML = '';
      docs.forEach(function (d, i) {
        list.appendChild(h('div', { class: 'row' },
          h('span', { class: 'num' }, i + 1),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, d.name), h('div', { class: 'meta' }, d.count + ' página(s) · ' + fmt(d.file.size))),
          h('div', { class: 'rowact' },
            h('button', { class: 'btn sm', disabled: i === 0, 'aria-label': 'Subir', onclick: function () { C.move(docs, i, -1); render(); } }, '↑'),
            h('button', { class: 'btn sm', disabled: i === docs.length - 1, 'aria-label': 'Descer', onclick: function () { C.move(docs, i, 1); render(); } }, '↓'),
            h('button', { class: 'btn sm', onclick: function () { docs.splice(i, 1); render(); } }, 'Remover'))));
      });
    }
    function run() {
      if (docs.length < 2) { C.toast('Adicione pelo menos dois PDFs.', 'err'); return; }
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function () {
        var o = await PDFDocument.create(), total = 0;
        for (var i = 0; i < docs.length; i++) {
          var pages = await o.copyPages(docs[i].doc, docs[i].doc.getPageIndices());
          pages.forEach(function (p) { o.addPage(p); });
          total += pages.length;
          await C.tick();
        }
        var blob = await saveBlob(o);
        out.appendChild(C.resultsList([{ name: 'unido.pdf', blob: blob, info: total + ' página(s)' }]));
        st.status.textContent = 'PDF gerado.'; st.status.className = 'status ok';
      });
    }
  }

  /* ---------- 2.2 Dividir ---------- */
  var split = singleTool(async function (box, ctx, info) {
    var mode = 'ranges', out = h('div'), viewer = null, token = 0;
    var inp = h('input', { type: 'text', placeholder: 'Ex.: 1-5, 8-10', autocomplete: 'off' });
    var fieldR = C.field('Intervalos (cada um vira um arquivo)', inp);
    var radios = h('div', { class: 'radios' });
    [['ranges', 'Por intervalos / páginas'], ['each', 'Uma página por arquivo']].forEach(function (m) {
      radios.appendChild(h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'smode', checked: m[0] === 'ranges', onchange: function () { mode = m[0]; fieldR.hidden = mode !== 'ranges'; } }), m[1]));
    });
    var fixS = h('input', { type: 'text', placeholder: 'Ex.: 1-3 (capa e apresentação)', autocomplete: 'off', oninput: preview });
    var fixE = h('input', { type: 'text', placeholder: 'Ex.: 500 (quarta capa)', autocomplete: 'off', oninput: preview });
    var strip = h('div', { class: 'strip' }), fixMsg = h('div', { class: 'note' });
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Dividir');
    var st = statusRow(btn);
    box.append(
      h('div', { class: 'panel' }, radios, h('div', { style: 'margin-top:12px' }, fieldR),
        h('div', { class: 'note' }, 'O documento tem ' + info.count + ' página(s). Ex.: "1-5, 8-10" gera dois arquivos; "3" gera um arquivo só com a página 3.')),
      h('div', { class: 'panel' }, h('h3', {}, 'Páginas fixas (opcional)'),
        h('div', { class: 'fields' }, C.field('No início de todos os arquivos', fixS), C.field('No fim de todos os arquivos', fixE)),
        h('div', { class: 'note' }, 'Cada arquivo gerado fica assim: páginas do início → páginas do intervalo → páginas do fim. Informe o número das páginas fixas deste PDF (capa, apresentação da empresa, quarta capa…). Se uma página fixa estiver dentro de um intervalo, ela é retirada dele automaticamente, para não repetir.'),
        strip, fixMsg),
      st.el, out);

    function fixed(val) {
      if (!val.trim()) return [];
      var seen = {};
      return parseRanges(val, info.count).filter(function (p) { return seen[p] ? false : (seen[p] = 1); });
    }
    async function preview() {
      var my = ++token, a, e;
      try { a = fixed(fixS.value); e = fixed(fixE.value); fixMsg.textContent = ''; fixMsg.className = 'note'; }
      catch (er) { fixMsg.textContent = er.message; fixMsg.className = 'note warn'; strip.innerHTML = ''; return; }
      var dup = a.filter(function (p) { return e.indexOf(p) >= 0; });
      if (dup.length) { fixMsg.textContent = 'A página ' + dup[0] + ' está no início e no fim ao mesmo tempo.'; fixMsg.className = 'note warn'; }
      strip.innerHTML = '';
      if (!a.length && !e.length) return;
      try { viewer = viewer || await openViewer(info, ctx); } catch (er) { return; }
      if (my !== token) return;
      var groups = [['Início', a], ['Fim', e]];
      for (var g = 0; g < groups.length; g++) {
        if (!groups[g][1].length) continue;
        if (my !== token) return;
        var col = h('div', { class: 'stripgrp' }, h('div', { class: 'lbl' }, groups[g][0]));
        var row = h('div', { class: 'striprow' }); col.appendChild(row); strip.appendChild(col);
        for (var i = 0; i < Math.min(groups[g][1].length, 10); i++) {
          var n = groups[g][1][i], cell = h('div', { class: 'pg mini' }, h('div', { class: 'box' }), h('div', { class: 'lab' }, String(n)));
          row.appendChild(cell);
          try {
            var r = await renderPage(viewer, n, 72);
            if (my !== token) return;
            cell.querySelector('.box').appendChild(r.canvas);
          } catch (er) { /* sem miniatura */ }
        }
        if (groups[g][1].length > 10) row.appendChild(h('div', { class: 'hint' }, '+' + (groups[g][1].length - 10)));
      }
    }

    function run() {
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function () {
        var fs = fixed(fixS.value), fe = fixed(fixE.value), fx = {};
        fs.concat(fe).forEach(function (p) { fx[p] = 1; });
        var groups;
        if (mode === 'each') {
          groups = [];
          for (var k = 1; k <= info.count; k++) if (!fx[k]) groups.push({ label: String(k), pages: [k], one: true });
          if (!groups.length) throw new Error('Não sobrou nenhuma página além das fixas.');
        } else {
          groups = parseGroups(inp.value, info.count).map(function (g) {
            var pages = g.pages.filter(function (p) { return !fx[p]; });
            if (!pages.length) throw new Error('O intervalo "' + g.label + '" só tem páginas fixas.');
            return { label: g.label, pages: pages, one: g.pages.length === 1 };
          });
        }
        var base = C.baseName(info.name), files = [], fixedN = fs.length + fe.length;
        for (var i = 0; i < groups.length; i++) {
          var d = await PDFDocument.create();
          var idx = fs.concat(groups[i].pages, fe).map(function (p) { return p - 1; });
          var pages = await d.copyPages(info.doc, idx);
          pages.forEach(function (p) { d.addPage(p); });
          files.push({ name: base + (groups[i].one ? '-pagina-' : '-paginas-') + groups[i].label + '.pdf', blob: await saveBlob(d),
            info: pages.length + ' página(s)' + (fixedN ? ' (' + fixedN + ' fixa(s) + ' + groups[i].pages.length + ' de conteúdo)' : '') });
          if (i % 3 === 0) { st.status.textContent = 'Processando ' + (i + 1) + ' de ' + groups.length + '…'; await C.tick(); }
        }
        out.appendChild(C.resultsList(files, base + '-dividido.zip'));
        st.status.textContent = files.length + ' arquivo(s) gerado(s).'; st.status.className = 'status ok';
      });
    }
  });

  /* ---------- 2.3 Extrair ---------- */
  var extract = singleTool(async function (box, ctx, info) {
    var out = h('div'), inp;
    var picker = pagePicker(info, ctx, { showOrder: true, onChange: function (l) { inp.sync(l); } });
    inp = rangeInput(info, picker);
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Extrair páginas');
    var st = statusRow(btn, h('button', { class: 'btn', onclick: function () { picker.set([]); inp.sync([]); } }, 'Limpar seleção'));
    box.append(h('div', { class: 'panel' },
      C.field('Páginas a extrair', inp.el),
      h('div', { class: 'note' }, 'Digite os números ou clique nas miniaturas. A ordem em que você escolhe é a ordem no novo PDF (ex.: "3, 1, 2").')),
      picker.el, st.el, out);

    function run() {
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function () {
        var list = picker.get();
        if (!list.length) throw new Error('Selecione pelo menos uma página.');
        var d = await PDFDocument.create();
        var pages = await d.copyPages(info.doc, list.map(function (p) { return p - 1; }));
        pages.forEach(function (p) { d.addPage(p); });
        out.appendChild(C.resultsList([{ name: C.baseName(info.name) + '-extraido.pdf', blob: await saveBlob(d), info: pages.length + ' página(s)' }]));
        st.status.textContent = 'PDF gerado.'; st.status.className = 'status ok';
      });
    }
  });

  /* ---------- 2.4 Girar ---------- */
  var rotate = singleTool(async function (box, ctx, info) {
    var out = h('div'), angle = 90, scope = 'all', inp;
    var picker = pagePicker(info, ctx, { angle: function () { return angle; }, onChange: function (l) { inp.sync(l); } });
    inp = rangeInput(info, picker);
    var fieldR = C.field('Páginas a girar', inp.el);
    fieldR.hidden = true;
    var scopeR = h('div', { class: 'radios' }), angR = h('div', { class: 'radios' });
    [['all', 'Documento inteiro'], ['sel', 'Só páginas selecionadas']].forEach(function (m) {
      scopeR.appendChild(h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'rscope', checked: m[0] === 'all', onchange: function () {
        scope = m[0]; fieldR.hidden = scope === 'all'; picker.lock(scope === 'all');
      } }), m[1]));
    });
    [[90, '90° (horário)'], [180, '180°'], [270, '270° (anti-horário)']].forEach(function (m) {
      angR.appendChild(h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'rang', checked: m[0] === 90, onchange: function () { angle = m[0]; picker.repaint(); } }), m[1]));
    });
    picker.lock(true);
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Girar');
    var st = statusRow(btn);
    box.append(h('div', { class: 'panel' }, h('div', { class: 'lbl', style: 'margin-bottom:6px' }, 'O que girar'), scopeR,
      h('div', { class: 'lbl', style: 'margin:12px 0 6px' }, 'Rotação'), angR, h('div', { style: 'margin-top:12px' }, fieldR),
      h('div', { class: 'note' }, 'As miniaturas das páginas escolhidas mostram a prévia da rotação. O arquivo original não é alterado.')),
      picker.el, st.el, out);

    function run() {
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function () {
        var list = picker.get();
        if (!list.length) throw new Error('Selecione pelo menos uma página.');
        var doc = await PDFDocument.load(info.bytes), pages = doc.getPages();
        list.forEach(function (n) {
          var p = pages[n - 1];
          p.setRotation(PDFLib.degrees(((p.getRotation().angle + angle) % 360 + 360) % 360));
        });
        out.appendChild(C.resultsList([{ name: C.baseName(info.name) + '-girado.pdf', blob: await saveBlob(doc), info: list.length + ' página(s) girada(s) em ' + angle + '°' }]));
        st.status.textContent = 'PDF gerado.'; st.status.className = 'status ok';
      });
    }
  });

  /* ---------- 2.5 Numerar ---------- */
  var number = singleTool(async function (box, ctx, info) {
    var out = h('div'), scope = 'all', pdf = await openViewer(info, ctx), token = 0;
    var vSel = C.select([['b', 'Rodapé'], ['t', 'Topo']], 'b', update);
    var hSel = C.select([['l', 'Esquerda'], ['c', 'Centro'], ['r', 'Direita']], 'c', update);
    var start = h('input', { type: 'number', min: 0, step: 1, value: 1, oninput: update });
    var prefix = h('input', { type: 'text', placeholder: 'Ex.: Página ', maxlength: 30, oninput: update });
    var size = h('input', { type: 'number', min: 6, max: 72, step: 1, value: 12, oninput: update });
    var color = h('input', { type: 'color', value: '#000000', oninput: update });
    var rng = h('input', { type: 'text', placeholder: 'Ex.: 2-10', autocomplete: 'off', oninput: update });
    var fieldR = C.field('Páginas', rng); fieldR.hidden = true;
    var scopeR = h('div', { class: 'radios' });
    [['all', 'Todas as páginas'], ['range', 'Só um intervalo']].forEach(function (m) {
      scopeR.appendChild(h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'nscope', checked: m[0] === 'all', onchange: function () { scope = m[0]; fieldR.hidden = scope === 'all'; update(); } }), m[1]));
    });
    var pv = h('div', { style: 'text-align:center;overflow:auto' });
    var pvMsg = h('div', { class: 'note' });
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Numerar páginas');
    var st = statusRow(btn);
    box.append(h('div', { class: 'panel' },
      h('div', { class: 'fields' }, C.field('Posição vertical', vSel), C.field('Posição horizontal', hSel), C.field('Número inicial', start), C.field('Texto antes do número', prefix),
        C.field('Tamanho (pt)', size), C.field('Cor', color)),
      h('div', { class: 'lbl', style: 'margin:14px 0 6px' }, 'Aplicar em'), scopeR, h('div', { style: 'margin-top:10px' }, fieldR),
      h('div', { class: 'note' }, 'A primeira página numerada recebe o número inicial.')),
      h('div', { class: 'panel' }, h('h3', {}, 'Prévia'), pv, pvMsg), st.el, out);

    function targets() {
      if (scope === 'all') return Array.apply(null, { length: info.count }).map(function (_, k) { return k; });
      var l = parseRanges(rng.value, info.count).map(function (p) { return p - 1; });
      var seen = {}; l = l.filter(function (p) { return seen[p] ? false : (seen[p] = 1); });
      return l.sort(function (a, b) { return a - b; });
    }
    var pvCanvas = null, pvPage = 0, pvInfo = null, label = h('div', { class: 'pvnum' }), wrap = null;
    async function update() {
      var t, my = ++token;
      try { t = targets(); pvMsg.textContent = ''; } catch (e) { pvMsg.textContent = e.message; pvMsg.className = 'note warn'; return; }
      pvMsg.className = 'note';
      if (!t.length) return;
      var page = t[0] + 1;
      if (page !== pvPage) {
        var r = await renderPage(pdf, page, 0, Math.min(340, box.clientWidth - 60));
        if (my !== token) return;
        pvPage = page; pvCanvas = r.canvas; pvInfo = r;
        pv.innerHTML = '';
        wrap = h('div', { class: 'pvwrap' }, pvCanvas, label);
        pv.appendChild(wrap);
      }
      if (!pvInfo) return;
      var sc = parseFloat(pvCanvas.style.width) / pvInfo.w, fs = (+size.value || 12) * sc, m = 28 * sc;
      label.textContent = prefix.value + ((+start.value || 0));
      label.style.fontSize = fs + 'px'; label.style.color = color.value;
      label.style.left = label.style.right = label.style.top = label.style.bottom = 'auto'; label.style.transform = '';
      if (vSel.value === 'b') label.style.bottom = m + 'px'; else label.style.top = m + 'px';
      if (hSel.value === 'l') label.style.left = m + 'px';
      else if (hSel.value === 'r') label.style.right = m + 'px';
      else { label.style.left = '50%'; label.style.transform = 'translateX(-50%)'; }
    }
    update();

    function run() {
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function () {
        var t = targets();
        if (!t.length) throw new Error('Informe o intervalo de páginas.');
        var fs = +size.value;
        if (!(fs >= 6 && fs <= 72)) throw new Error('Use um tamanho entre 6 e 72.');
        var s0 = Math.floor(+start.value);
        if (!(s0 >= 0)) throw new Error('O número inicial deve ser 0 ou maior.');
        var doc = await PDFDocument.load(info.bytes), font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        try { font.widthOfTextAtSize(prefix.value + '0123456789', fs); }
        catch (e) { throw new Error('O texto contém caracteres não suportados. Use letras, números e pontuação simples.'); }
        var hex = color.value, col = PDFLib.rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
        var pages = doc.getPages(), M = 28;
        t.forEach(function (pi, k) {
          var p = pages[pi], txt = prefix.value + (s0 + k), cb = p.getCropBox();
          var rot = ((p.getRotation().angle % 360) + 360) % 360, W = cb.width, H = cb.height;
          var vw = rot % 180 ? H : W, vh = rot % 180 ? W : H;
          var tw = font.widthOfTextAtSize(txt, fs);
          var vx = hSel.value === 'l' ? M : hSel.value === 'c' ? (vw - tw) / 2 : vw - M - tw;
          var vy = vSel.value === 'b' ? M : vh - M - fs * 0.72;
          var x, y;
          if (rot === 0) { x = vx; y = vy; }
          else if (rot === 90) { x = W - vy; y = vx; }
          else if (rot === 180) { x = W - vx; y = H - vy; }
          else { x = vy; y = H - vx; }
          p.drawText(txt, { x: x + cb.x, y: y + cb.y, size: fs, font: font, color: col, rotate: PDFLib.degrees(rot) });
        });
        out.appendChild(C.resultsList([{ name: C.baseName(info.name) + '-numerado.pdf', blob: await saveBlob(doc), info: t.length + ' página(s) numerada(s)' }]));
        st.status.textContent = 'PDF gerado.'; st.status.className = 'status ok';
      });
    }
  });

  /* ---------- 2.6 Comprimir ---------- */
  /* devolve os bytes JPEG de uma imagem do PDF (ou null se não for JPEG ou usar filtros não suportados) */
  function jpegBytes(obj, pctx) {
    var d = obj.dict, st = d.get(PDFName.of('Subtype'));
    if (!st || st.toString() !== '/Image') return null;
    var f = d.get(PDFName.of('Filter'));
    if (!f) return null;
    if (f.toString() === '/DCTDecode') return obj.contents;
    if (typeof f.size !== 'function') return null;
    var names = [];
    for (var i = 0; i < f.size(); i++) names.push(f.get(i).toString());
    if (names[names.length - 1] !== '/DCTDecode') return null;
    var pre = names.slice(0, -1);
    if (!pre.length) return obj.contents;
    var ok = { '/ASCII85Decode': 1, '/ASCIIHexDecode': 1, '/FlateDecode': 1 };
    if (d.get(PDFName.of('DecodeParms')) || !pre.every(function (n) { return ok[n]; })) return null;
    return PDFLib.decodePDFRawStream({ dict: pctx.obj({ Filter: pre.map(function (n) { return n.slice(1); }) }), contents: obj.contents }).decode();
  }
  var LEVELS = { low: { q: 0.8, max: 0 }, mid: { q: 0.6, max: 1600 }, high: { q: 0.4, max: 1200 } };

  var compress = singleTool(async function (box, ctx, info) {
    var out = h('div'), level = 'mid';
    var radios = h('div', { class: 'radios' });
    [['low', 'Baixa (melhor qualidade)'], ['mid', 'Média'], ['high', 'Alta (menor arquivo)']].forEach(function (m) {
      radios.appendChild(h('label', { class: 'inline' }, h('input', { type: 'radio', name: 'clevel', checked: m[0] === 'mid', onchange: function () { level = m[0]; } }), m[1]));
    });
    var cancel = h('button', { class: 'btn', hidden: true }, 'Cancelar');
    var btn = h('button', { class: 'btn primary', onclick: run }, 'Comprimir');
    var st = statusRow(btn, cancel);
    box.append(h('div', { class: 'panel' }, h('div', { class: 'lbl', style: 'margin-bottom:8px' }, 'Nível de compressão'), radios,
      h('div', { class: 'note' }, 'Níveis mais altos reduzem mais as imagens (resolução e qualidade) e podem deixá-las menos nítidas. Texto selecionável e links são preservados. Só imagens JPEG dentro do PDF são recomprimidas: PDFs sem imagens, ou já otimizados, podem não diminuir.')),
      st.el, out);

    function run() {
      out.innerHTML = '';
      guarded(ctx, btn, st.status, async function (job) {
        var cfg = LEVELS[level], doc = await PDFDocument.load(info.bytes), pctx = doc.context;
        var entries = pctx.enumerateIndirectObjects().filter(function (e) { return e[1] instanceof PDFRawStream && e[1].contents.length > 20000 && e[1].dict.get(PDFName.of('Filter')); });
        var changed = 0;
        for (var i = 0; i < entries.length; i++) {
          if (job.cancelled) throw new Error('Cancelado.');
          st.status.textContent = 'Otimizando imagem ' + (i + 1) + ' de ' + entries.length + '…';
          await C.tick();
          var ref = entries[i][0], obj = entries[i][1];
          try {
            var jb = jpegBytes(obj, pctx);
            if (!jb) continue;
            var bmp = await createImageBitmap(new Blob([jb], { type: 'image/jpeg' }), { imageOrientation: 'none' });
            var s = cfg.max ? Math.min(1, cfg.max / Math.max(bmp.width, bmp.height)) : 1;
            var w = Math.max(1, Math.round(bmp.width * s)), hh = Math.max(1, Math.round(bmp.height * s));
            var c = document.createElement('canvas'); c.width = w; c.height = hh;
            var g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
            g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(bmp, 0, 0, w, hh);
            if (bmp.close) bmp.close();
            var nb = await new Promise(function (res) { c.toBlob(res, 'image/jpeg', cfg.q); });
            if (!nb) continue;
            var bytes = new Uint8Array(await nb.arrayBuffer());
            if (bytes.length >= obj.contents.length * 0.95) continue;
            var nd = { Type: 'XObject', Subtype: 'Image', Width: w, Height: hh, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' };
            var ns = pctx.stream(bytes, nd);
            ['SMask', 'Mask', 'Intent', 'Interpolate'].forEach(function (k) {
              var v = obj.dict.get(PDFName.of(k)); if (v) ns.dict.set(PDFName.of(k), v);
            });
            pctx.assign(ref, ns);
            changed++;
          } catch (e) { /* esta imagem não pôde ser recomprimida; segue sem alterá-la */ }
        }
        st.status.textContent = 'Gerando o arquivo final…'; await C.tick();
        var blob = await saveBlob(doc);
        if (blob.size >= info.file.size) {
          st.status.textContent = 'Este PDF já está otimizado: não foi possível reduzir mais (' + fmt(info.file.size) + '). O original foi mantido.';
          st.status.className = 'status warn';
          return;
        }
        out.appendChild(C.resultsList([{ name: C.baseName(info.name) + '-comprimido.pdf', blob: blob,
          info: fmt(info.file.size) + ' → ' + fmt(blob.size) + ' · economia de ' + fmt(info.file.size - blob.size) + ' (' + C.pct(info.file.size, blob.size) + '%)' }]));
        st.status.textContent = changed + ' imagem(ns) recomprimida(s). Economia de ' + C.pct(info.file.size, blob.size) + '%.';
        st.status.className = 'status ok';
      }, cancel);
    }
  });

  /* ---------- início ---------- */
  Common.init({
    title: 'Kit PDF',
    subtitle: 'Junte, divida, gire, numere e comprima PDFs direto no navegador. Sem cadastro, sem anúncios.',
    tools: [
      { id: 'juntar', name: 'Juntar PDFs', desc: 'Combine vários PDFs em um só, na ordem que quiser.', icon: 'merge', render: merge },
      { id: 'dividir', name: 'Dividir PDF', desc: 'Separe por intervalos de páginas ou uma página por arquivo.', icon: 'split', render: split },
      { id: 'extrair', name: 'Extrair páginas', desc: 'Crie um novo PDF só com as páginas escolhidas, com miniaturas.', icon: 'extract', render: extract },
      { id: 'girar', name: 'Girar páginas', desc: 'Corrija a orientação do documento todo ou de páginas específicas.', icon: 'rotate', render: rotate },
      { id: 'numerar', name: 'Numerar páginas', desc: 'Adicione numeração com posição, tamanho e cor à sua escolha.', icon: 'number', render: number },
      { id: 'comprimir', name: 'Comprimir PDF', desc: 'Reduza o tamanho do arquivo mantendo texto e links.', icon: 'compress', render: compress }
    ]
  });
})();
