/* Quét Tài Liệu — điều phối dò mép giấy (v1.4.0)
   AI DocAligner (worker) là chính; cổ điển @quannqit/doc-scanner (worker)
   và bộ dò tự viết v1.3 (luồng chính, chỉ khi chốt trang) là dự phòng.
   Mọi ứng viên qua cùng cổng hình học; không ứng viên nào qua cổng thì
   trả null để giao diện dùng khung cố định A4 / gắn dấu sửa sau — tuyệt
   đối không nắn theo khung đoán bậy. */
(function () {
  'use strict';
  var Q = window.Q;
  var worker = null, workerBroken = false, seq = 0;
  var pending = {};
  var progressCbs = [];
  Q.aiState = 'idle'; /* idle | loading | ready | error */
  var aiCardTimer = null, aiCardSkipped = false;
  function fmtMB(bytes) { return (bytes / 1048576).toFixed(1).replace('.', ',') + ' MB'; }
  function showAiCard(ratio, received, total) {
    var card = document.getElementById('ai-loading');
    if (!card || aiCardSkipped) return;
    var pct = Math.min(99, Math.round(Math.max(0, Math.min(1, ratio || 0)) * 100));
    document.getElementById('ai-loading-pct').textContent = pct + '%';
    document.getElementById('ai-loading-progress').style.width = pct + '%';
    document.getElementById('ai-loading-size').textContent = total
      ? 'Đã tải ' + fmtMB(received || 0) + ' / ' + fmtMB(total) + (ratio >= 1 ? ' · đang khởi động AI…' : '')
      : 'Đang chuẩn bị…';
    if (card.hidden && !aiCardTimer) {
      /* Chỉ hiện nếu tải thật sự lâu hơn 350ms (cache sẵn thì không chớp) */
      aiCardTimer = setTimeout(function () {
        aiCardTimer = null;
        if (Q.aiState === 'loading' && !aiCardSkipped) card.hidden = false;
      }, 350);
    }
  }
  function hideAiCard() {
    if (aiCardTimer) { clearTimeout(aiCardTimer); aiCardTimer = null; }
    var card = document.getElementById('ai-loading');
    if (card) card.hidden = true;
  }
  document.addEventListener('DOMContentLoaded', function () {
    var skip = document.getElementById('ai-loading-skip');
    if (skip) skip.onclick = function () {
      aiCardSkipped = true;
      hideAiCard();
      var guide = document.getElementById('cam-guide-toggle');
      var cam = document.getElementById('view-camera');
      if (guide && cam && !cam.hidden && !guide.checked) {
        guide.checked = true;
        guide.dispatchEvent(new Event('change'));
      }
    };
  });

  function ensureWorker() {
    if (worker || workerBroken) return worker;
    try {
      worker = new Worker('js/detect-worker.js', { type: 'module' });
      worker.onmessage = function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'ai-progress') {
          Q.aiState = 'loading';
          showAiCard(msg.ratio, msg.received, msg.total);
          progressCbs.slice().forEach(function (cb) { try { cb(msg.ratio, msg); } catch (e) {} });
        } else if (msg.type === 'ai-ready') {
          Q.aiState = 'ready';
          hideAiCard();
          progressCbs.slice().forEach(function (cb) { try { cb(1); } catch (e) {} });
        } else if (msg.type === 'ai-error') {
          Q.aiState = 'error';
          hideAiCard();
        } else if (msg.type === 'detect-done' && pending[msg.id]) {
          var p = pending[msg.id];
          delete pending[msg.id];
          p.resolve(msg);
        }
      };
      worker.onerror = function () {
        workerBroken = true;
        Q.aiState = 'error';
        Object.keys(pending).forEach(function (id) {
          pending[id].resolve({ ai: null, classic: null, quality: null });
          delete pending[id];
        });
      };
    } catch (e) {
      workerBroken = true;
      Q.aiState = 'error';
    }
    return worker;
  }

  /* Tải lười mô hình AI (gọi khi mở camera / nhập ảnh lần đầu).
     onProgress(ratio 0..1) để hiện tiến trình tải lần đầu. */
  Q.warmAI = function (onProgress) {
    if (onProgress) progressCbs.push(onProgress);
    var w = ensureWorker();
    if (!w) return Promise.resolve(false);
    if (Q.aiState === 'idle') Q.aiState = 'loading';
    w.postMessage({ type: 'init' });
    return Promise.resolve(true);
  };

  function prepareInputs(source, sw, sh, maxSide) {
    var c256 = Q.mkCanvas(256, 256);
    var ctx = c256.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, 256, 256);
    var d = ctx.getImageData(0, 0, 256, 256).data;
    var input = new Float32Array(3 * 256 * 256);
    for (var i = 0; i < 256 * 256; i++) {
      input[i] = d[i * 4] / 255;
      input[256 * 256 + i] = d[i * 4 + 1] / 255;
      input[2 * 256 * 256 + i] = d[i * 4 + 2] / 255;
    }
    var scale = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(8, Math.round(sw * scale)), h = Math.max(8, Math.round(sh * scale));
    var c = Q.mkCanvas(w, h);
    var ctx2 = c.getContext('2d', { willReadFrequently: true });
    ctx2.drawImage(source, 0, 0, w, h);
    var rgba = ctx2.getImageData(0, 0, w, h).data;
    return { input: input, rgba: rgba, w: w, h: h };
  }

  function workerDetect(source, sw, sh, mode) {
    var w = ensureWorker();
    if (!w) return Promise.resolve({ ai: null, classic: null, quality: null });
    var prep;
    try {
      prep = prepareInputs(source, sw, sh, mode === 'final' ? 760 : 560);
    } catch (e) {
      return Promise.resolve({ ai: null, classic: null, quality: null });
    }
    var id = ++seq;
    return new Promise(function (resolve) {
      var timer = setTimeout(function () {
        if (pending[id]) { delete pending[id]; resolve({ ai: null, classic: null, quality: null, timeout: true }); }
      }, mode === 'final' ? 30000 : 6000);
      pending[id] = {
        resolve: function (msg) { clearTimeout(timer); resolve(msg); }
      };
      try {
        w.postMessage(
          { type: 'detect', id: id, mode: mode, aiInput: prep.input.buffer, rgba: prep.rgba.buffer, width: prep.w, height: prep.h },
          [prep.input.buffer, prep.rgba.buffer]
        );
      } catch (e) {
        delete pending[id];
        clearTimeout(timer);
        resolve({ ai: null, classic: null, quality: null });
      }
    });
  }

  /* ---- Cổng hình học chung cho mọi ứng viên ---- */
  function quadMetrics(corners) {
    if (!corners || corners.length !== 4 || corners.some(function (p) { return !p; })) return null;
    var q = Q.orderCorners(corners.map(function (p) {
      return { x: Q.clamp(p.x, 0, 1), y: Q.clamp(p.y, 0, 1) };
    }));
    var area = 0, i;
    for (i = 0; i < 4; i++) {
      var a = q[i], b = q[(i + 1) % 4];
      area += a.x * b.y - b.x * a.y;
    }
    area = Math.abs(area / 2);
    var lens = q.map(function (p, idx) {
      var n = q[(idx + 1) % 4];
      return Math.hypot(n.x - p.x, n.y - p.y);
    });
    var angles = q.map(function (p, idx) {
      var a2 = q[(idx + 3) % 4], b2 = q[(idx + 1) % 4];
      var v1x = a2.x - p.x, v1y = a2.y - p.y, v2x = b2.x - p.x, v2y = b2.y - p.y;
      var den = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      return den ? Math.acos(Q.clamp((v1x * v2x + v1y * v2y) / den, -1, 1)) * 180 / Math.PI : 0;
    });
    var opp = Math.max(
      Math.max(lens[0], lens[2]) / Math.max(1e-6, Math.min(lens[0], lens[2])),
      Math.max(lens[1], lens[3]) / Math.max(1e-6, Math.min(lens[1], lens[3]))
    );
    var sideA = (lens[0] + lens[2]) / 2, sideB = (lens[1] + lens[3]) / 2;
    var aspect = Math.max(sideA, sideB) / Math.max(1e-6, Math.min(sideA, sideB));
    var touch = q.filter(function (p) {
      return p.x < 0.004 || p.x > 0.996 || p.y < 0.004 || p.y > 0.996;
    }).length;
    return { quad: q, area: area, angles: angles, opp: opp, aspect: aspect, touch: touch, lens: lens };
  }
  Q.quadMetrics = quadMetrics;

  function geometryOk(m, strict) {
    if (!m) return false;
    if (m.area < 0.08 || m.area > 0.995) return false;
    var lo = strict ? 58 : 48, hi = strict ? 122 : 132;
    if (m.angles.some(function (a) { return a < lo || a > hi; })) return false;
    if (m.opp > (strict ? 2.0 : 2.5)) return false;
    if (m.aspect > 3.4) return false;
    return true;
  }

  /* Chấm ứng viên về thang 0..1 để chọn; AI được ưu tiên nhẹ khi chắc */
  function candidateScore(cand) {
    if (!cand || !cand.corners) return -1;
    var m = quadMetrics(cand.corners);
    if (!geometryOk(m, false)) return -1;
    var base;
    if (cand.source === 'ai') {
      if (cand.minPeak < 0.28) return -1;
      base = 0.62 + 0.38 * Math.min(1, cand.minPeak / 0.85);
    } else if (cand.source === 'classic') {
      base = Math.min(0.84, (typeof cand.confidence === 'number' ? cand.confidence : 0.6) * 0.88);
    } else {
      base = (cand.score || 0) * 0.95;
    }
    /* Phạt nhẹ: góc lệch vuông, cạnh đối lệch, chạm biên, tỉ lệ lạ */
    var angleDev = m.angles.reduce(function (s, a) { return s + Math.abs(a - 90); }, 0) / 4;
    base -= Math.min(0.12, angleDev / 300);
    base -= Math.min(0.08, Math.max(0, m.opp - 1.4) * 0.06);
    base -= m.touch * 0.015;
    if (m.aspect > 1.9) base -= 0.05;
    cand.metrics = m;
    cand.finalScore = Math.round(base * 1000) / 1000;
    return cand.finalScore;
  }

  function pickBest(cands) {
    var scored = cands.filter(Boolean).map(function (c) {
      return { cand: c, score: candidateScore(c) };
    }).filter(function (x) { return x.score >= 0.5; });
    if (!scored.length) return null;
    scored.sort(function (a, b) { return b.score - a.score; });
    var best = scored[0];
    /* AI chắc và gần điểm nhất thì chọn AI (đo thực tế: góc AI bám mép hơn) */
    var ai = scored.find(function (x) { return x.cand.source === 'ai'; });
    if (ai && ai.cand.minPeak >= 0.3 && best.score - ai.score <= 0.18) best = ai;
    return {
      corners: best.cand.metrics.quad,
      score: best.score,
      source: best.cand.source,
      peaks: best.cand.peaks || null,
      minPeak: best.cand.minPeak != null ? best.cand.minPeak : null,
      metrics: best.cand.metrics
    };
  }

  /* Dò trực tiếp trong camera: chỉ worker (AI + cổ điển dự phòng) */
  Q.detectLive = function (source, sw, sh) {
    return workerDetect(source, sw, sh, 'live').then(function (res) {
      var best = pickBest([res.ai, res.classic]);
      return { best: best, ai: res.ai, classic: res.classic, quality: res.quality };
    });
  };

  /* Dò chốt trang trên ảnh đã chụp/nhập: AI + cổ điển thư viện + bộ dò
     tự viết, chọn ứng viên điểm cao qua cổng. Trả null nếu không chắc. */
  Q.detectFinal = function (source, sw, sh) {
    return workerDetect(source, sw, sh, 'final').then(function (res) {
      /* AI rất chắc thì khỏi chạy thêm bộ dò tự viết cho nhanh hàng loạt */
      if (res.ai && res.ai.corners && res.ai.minPeak >= 0.55) {
        var aiBest = pickBest([res.ai, res.classic]);
        if (aiBest) { aiBest.quality = res.quality; return aiBest; }
      }
      var ours = null;
      try {
        var found = Q.detectDocument(source, sw, sh, { maxSide: 640 });
        if (found && found.corners && !found.fullFrame) {
          ours = { source: 'ours', corners: found.corners, score: found.score };
        } else if (found && found.fullFrame) {
          ours = { source: 'ours', corners: found.corners, score: 0.7, fullFrame: true };
        }
      } catch (e) { /* bỏ qua */ }
      var best = pickBest([res.ai, res.classic, ours]);
      if (!best && res.quality && res.quality.mean > 175 && res.quality.darkRatio < 0.08) {
        /* Ảnh gần như toàn giấy sáng (trang đầy khung, góc ngoài ảnh):
           lấy toàn khung thay vì cắt 6% làm mất chữ rìa. */
        best = { corners: Q.fullCorners(), score: 0.55, source: 'fullframe', fullFrame: true };
      }
      if (!best && ours && ours.fullFrame) {
        best = { corners: Q.fullCorners(), score: 0.7, source: 'ours', fullFrame: true };
      }
      if (best) best.quality = res.quality;
      return best;
    }).catch(function () { return null; });
  };
})();
