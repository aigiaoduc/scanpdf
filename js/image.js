/* Quét Tài Liệu — xử lý ảnh: dò mép giấy, nắn phối cảnh, bộ màu, xoay trang
   Kiến trúc trang: originalBlob (gốc) + corners (0..1) -> warpedBlob (đã nắn, chưa lọc)
   + filter/intensity/rotation -> processedBlob (hiển thị/xuất). Xoay luôn render lại
   từ warpedBlob nên xoay 4 lần về đúng hướng ban đầu, không tích lũy méo. */
(function () {
  'use strict';
  var Q = window.Q;
  var MAX_EDGE = 2000;

  Q.FILTERS = [
    { id: 'original', label: 'Gốc' },
    { id: 'brighten', label: 'Làm sáng' },
    { id: 'vivid', label: 'Màu đậm' },
    { id: 'scan', label: 'Scan rõ nét' },
    { id: 'soft', label: 'Màu dịu' },
    { id: 'bw', label: 'Đen trắng' },
    { id: 'ink', label: 'Nét mực' },
    { id: 'gray', label: 'Thang xám' },
    { id: 'invert', label: 'Âm bản' }
  ];
  Q.INTENSITIES = { light: 0.6, medium: 1, strong: 1.5 };
  Q.PAPERS = {
    a4: { label: 'A4', wMm: 210, hMm: 297 },
    letter: { label: 'Letter', wMm: 216, hMm: 279 }
  };

  function mkCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  Q.mkCanvas = mkCanvas;

  /* ================= Dò 4 mép giấy ================= */
  function toGray(imgData) {
    var d = imgData.data, n = imgData.width * imgData.height, g = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var j = i * 4;
      g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    }
    return g;
  }
  function blurGray(g, w, h) {
    var out = new Float32Array(g.length);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var sum = 0, cnt = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) { sum += g[yy * w + xx]; cnt++; }
      }
      out[y * w + x] = sum / cnt;
    }
    return out;
  }
  function otsu(g) {
    var hist = new Array(256).fill(0), i, v;
    for (i = 0; i < g.length; i++) hist[Q.clamp(Math.round(g[i]), 0, 255)]++;
    var total = g.length, sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, max = -1, thr = 127;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; thr = i; }
    }
    return thr;
  }
  /* Bao lồi (Andrew monotone chain), points: [{x,y}] */
  function convexHull(points) {
    var pts = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    if (pts.length < 3) return pts;
    var cross = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
    var lower = [], upper = [], i, p;
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (i = pts.length - 1; i >= 0; i--) {
      p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }
  function polyArea(poly) {
    var a = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a / 2);
  }
  /* Giảm đa giác lồi xuống 4 điểm: bỏ dần điểm tạo tam giác nhỏ nhất (Visvalingam) */
  function approxQuad(hull) {
    var pts = hull.slice();
    var guard = 0;
    while (pts.length > 4 && guard++ < 4000) {
      var minI = -1, minA = Infinity;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        var area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        if (area < minA) { minA = area; minI = i; }
      }
      pts.splice(minI, 1);
    }
    return pts.length === 4 ? pts : null;
  }
  /* Sắp xếp 4 điểm thành [trái-trên, phải-trên, phải-dưới, trái-dưới] */
  Q.orderCorners = function (pts) {
    var bySum = pts.slice().sort(function (a, b) { return (a.x + a.y) - (b.x + b.y); });
    var tl = bySum[0], br = bySum[3];
    var rest = pts.filter(function (p) { return p !== tl && p !== br; });
    var tr = rest[0].x - rest[0].y > rest[1].x - rest[1].y ? rest[0] : rest[1];
    var bl = tr === rest[0] ? rest[1] : rest[0];
    return [tl, tr, br, bl];
  };
  function quadFromMask(mask, w, h) {
    /* Lấy điểm biên: điểm thuộc mask mà có hàng xóm ngoài mask; lấy mẫu thưa cho nhanh */
    var pts = [], step = Math.max(1, Math.floor(Math.min(w, h) / 160));
    for (var y = 0; y < h; y += step) for (var x = 0; x < w; x += step) {
      if (!mask[y * w + x]) continue;
      var edge = x === 0 || y === 0 || x >= w - step || y >= h - step ||
        !mask[y * w + Math.max(0, x - step)] || !mask[y * w + Math.min(w - 1, x + step)] ||
        !mask[Math.max(0, y - step) * w + x] || !mask[Math.min(h - 1, y + step) * w + x];
      if (edge) pts.push({ x: x, y: y });
    }
    if (pts.length < 20) return null;
    var hull = convexHull(pts);
    if (hull.length < 4) return null;
    var quad = approxQuad(hull);
    if (!quad) return null;
    var ordered = Q.orderCorners(quad);
    /* Chốt góc vào điểm cực trị của bao lồi: phép rút gọn đa giác ở trên có thể
       "ăn" mất góc giấy (góc bị kéo vào trong dọc theo cạnh), trong khi điểm
       cực trị theo từng hướng chéo nằm ngay tại góc giấy thật. Chỉ nhận khi
       4 điểm phân biệt, không lệch quá xa tứ giác rút gọn và diện tích tương đương. */
    var extreme = [null, null, null, null];
    var score = [
      function (p) { return -(p.x + p.y); }, /* trái-trên: x+y nhỏ nhất */
      function (p) { return p.x - p.y; },    /* phải-trên: x-y lớn nhất */
      function (p) { return p.x + p.y; },    /* phải-dưới: x+y lớn nhất */
      function (p) { return -(p.x - p.y); }  /* trái-dưới: x-y nhỏ nhất */
    ];
    hull.forEach(function (p) {
      for (var i = 0; i < 4; i++) {
        if (!extreme[i] || score[i](p) > score[i](extreme[i])) extreme[i] = p;
      }
    });
    var diag = Math.hypot(w, h), snapOk = true, seen = {};
    for (var i = 0; i < 4; i++) {
      var key = extreme[i].x + ',' + extreme[i].y;
      if (seen[key]) snapOk = false;
      seen[key] = 1;
      if (Math.hypot(extreme[i].x - ordered[i].x, extreme[i].y - ordered[i].y) > diag * 0.14) snapOk = false;
    }
    if (snapOk) {
      var ratio = polyArea(extreme) / Math.max(1, polyArea(ordered));
      if (ratio >= 0.8 && ratio <= 1.25) ordered = extreme;
    }
    var area = polyArea(ordered), frame = w * h;
    if (area < frame * 0.12 || area > frame * 0.985) return null;
    return { quad: ordered, area: area };
  }
  /* Dò mép trên canvas/ảnh bất kỳ -> corners chuẩn hóa 0..1 hoặc null */
  Q.detectCorners = function (source, sw, sh) {
    try {
      var scale = Math.min(1, 640 / Math.max(sw, sh));
      var w = Math.max(8, Math.round(sw * scale)), h = Math.max(8, Math.round(sh * scale));
      var c = mkCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(source, 0, 0, w, h);
      var g = blurGray(toGray(ctx.getImageData(0, 0, w, h)), w, h);
      var thr = otsu(g);
      var bright = new Uint8Array(w * h), dark = new Uint8Array(w * h), i, brightCount = 0;
      for (i = 0; i < g.length; i++) {
        bright[i] = g[i] > thr ? 1 : 0; dark[i] = g[i] <= thr ? 1 : 0;
        brightCount += bright[i];
      }
      /* Trang sáng chiếm gần hết khung (ảnh chụp thẳng đầy khung, ảnh chụp màn
         hình, trang PDF dựng thành ảnh): lấy toàn khung. Nếu không, vùng tối
         (chữ + khung viền) sẽ bị nhận nhầm thành "mép giấy" và cắt mất chữ
         ở rìa trang khi nắn. */
      if (brightCount / (w * h) > 0.8) return Q.fullCorners();
      /* Giấy thường sáng hơn nền: ưu tiên tứ giác vùng sáng; chỉ dùng vùng tối
         khi không thấy vùng sáng hợp lệ (bảng đen, giấy màu sẫm). */
      var brightQuad = quadFromMask(bright, w, h);
      var chosen = brightQuad || quadFromMask(dark, w, h);
      if (!chosen) return null;
      return chosen.quad.map(function (p) { return { x: Q.clamp(p.x / w, 0, 1), y: Q.clamp(p.y / h, 0, 1) }; });
    } catch (e) { return null; }
  };
  Q.insetCorners = function (m) {
    m = m == null ? 0.04 : m;
    return [{ x: m, y: m }, { x: 1 - m, y: m }, { x: 1 - m, y: 1 - m }, { x: m, y: 1 - m }];
  };
  Q.fullCorners = function () {
    return [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  };

  /* ================= Nắn phối cảnh (bilinear inverse mapping) ================= */
  Q.warpCanvas = function (img, corners) {
    var sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    var src = mkCanvas(sw, sh), sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(img, 0, 0);
    var sData = sctx.getImageData(0, 0, sw, sh).data;
    var px = corners.map(function (p) { return { x: p.x * (sw - 1), y: p.y * (sh - 1) }; });
    var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
    var outW = Math.round(Math.max(dist(px[0], px[1]), dist(px[3], px[2])));
    var outH = Math.round(Math.max(dist(px[0], px[3]), dist(px[1], px[2])));
    outW = Q.clamp(outW, 16, MAX_EDGE * 2); outH = Q.clamp(outH, 16, MAX_EDGE * 2);
    var longEdge = Math.max(outW, outH);
    if (longEdge > MAX_EDGE) {
      var k = MAX_EDGE / longEdge;
      outW = Math.round(outW * k); outH = Math.round(outH * k);
    }
    var out = mkCanvas(outW, outH), octx = out.getContext('2d');
    var oImg = octx.createImageData(outW, outH), od = oImg.data;
    var tl = px[0], tr = px[1], br = px[2], bl = px[3];
    for (var y = 0; y < outH; y++) {
      var v = outH === 1 ? 0 : y / (outH - 1);
      /* Điểm trên cạnh trái/phải tại v */
      var lx = tl.x + (bl.x - tl.x) * v, ly = tl.y + (bl.y - tl.y) * v;
      var rx = tr.x + (br.x - tr.x) * v, ry = tr.y + (br.y - tr.y) * v;
      for (var x = 0; x < outW; x++) {
        var u = outW === 1 ? 0 : x / (outW - 1);
        var sx = lx + (rx - lx) * u, sy = ly + (ry - ly) * u;
        var x0 = Math.floor(sx), y0 = Math.floor(sy);
        var fx = sx - x0, fy = sy - y0;
        var oi = (y * outW + x) * 4;
        for (var ch = 0; ch < 3; ch++) {
          var p00 = sData[(Q.clamp(y0, 0, sh - 1) * sw + Q.clamp(x0, 0, sw - 1)) * 4 + ch];
          var p10 = sData[(Q.clamp(y0, 0, sh - 1) * sw + Q.clamp(x0 + 1, 0, sw - 1)) * 4 + ch];
          var p01 = sData[(Q.clamp(y0 + 1, 0, sh - 1) * sw + Q.clamp(x0, 0, sw - 1)) * 4 + ch];
          var p11 = sData[(Q.clamp(y0 + 1, 0, sh - 1) * sw + Q.clamp(x0 + 1, 0, sw - 1)) * 4 + ch];
          od[oi + ch] = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
        }
        od[oi + 3] = 255;
      }
    }
    octx.putImageData(oImg, 0, 0);
    return out;
  };

  /* ================= Bộ màu ================= */
  function applyFilterData(imgData, filter, k) {
    var d = imgData.data, n = d.length;
    if (filter === 'original') return imgData;
    var i, r, g, b, gray;
    if (filter === 'bw' || filter === 'ink') {
      /* Ngưỡng Otsu trên thang xám */
      var hist = new Array(256).fill(0), total = n / 4;
      for (i = 0; i < n; i += 4) hist[Q.clamp(Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]), 0, 255)]++;
      var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
      var sumB = 0, wB = 0, max = -1, thr = 150;
      for (i = 0; i < 256; i++) {
        wB += hist[i]; if (!wB) continue;
        var wF = total - wB; if (!wF) break;
        sumB += i * hist[i];
        var mB = sumB / wB, mF = (sum - sumB) / wF;
        var between = wB * wF * (mB - mF) * (mB - mF);
        if (between > max) { max = between; thr = i; }
      }
      var soft = filter === 'ink' ? 26 * k : 2;
      var inkVal = filter === 'ink' ? 28 : 0;
      for (i = 0; i < n; i += 4) {
        gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        var t = Q.clamp((gray - (thr - soft)) / (2 * soft + 1), 0, 1);
        var val = inkVal + (255 - inkVal) * t;
        d[i] = d[i + 1] = d[i + 2] = val;
      }
      return imgData;
    }
    for (i = 0; i < n; i += 4) {
      r = d[i]; g = d[i + 1]; b = d[i + 2];
      gray = 0.299 * r + 0.587 * g + 0.114 * b;
      switch (filter) {
        case 'brighten': {
          var f = 1 + 0.22 * k, add = 14 * k;
          r = r * f + add; g = g * f + add; b = b * f + add; break;
        }
        case 'vivid': {
          var sat = 1 + 0.55 * k, con = 1 + 0.18 * k;
          r = gray + (r - gray) * sat; g = gray + (g - gray) * sat; b = gray + (b - gray) * sat;
          r = (r - 128) * con + 128; g = (g - 128) * con + 128; b = (b - 128) * con + 128; break;
        }
        case 'scan': {
          /* Làm trắng nền giấy, đậm chữ, giữ chút màu */
          var desat = 0.55 * k;
          r = r + (gray - r) * desat; g = g + (gray - g) * desat; b = b + (gray - b) * desat;
          var lo = 42 * k, hi = 255 - 58 * k;
          var stretch = function (v) { return (v - lo) * 255 / Math.max(1, hi - lo); };
          r = stretch(r); g = stretch(g); b = stretch(b);
          var boost = function (v) { return v > 205 ? v + (255 - v) * 0.55 * k : v; };
          r = boost(r); g = boost(g); b = boost(b); break;
        }
        case 'soft': {
          var s2 = 1 - 0.35 * k;
          r = gray + (r - gray) * s2; g = gray + (g - gray) * s2; b = gray + (b - gray) * s2;
          r = r * (1 + 0.08 * k) + 10 * k; g = g * (1 + 0.08 * k) + 10 * k; b = b * (1 + 0.08 * k) + 12 * k; break;
        }
        case 'gray': {
          var c2 = 1 + 0.12 * k, gv = (gray - 128) * c2 + 128 + 6 * k;
          r = g = b = gv; break;
        }
        case 'invert': {
          r = 255 - r; g = 255 - g; b = 255 - b; break;
        }
      }
      d[i] = Q.clamp(r, 0, 255); d[i + 1] = Q.clamp(g, 0, 255); d[i + 2] = Q.clamp(b, 0, 255);
    }
    return imgData;
  }
  /* Áp bộ màu lên canvas nguồn, trả canvas mới */
  Q.filterCanvas = function (sourceCanvas, filter, intensity) {
    var k = Q.INTENSITIES[intensity] || 1;
    var c = mkCanvas(sourceCanvas.width, sourceCanvas.height);
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(sourceCanvas, 0, 0);
    if (filter !== 'original') {
      var data = ctx.getImageData(0, 0, c.width, c.height);
      ctx.putImageData(applyFilterData(data, filter, k), 0, 0);
    }
    return c;
  };
  Q.rotateCanvas = function (sourceCanvas, rotation) {
    var rot = ((rotation % 360) + 360) % 360;
    if (!rot) {
      var copy = mkCanvas(sourceCanvas.width, sourceCanvas.height);
      copy.getContext('2d').drawImage(sourceCanvas, 0, 0);
      return copy;
    }
    var swap = rot === 90 || rot === 270;
    var c = mkCanvas(swap ? sourceCanvas.height : sourceCanvas.width, swap ? sourceCanvas.width : sourceCanvas.height);
    var ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(rot * Math.PI / 180);
    ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
    return c;
  };

  /* ================= Tự xoay thẳng theo hướng dòng chữ (deskew) =================
     Ảnh chụp thật thường sách/tài liệu mở chiếm gần hết khung, dò mép giấy
     không tách được trang nên chữ vẫn nghiêng chéo sau khi nắn. Ước lượng
     góc nghiêng của dòng chữ bằng projection profile trên điểm cạnh:
     góc nào làm các dòng chữ dồn thành hàng ngang rõ nhất thì đó là góc
     nghiêng. Chỉ xoay khi góc đủ lớn và đỉnh điểm đủ rõ để không xoay bừa
     trang đã thẳng. */
  Q.estimateSkew = function (sourceCanvas) {
    try {
      var sw = sourceCanvas.width, sh = sourceCanvas.height;
      var scale = Math.min(1, 800 / Math.max(sw, sh));
      var w = Math.max(8, Math.round(sw * scale)), h = Math.max(8, Math.round(sh * scale));
      var c = mkCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(sourceCanvas, 0, 0, w, h);
      var g = blurGray(toGray(ctx.getImageData(0, 0, w, h)), w, h);
      var mag = new Float32Array(w * h), hist = new Array(512).fill(0), x, y, i, m;
      for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        m = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]);
        mag[i] = m;
        hist[Math.min(511, Math.round(m))]++;
      }
      /* Ngưỡng cạnh: phân vị 92 — điểm cạnh chữ chiếm ưu thế */
      var target = w * h * 0.92, acc = 0, thr = 20;
      for (i = 0; i < 512; i++) { acc += hist[i]; if (acc >= target) { thr = Math.max(12, i); break; } }
      var pts = [];
      for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
        if (mag[y * w + x] > thr) pts.push(x - w / 2, y - h / 2);
      }
      var n = pts.length / 2;
      if (n < 800) return null;
      var stride = Math.max(1, Math.floor(n / 50000));
      var score = function (deg) {
        var a = deg * Math.PI / 180, sin = Math.sin(a), cos = Math.cos(a);
        var bins = {}, minB = Infinity, maxB = -Infinity, j, r, b;
        for (j = 0; j < n; j += stride) {
          r = -pts[j * 2] * sin + pts[j * 2 + 1] * cos;
          b = Math.round(r / 2);
          bins[b] = (bins[b] || 0) + 1;
          if (b < minB) minB = b;
          if (b > maxB) maxB = b;
        }
        var len = maxB - minB + 1, arr = new Float64Array(len), k;
        for (k = 0; k < len; k++) arr[k] = bins[minB + k] || 0;
        /* Làm mượt histogram 2 lượt để tránh đỉnh giả do lưới điểm nguyên */
        for (var pass = 0; pass < 2; pass++) {
          var sm = new Float64Array(len);
          for (k = 0; k < len; k++) {
            sm[k] = 0.25 * (k > 0 ? arr[k - 1] : 0) + 0.5 * arr[k] + 0.25 * (k < len - 1 ? arr[k + 1] : 0);
          }
          arr = sm;
        }
        var s = 0;
        for (k = 1; k < len; k++) { var d = arr[k] - arr[k - 1]; s += d * d; }
        return s;
      };
      var best = 0, bestScore = -1, deg, sc;
      for (deg = -45; deg <= 45; deg += 1) {
        sc = score(deg);
        if (sc > bestScore) { bestScore = sc; best = deg; }
      }
      for (deg = best - 1.5; deg <= best + 1.5; deg += 0.25) {
        sc = score(deg);
        if (sc > bestScore) { bestScore = sc; best = deg; }
      }
      var ratio = bestScore / Math.max(1e-9, score(0));
      return { angle: best, ratio: ratio };
    } catch (e) { return null; }
  };
  /* Xoay canvas cho dòng chữ nằm ngang nếu nghiêng rõ; trả {canvas, appliedDeg}
     appliedDeg là góc đã xoay (dương = xoay theo chiều kim đồng hồ). */
  Q.deskewCanvas = function (sourceCanvas) {
    var est = Q.estimateSkew(sourceCanvas);
    if (!est || Math.abs(est.angle) < 2.5 || Math.abs(est.angle) > 40 || est.ratio < 1.6) {
      return { canvas: sourceCanvas, appliedDeg: 0, estimate: est };
    }
    var rot = -est.angle;
    var rad = rot * Math.PI / 180;
    var cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    var nw = Math.round(sourceCanvas.width * cos + sourceCanvas.height * sin);
    var nh = Math.round(sourceCanvas.width * sin + sourceCanvas.height * cos);
    var c = mkCanvas(nw, nh), ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(rad);
    ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
    return { canvas: c, appliedDeg: Math.round(rot * 10) / 10, estimate: est };
  };

  /* ================= Trang tài liệu ================= */
  Q.newPage = function (fields) {
    return Object.assign({
      id: Q.uid(), originalBlob: null, warpedBlob: null, processedBlob: null,
      corners: Q.fullCorners(), filter: 'scan', intensity: 'medium',
      rotation: 0, skewDeg: 0, paper: { type: 'keep', wMm: 210, hMm: 297 },
      width: 0, height: 0
    }, fields || {});
  };
  /* Render ảnh hiển thị từ warpedBlob + filter + rotation, lưu cache processedBlob */
  Q.renderPage = function (page) {
    var src = page.warpedBlob || page.originalBlob;
    if (!src) return Promise.reject(new Error('no-image'));
    return Q.loadImage(src).then(function (img) {
      var base = mkCanvas(img.naturalWidth, img.naturalHeight);
      base.getContext('2d').drawImage(img, 0, 0);
      Q.releaseImage(img);
      var filtered = Q.filterCanvas(base, page.filter, page.intensity);
      var rotated = Q.rotateCanvas(filtered, page.rotation);
      page.width = rotated.width; page.height = rotated.height;
      return Q.canvasBlob(rotated, 'image/jpeg', 0.88).then(function (blob) {
        page.processedBlob = blob;
        return blob;
      });
    });
  };
  /* Nắn lại từ ảnh gốc theo corners rồi render */
  Q.rewarpPage = function (page) {
    return Q.loadImage(page.originalBlob).then(function (img) {
      var warped = Q.warpCanvas(img, page.corners);
      Q.releaseImage(img);
      var straight = Q.deskewCanvas(warped);
      page.skewDeg = straight.appliedDeg;
      return Q.canvasBlob(straight.canvas, 'image/jpeg', 0.9);
    }).then(function (blob) {
      page.warpedBlob = blob;
      return Q.renderPage(page);
    });
  };
  /* Tạo trang từ một Blob ảnh: dò mép -> nắn -> lọc Scan rõ nét */
  Q.pageFromImageBlob = function (blob, opts) {
    opts = opts || {};
    return Q.loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var corners = opts.corners || (opts.noDetect ? Q.fullCorners() : (Q.detectCorners(img, w, h) || Q.insetCorners(0.04)));
      var warpedRaw = Q.warpCanvas(img, corners);
      Q.releaseImage(img);
      /* Nắn xong vẫn nghiêng (sách mở chiếm hết khung) thì tự xoay thẳng */
      var straight = opts.noDetect ? { canvas: warpedRaw, appliedDeg: 0 } : Q.deskewCanvas(warpedRaw);
      var warped = straight.canvas;
      /* Ảnh gốc thu nhỏ nếu quá lớn để nhẹ bộ nhớ, vẫn đủ nắn lại */
      return normalizeOriginal(blob).then(function (origBlob) {
        return Q.canvasBlob(warped, 'image/jpeg', 0.9).then(function (warpedBlob) {
          var page = Q.newPage({
            originalBlob: origBlob, warpedBlob: warpedBlob, corners: corners,
            skewDeg: straight.appliedDeg,
            filter: opts.filter || 'scan', intensity: opts.intensity || 'medium'
          });
          return Q.renderPage(page).then(function () { return page; });
        });
      });
    });
  };
  function normalizeOriginal(blob) {
    return Q.loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight, long = Math.max(w, h);
      if (long <= 2600 && /jpeg|jpg/.test(blob.type || '')) { Q.releaseImage(img); return blob; }
      var k = Math.min(1, 2600 / long);
      var c = mkCanvas(w * k, h * k);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      Q.releaseImage(img);
      return Q.canvasBlob(c, 'image/jpeg', 0.9);
    }).catch(function () { return blob; });
  }
  Q.normalizeOriginal = normalizeOriginal;

  /* Ảnh thu nhỏ (dataURL) cho thumbnail tài liệu/trang */
  Q.thumbDataURL = function (blob, maxW) {
    if (!blob) return Promise.resolve('');
    return Q.loadImage(blob).then(function (img) {
      var k = Math.min(1, (maxW || 260) / img.naturalWidth);
      var c = mkCanvas(img.naturalWidth * k, img.naturalHeight * k);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      Q.releaseImage(img);
      return c.toDataURL('image/jpeg', 0.75);
    }).catch(function () { return ''; });
  };
  Q.refreshDocThumb = function (doc) {
    var first = doc.pages && doc.pages[0];
    if (!first) { doc.thumb = ''; return Promise.resolve(doc); }
    return Q.thumbDataURL(first.processedBlob || first.warpedBlob, 260).then(function (t) {
      doc.thumb = t; return doc;
    });
  };

  /* ================= Trang văn bản (nhập Word/Excel/PowerPoint) ================= */
  /* Vẽ nội dung chữ lên canvas khổ A4, trả danh sách {canvas} theo từng trang */
  Q.textToPages = function (rawText, opts) {
    opts = opts || {};
    var W = 1240, H = 1754, margin = 96, lineH = 52, fontPx = 34;
    var measure = mkCanvas(10, 10).getContext('2d');
    measure.font = fontPx + 'px system-ui, "Segoe UI", Roboto, sans-serif';
    var maxW = W - margin * 2;
    var wrapLine = function (line) {
      if (!line.trim()) return [''];
      var words = line.split(/\s+/), out = [], cur = '';
      words.forEach(function (word) {
        var test = cur ? cur + ' ' + word : word;
        if (measure.measureText(test).width > maxW && cur) { out.push(cur); cur = word; }
        else cur = test;
      });
      if (cur) out.push(cur);
      return out;
    };
    var allLines = [];
    String(rawText || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (l) {
      wrapLine(l).forEach(function (w) { allLines.push(w); });
    });
    var perPage = Math.floor((H - margin * 2) / lineH);
    var pages = [];
    for (var i = 0; i < Math.max(1, allLines.length); i += perPage) {
      var slice = allLines.slice(i, i + perPage);
      var c = mkCanvas(W, H), ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#16121f';
      ctx.font = fontPx + 'px system-ui, "Segoe UI", Roboto, sans-serif';
      ctx.textBaseline = 'top';
      slice.forEach(function (text, idx) {
        if (text) ctx.fillText(text, margin, margin + idx * lineH);
      });
      pages.push({ canvas: c, width: W, height: H });
      if (!allLines.length) break;
    }
    return pages;
  };
  Q.pageFromText = function (rawText) {
    var rendered = Q.textToPages(rawText);
    return Promise.all(rendered.map(function (r) {
      return Q.canvasBlob(r.canvas, 'image/jpeg', 0.9).then(function (blob) {
        var page = Q.newPage({
          originalBlob: blob, warpedBlob: blob, processedBlob: blob,
          corners: Q.fullCorners(), filter: 'original',
          width: r.width, height: r.height
        });
        return page;
      });
    }));
  };
})();
