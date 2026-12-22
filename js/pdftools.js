/* Quét Tài Liệu — công cụ PDF: ghép, tách, lấy trang, sắp xếp, xoay */
(function () {
  'use strict';
  var Q = window.Q;
  var sources = [];   /* {id,name,bytes:ArrayBuffer,pageCount,thumbs:[]} */
  var items = [];     /* {uid,srcId,pageIndex(0-based),rotation} */
  var selected = {};  /* uid -> true */
  var history = [];   /* ảnh chụp trạng thái items để hoàn tác */
  var results = [];   /* {name,blob} kết quả xuất gần nhất */
  var mode = 'merge';

  function el(id) { return Q.$(id); }
  function srcById(id) { return sources.find(function (s) { return s.id === id; }); }
  function snapshot() {
    history.push(JSON.stringify(items));
    if (history.length > 40) history.shift();
    el('#pt-undo').disabled = !history.length;
  }

  Q.openPdfTools = function (openMode) {
    mode = openMode || 'merge';
    Q.showView('pdftools');
    render();
    if (mode === 'split') {
      Q.toast('Thêm tệp PDF rồi chọn cách tách ở phần Xuất kết quả nhé.');
    }
  };

  function addSource(name, bytes) {
    Q.busy('Đang đọc tệp PDF…', 20);
    return Q.pdfThumbs(bytes).then(function (info) {
      var src = { id: Q.uid(), name: name, bytes: bytes, pageCount: info.numPages, thumbs: info.thumbs };
      sources.push(src);
      snapshot();
      for (var i = 0; i < info.numPages; i++) {
        items.push({ uid: Q.uid(), srcId: src.id, pageIndex: i, rotation: 0 });
      }
      Q.busy(false);
      render();
      Q.toast('Đã thêm "' + name + '" (' + info.numPages + ' trang).');
      return src;
    }).catch(function (err) {
      Q.busy(false);
      Q.toast(Q.friendlyError(err, 'Không đọc được tệp PDF này. Tệp có thể bị khóa mật khẩu.'), true);
      return null;
    });
  }
  Q.pdfToolsAddBytes = addSource;

  /* Thêm từ hồ sơ đã lưu: dựng PDF từ ảnh trang của tài liệu rồi nạp vào */
  function addFromSavedDoc() {
    return Q.db.listDocs().then(function (docs) {
      if (!docs.length) {
        Q.toast('Chưa có hồ sơ đã lưu nào. Thầy cô quét hoặc nhập tài liệu trước nhé.', true);
        return;
      }
      docs.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      var html = '<h2>Chọn hồ sơ đã lưu</h2><div class="menu-list">' + docs.map(function (d, i) {
        return '<button class="menu-item" data-i="' + i + '" data-testid="pt-doc-' + i + '">' + Q.icon('doc') +
          '<span>' + Q.esc(d.name) + ' <small style="color:var(--muted)">· ' + d.pages.length + ' trang</small></span></button>';
      }).join('') + '</div>';
      var m = Q.modal(html);
      Q.$$('.menu-item', m.box).forEach(function (btn) {
        btn.onclick = function () {
          var d = docs[+btn.dataset.i];
          m.close();
          Q.busy('Đang dựng PDF từ hồ sơ "' + d.name + '"…', 30);
          Q.exportPdf(d, { paper: { type: 'page' } }).then(function (res) {
            return res.blob.arrayBuffer();
          }).then(function (bytes) {
            return addSource(Q.safeName(d.name, 'ho-so') + '.pdf', bytes);
          }).catch(function (err) {
            Q.busy(false);
            Q.toast(Q.friendlyError(err, 'Chưa dựng được PDF từ hồ sơ này.'), true);
          });
        };
      });
    });
  }

  function render() {
    var has = items.length > 0;
    el('#pt-empty').hidden = has;
    el('#pt-actions').hidden = !has;
    el('#pt-export').hidden = !has;
    el('#pt-summary').textContent = has
      ? sources.length + ' tệp · ' + items.length + ' trang'
      : 'Chưa có tệp nào.';
    el('#pt-sel-count').textContent = Object.keys(selected).length;
    renderPages();
    renderFiles();
    renderResults();
  }
  function renderPages() {
    var wrap = el('#pt-pages');
    wrap.innerHTML = '';
    items.forEach(function (item, idx) {
      var src = srcById(item.srcId);
      var card = document.createElement('div');
      card.className = 'pt-page' + (selected[item.uid] ? ' selected' : '');
      card.draggable = true;
      card.dataset.uid = item.uid;
      card.dataset.testid = 'pt-page-' + (idx + 1);
      var thumb = src && src.thumbs[item.pageIndex];
      card.innerHTML =
        (item.rotation ? '<span class="pt-rot">' + item.rotation + '°</span>' : '') +
        (thumb ? '<img src="' + thumb + '" alt="" style="transform:rotate(' + item.rotation + 'deg)">' : '') +
        '<span class="pt-check">' + Q.icon('check') + '</span>' +
        '<small>' + (idx + 1) + ' · ' + Q.esc(src ? src.name : '') + ' — trang ' + (item.pageIndex + 1) + '</small>';
      card.onclick = function () {
        if (selected[item.uid]) delete selected[item.uid];
        else selected[item.uid] = true;
        render();
      };
      card.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/plain', item.uid);
        e.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragover', function (e) {
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', function () { card.classList.remove('drag-over'); });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        card.classList.remove('drag-over');
        var dragUid = e.dataTransfer.getData('text/plain');
        var from = items.findIndex(function (x) { return x.uid === dragUid; });
        var to = items.findIndex(function (x) { return x.uid === item.uid; });
        if (from < 0 || to < 0 || from === to) return;
        snapshot();
        var moved = items.splice(from, 1)[0];
        items.splice(to, 0, moved);
        render();
      });
      wrap.appendChild(card);
    });
  }
  function renderFiles() {
    var wrap = el('#pt-files');
    wrap.innerHTML = sources.map(function (s) {
      var used = items.filter(function (i) { return i.srcId === s.id; }).length;
      return '<div class="pt-file">' + Q.icon('pdf') +
        '<span class="tr-tx"><strong>' + Q.esc(s.name) + '</strong>' +
        '<small>' + s.pageCount + ' trang gốc · đang dùng ' + used + ' trang · ' + Q.fmtSize(s.bytes.byteLength) + '</small></span></div>';
    }).join('') || '<p class="hint">Chưa có tệp nào.</p>';
  }
  function renderResults() {
    var wrap = el('#pt-results');
    if (!results.length) { wrap.innerHTML = ''; return; }
    var html = '<h3 class="mt">Kết quả (' + results.length + ' tệp)</h3>' + results.map(function (r, i) {
      return '<div class="result-row">' + Q.icon('pdf') +
        '<span class="tr-tx"><strong>' + Q.esc(r.name) + '</strong><small>' + Q.fmtSize(r.blob.size) + '</small></span>' +
        '<button class="btn btn-ghost btn-sm" data-dl="' + i + '" data-testid="pt-result-dl-' + i + '">Tải về</button>' +
        '<button class="btn btn-ghost btn-sm" data-save="' + i + '" data-testid="pt-result-save-' + i + '">Lưu vào thư mục</button></div>';
    }).join('');
    if (results.length > 1) {
      html += '<button class="btn btn-primary btn-block mt" id="pt-zip-all" data-testid="pt-zip-all">' +
        Q.icon('download') + ' Tải tất cả (.zip)</button>';
    }
    wrap.innerHTML = html;
    Q.hydrateIcons(wrap);
    Q.$$('[data-dl]', wrap).forEach(function (btn) {
      btn.onclick = function () {
        var r = results[+btn.dataset.dl];
        Q.downloadBlob(r.blob, r.name);
      };
    });
    Q.$$('[data-save]', wrap).forEach(function (btn) {
      btn.onclick = function () { saveResultToLibrary(results[+btn.dataset.save]); };
    });
    var zipBtn = Q.$('#pt-zip-all', wrap);
    if (zipBtn) zipBtn.onclick = function () {
      if (!window.JSZip) { Q.toast('Chưa sẵn sàng đóng gói ZIP.', true); return; }
      var zip = new JSZip();
      results.forEach(function (r) { zip.file(r.name, r.blob); });
      zip.generateAsync({ type: 'blob' }).then(function (blob) {
        Q.downloadBlob(blob, Q.safeName(el('#pt-name').value, 'tai-lieu-pdf') + '.zip');
      });
    };
  }
  function saveResultToLibrary(result) {
    Q.db.listFolders().then(function (folders) {
      var itemsMenu = [{ icon: 'folder', label: 'Thư mục gốc', value: '__root__', testid: 'pt-save-root' }]
        .concat(folders.map(function (f) {
          return { icon: 'folder', label: f.name, value: f.id };
        }));
      return Q.menu('Lưu vào thư mục', itemsMenu);
    }).then(function (folderId) {
      if (!folderId) return;
      if (folderId === '__root__') folderId = null;
      Q.busy('Đang lưu vào thư viện…', 30);
      return result.blob.arrayBuffer().then(function (bytes) {
        return Q.pdfToPages(bytes, { auto: false });
      }).then(function (pages) {
        var doc = Q.newDoc(Q.safeName(result.name.replace(/\.pdf$/i, ''), 'Tài liệu PDF'), folderId);
        doc.pages = pages;
        return Q.refreshDocThumb(doc).then(function () { return Q.persistDoc(doc); });
      }).then(function () {
        Q.busy(false);
        if (Q.refreshLibrary) Q.refreshLibrary();
        Q.toast('Đã lưu vào thư viện tài liệu.');
      });
    }).catch(function (err) {
      Q.busy(false);
      Q.toast(Q.friendlyError(err, 'Chưa lưu được vào thư viện.'), true);
    });
  }

  /* ================= Xuất ================= */
  function buildPdf(subset) {
    if (!window.PDFLib) return Promise.reject(new Error('no-pdf-lib'));
    var loaded = {};
    var chain = Promise.resolve();
    subset.forEach(function (item) {
      if (!loaded[item.srcId]) {
        loaded[item.srcId] = PDFLib.PDFDocument.load(srcById(item.srcId).bytes.slice(0));
      }
    });
    var srcIds = Object.keys(loaded);
    return Promise.all(srcIds.map(function (id) { return loaded[id]; })).then(function (docs) {
      srcIds.forEach(function (id, i) { loaded[id] = docs[i]; });
      return PDFLib.PDFDocument.create();
    }).then(function (out) {
      out.setCreator('Quét Tài Liệu — Thầy Trần Hồng Quân · aigiaoduc.io.vn');
      subset.forEach(function (item) {
        chain = chain.then(function () {
          return out.copyPages(loaded[item.srcId], [item.pageIndex]).then(function (copied) {
            var p = copied[0];
            if (item.rotation) {
              var cur = p.getRotation().angle || 0;
              p.setRotation(PDFLib.degrees((cur + item.rotation) % 360));
            }
            out.addPage(p);
          });
        });
      });
      return chain.then(function () { return out.save(); });
    }).then(function (bytes) {
      return new Blob([bytes], { type: 'application/pdf' });
    });
  }
  function progress(show, text, pct) {
    el('#pt-progress-wrap').hidden = !show;
    if (show) {
      el('#pt-progress').style.width = Q.clamp(pct || 0, 0, 100) + '%';
      el('#pt-progress-text').textContent = text;
    }
  }
  function produce(groups, nameFn) {
    /* groups: mảng các mảng item */
    progress(true, 'Đang dựng PDF…', 10);
    var out = [], done = 0;
    var chain = Promise.resolve();
    groups.forEach(function (group, gi) {
      chain = chain.then(function () {
        return buildPdf(group).then(function (blob) {
          out.push({ name: nameFn(gi, group), blob: blob });
          done++;
          progress(true, 'Đang dựng tệp ' + (done + 1) + '/' + groups.length + '…', done / groups.length * 100);
        });
      });
    });
    return chain.then(function () {
      progress(false);
      results = out;
      renderResults();
      Q.toast('Đã tạo ' + out.length + ' tệp PDF. Thầy cô tải về ở phần Kết quả nhé.');
      var r = el('#pt-results');
      if (r.scrollIntoView) r.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).catch(function (err) {
      progress(false);
      Q.toast(Q.friendlyError(err, 'Chưa tạo được PDF kết quả.'), true);
    });
  }
  function baseName() { return Q.safeName(el('#pt-name').value, 'tai-lieu-pdf'); }
  function parseRange(text, total) {
    var nums = [], seen = {};
    var parts = String(text || '').split(',');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) continue;
      var m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        var a = +m[1], b = +m[2];
        if (a < 1 || b > total || a > b) return { error: 'Dải "' + part + '" chưa đúng. Tài liệu có ' + total + ' trang, thầy cô nhập dạng 1, 3-5, 8 nhé.' };
        for (var n = a; n <= b; n++) if (!seen[n]) { seen[n] = 1; nums.push(n); }
      } else if (/^\d+$/.test(part)) {
        var v = +part;
        if (v < 1 || v > total) return { error: 'Trang ' + v + ' không có. Tài liệu chỉ có ' + total + ' trang.' };
        if (!seen[v]) { seen[v] = 1; nums.push(v); }
      } else {
        return { error: 'Chưa hiểu "' + part + '". Thầy cô nhập dạng 1, 3-5, 8 nhé.' };
      }
    }
    if (!nums.length) return { error: 'Thầy cô nhập dải trang cần lấy, ví dụ 1, 3-5, 8.' };
    return { nums: nums };
  }
  Q.parseRange = parseRange;

  /* ================= Sự kiện ================= */
  Q.initPdfTools = function () {
    el('#pt-back').onclick = function () { Q.showView('tools'); };
    el('#pt-add-file').onclick = function () { el('#input-pdf').click(); };
    el('#input-pdf').addEventListener('change', function () {
      var files = Array.prototype.slice.call(this.files || []);
      this.value = '';
      var chain = Promise.resolve();
      files.forEach(function (file) {
        chain = chain.then(function () {
          return file.arrayBuffer().then(function (bytes) { return addSource(file.name, bytes); });
        });
      });
      return chain;
    });
    el('#pt-add-doc').onclick = addFromSavedDoc;
    Q.$$('#view-pdftools .tabs .tab-btn').forEach(function (b) {
      b.onclick = function () {
        Q.$$('#view-pdftools .tabs .tab-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        el('#pt-pages').hidden = b.dataset.pttab !== 'pages';
        el('#pt-files').hidden = b.dataset.pttab !== 'files';
      };
    });
    el('#pt-undo').onclick = function () {
      if (!history.length) return;
      items = JSON.parse(history.pop());
      selected = {};
      el('#pt-undo').disabled = !history.length;
      render();
    };
    el('#pt-sel-all').onclick = function () {
      items.forEach(function (i) { selected[i.uid] = true; });
      render();
    };
    el('#pt-sel-none').onclick = function () { selected = {}; render(); };
    function selectedItems() { return items.filter(function (i) { return selected[i.uid]; }); }
    function needSelection() {
      if (!selectedItems().length) { Q.toast('Thầy cô bấm chọn trang trước nhé.', true); return false; }
      return true;
    }
    el('#pt-move-up').onclick = function () {
      if (!needSelection()) return;
      snapshot();
      for (var i = 1; i < items.length; i++) {
        if (selected[items[i].uid] && !selected[items[i - 1].uid]) {
          var t = items[i - 1]; items[i - 1] = items[i]; items[i] = t;
        }
      }
      render();
    };
    el('#pt-move-down').onclick = function () {
      if (!needSelection()) return;
      snapshot();
      for (var i = items.length - 2; i >= 0; i--) {
        if (selected[items[i].uid] && !selected[items[i + 1].uid]) {
          var t = items[i + 1]; items[i + 1] = items[i]; items[i] = t;
        }
      }
      render();
    };
    el('#pt-rotate').onclick = function () {
      if (!needSelection()) return;
      snapshot();
      selectedItems().forEach(function (i) { i.rotation = (i.rotation + 90) % 360; });
      render();
    };
    el('#pt-remove').onclick = function () {
      if (!needSelection()) return;
      snapshot();
      items = items.filter(function (i) { return !selected[i.uid]; });
      selected = {};
      render();
      Q.toast('Đã bỏ trang đã chọn (bấm Hoàn tác để khôi phục).');
    };
    el('#pt-merge').onclick = function () {
      if (!items.length) return;
      produce([items.slice()], function () { return baseName() + '.pdf'; });
    };
    el('#pt-extract').onclick = function () {
      var parsed = parseRange(el('#pt-range').value, items.length);
      if (parsed.error) { Q.toast(parsed.error, true); return; }
      var subset = parsed.nums.map(function (n) { return items[n - 1]; });
      produce([subset], function () { return baseName() + '-trich.pdf'; });
    };
    el('#pt-split-group').onclick = function () {
      var size = parseInt(el('#pt-group').value, 10);
      if (!size || size < 1) { Q.toast('Số trang mỗi nhóm phải từ 1 trở lên.', true); return; }
      var groups = [];
      for (var i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
      produce(groups, function (gi) { return baseName() + '-phan-' + (gi + 1) + '.pdf'; });
    };
    el('#pt-split-each').onclick = function () {
      var groups = items.map(function (i) { return [i]; });
      produce(groups, function (gi) { return baseName() + '-trang-' + (gi + 1) + '.pdf'; });
    };
  };
})();
