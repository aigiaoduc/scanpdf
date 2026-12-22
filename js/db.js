/* Quét Tài Liệu — IndexedDB: tài liệu + thư mục, lưu bền trên máy */
(function () {
  'use strict';
  var Q = window.Q;
  var DB_NAME = 'quet-tai-lieu', DB_VER = 1;
  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no-idb')); return; }
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { dbPromise = null; reject(req.error || new Error('idb')); };
      req.onblocked = function () { /* chờ tab khác đóng */ };
    });
    return dbPromise;
  }

  /* Chạy 1 transaction, chỉ resolve khi oncomplete (đã ghi thật xuống đĩa) */
  function tx(storeNames, mode, work) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(storeNames, mode);
        var result;
        var done = false;
        t.oncomplete = function () { if (!done) { done = true; resolve(result); } };
        t.onerror = function () { if (!done) { done = true; reject(t.error || new Error('tx')); } };
        t.onabort = function () { if (!done) { done = true; reject(t.error || new Error('tx-abort')); } };
        try {
          var stores = {};
          (Array.isArray(storeNames) ? storeNames : [storeNames]).forEach(function (n) { stores[n] = t.objectStore(n); });
          result = work(stores, function (v) { result = v; });
        } catch (e) {
          try { t.abort(); } catch (_) { /* bỏ qua */ }
          if (!done) { done = true; reject(e); }
        }
      });
    });
  }
  function reqVal(request, set) {
    request.onsuccess = function () { set(request.result); };
    return request;
  }

  var db = {
    listDocs: function () {
      return tx('documents', 'readonly', function (s, set) { reqVal(s.documents.getAll(), set); })
        .then(function (rows) { return rows || []; });
    },
    getDoc: function (id) {
      return tx('documents', 'readonly', function (s, set) { reqVal(s.documents.get(id), set); });
    },
    saveDoc: function (doc) {
      doc.updatedAt = Date.now();
      return tx('documents', 'readwrite', function (s) { s.documents.put(doc); }).then(function () { return doc; });
    },
    deleteDoc: function (id) {
      return tx('documents', 'readwrite', function (s) { s.documents.delete(id); });
    },
    listFolders: function () {
      return tx('folders', 'readonly', function (s, set) { reqVal(s.folders.getAll(), set); })
        .then(function (rows) {
          return (rows || []).sort(function (a, b) { return a.createdAt - b.createdAt; });
        });
    },
    saveFolder: function (folder) {
      return tx('folders', 'readwrite', function (s) { s.folders.put(folder); }).then(function () { return folder; });
    },
    /* Xóa thư mục: tài liệu trong đó về gốc, làm trong cùng transaction */
    deleteFolder: function (id) {
      return tx(['folders', 'documents'], 'readwrite', function (s) {
        s.folders.delete(id);
        var cursorReq = s.documents.openCursor();
        cursorReq.onsuccess = function () {
          var cur = cursorReq.result;
          if (!cur) return;
          if (cur.value.folderId === id) {
            var doc = cur.value; doc.folderId = null; doc.updatedAt = Date.now();
            cur.update(doc);
          }
          cur.continue();
        };
      });
    },
    estimateSize: function (docs) {
      var total = 0;
      (docs || []).forEach(function (d) {
        (d.pages || []).forEach(function (p) {
          ['originalBlob', 'warpedBlob', 'processedBlob'].forEach(function (k) {
            if (p[k] && p[k].size) total += p[k].size;
          });
        });
      });
      return total;
    }
  };
  Q.db = db;

  /* Trạng thái lưu hiển thị cho người dùng */
  var saveTimer = null;
  Q.setSaveState = function (state) {
    var el = Q.$('#save-state');
    if (!el) return;
    if (state === 'saving') el.textContent = 'Đang lưu…';
    else if (state === 'error') el.textContent = 'Chưa lưu được, thầy cô thử lại';
    else el.textContent = 'Đã lưu trên máy này';
    clearTimeout(saveTimer);
    if (state === 'saved') saveTimer = setTimeout(function () { el.textContent = 'Đã lưu trên máy này'; }, 2000);
  };
  /* Lưu tài liệu kèm báo trạng thái; trả Promise<boolean> */
  Q.persistDoc = function (doc) {
    Q.setSaveState('saving');
    return db.saveDoc(doc).then(function () {
      Q.setSaveState('saved');
      return true;
    }).catch(function (err) {
      Q.setSaveState('error');
      Q.toast(Q.friendlyError(err, 'Chưa lưu được tài liệu. Bộ nhớ máy có thể đã đầy.'), true);
      return false;
    });
  };
})();
