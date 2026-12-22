/* Quét Tài Liệu — worker dò mép giấy (v1.4.0)
   Ba lớp, chạy ngoài luồng giao diện:
   1. AI DocAligner LCNet100 (Apache-2.0, DocsaidLab) qua ONNX Runtime Web
      (MIT, Microsoft) — bắt góc trang đơn tốt nhất, kể cả tương phản thấp.
   2. Thư viện cổ điển @quannqit/doc-scanner 0.2.3 (MIT) — dự phòng khi
      AI không chắc (sách mở, góc bị cắt khỏi khung...).
   3. Cổng chất lượng khung hình tự viết: nét/chói/tối/mờ + chữ ký độ sáng
      để nhận biết lật trang.
   Mô hình + runtime tải lười lần đầu (có báo tiến trình), sau đó service
   worker giữ trong cache riêng để dùng offline và không tải lại khi app
   cập nhật phiên bản. GitHub Pages không đặt được COOP/COEP nên chạy
   đơn luồng (numThreads = 1). */
import * as ort from '../lib/ai/ort.wasm.min.mjs';
import { detectDocument as dsDetect } from '../lib/doc-scanner/detect.js';

const MODEL_URL = new URL('../lib/ai/docaligner-lcnet100.onnx', import.meta.url).href;
const WASM_URL = new URL('../lib/ai/ort-wasm-simd-threaded.wasm', import.meta.url).href;
const WASM_DIR = new URL('../lib/ai/', import.meta.url).href;

let session = null;
let initPromise = null;
let aiBroken = false;

const AI_CACHE = 'quet-tai-lieu-ai-v1';
async function fetchWithProgress(url, onProgress) {
  /* Cache riêng bền qua cập nhật phiên bản app */
  try {
    const cache = await caches.open(AI_CACHE);
    const hit = await cache.match(url);
    if (hit) {
      const buf = await hit.arrayBuffer();
      onProgress(buf.byteLength, buf.byteLength);
      return buf;
    }
  } catch (e) { /* Cache API không có thì tải mạng như thường */ }
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !res.body.getReader) {
    const buf = await res.arrayBuffer();
    onProgress(buf.byteLength, total || buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress(received, total);
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  try {
    const cache = await caches.open(AI_CACHE);
    await cache.put(url, new Response(out.slice().buffer, {
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(received) }
    }));
  } catch (e) { /* không cache được vẫn dùng tiếp */ }
  return out.buffer;
}

function initAI() {
  if (session) return Promise.resolve(true);
  if (aiBroken) return Promise.resolve(false);
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const sizes = { model: 4767987, wasm: 11246032 };
    const got = { model: 0, wasm: 0 };
    const report = () => {
      const total = sizes.model + sizes.wasm;
      const done = Math.min(got.model, sizes.model) + Math.min(got.wasm, sizes.wasm);
      self.postMessage({ type: 'ai-progress', ratio: total ? done / total : 0, received: done, total });
    };
    const [modelBuf, wasmBuf] = await Promise.all([
      fetchWithProgress(MODEL_URL, (r) => { got.model = r; report(); }),
      fetchWithProgress(WASM_URL, (r) => { got.wasm = r; report(); })
    ]);
    ort.env.wasm.wasmPaths = WASM_DIR;
    ort.env.wasm.wasmBinary = wasmBuf;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    session = await ort.InferenceSession.create(modelBuf, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    });
    self.postMessage({ type: 'ai-ready' });
    return true;
  })().catch((err) => {
    aiBroken = true;
    self.postMessage({ type: 'ai-error', message: String(err && err.message || err) });
    return false;
  });
  return initPromise;
}

/* Centroid thành phần liên thông lớn nhất trong mặt nạ nhị phân */
function largestCentroid(mask, w, h) {
  const label = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  let best = null;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    let sp = 0, area = 0, sx = 0, sy = 0;
    stack[sp++] = s; label[s] = s;
    while (sp > 0) {
      const cur = stack[--sp], x = cur % w, y = (cur / w) | 0;
      area++; sx += x; sy += y;
      if (x > 0 && mask[cur - 1] && label[cur - 1] < 0) { label[cur - 1] = s; stack[sp++] = cur - 1; }
      if (x < w - 1 && mask[cur + 1] && label[cur + 1] < 0) { label[cur + 1] = s; stack[sp++] = cur + 1; }
      if (y > 0 && mask[cur - w] && label[cur - w] < 0) { label[cur - w] = s; stack[sp++] = cur - w; }
      if (y < h - 1 && mask[cur + w] && label[cur + w] < 0) { label[cur + w] = s; stack[sp++] = cur + w; }
    }
    if (!best || area > best.area) best = { area, x: sx / area, y: sy / area };
  }
  return best;
}

/* input: Float32Array NCHW 1x3x256x256, RGB/255 (đúng tiền xử lý DocAligner) */
async function aiDetect(input) {
  if (!(await initAI())) return null;
  const t0 = performance.now();
  const out = await session.run({ img: new ort.Tensor('float32', input, [1, 3, 256, 256]) });
  const ms = performance.now() - t0;
  const heat = out.heatmap;
  const H = heat.dims[2], W = heat.dims[3], data = heat.data;
  const corners = [], peaks = [];
  for (let k = 0; k < 4; k++) {
    const off = k * H * W;
    let peak = 0;
    const mask = new Uint8Array(H * W);
    for (let i = 0; i < H * W; i++) {
      const v = data[off + i];
      if (v > peak) peak = v;
      mask[i] = v >= 0.3 ? 1 : 0;
    }
    peaks.push(Math.round(peak * 1000) / 1000);
    const cen = largestCentroid(mask, W, H);
    corners.push(cen ? { x: (cen.x + 0.5) / W, y: (cen.y + 0.5) / H } : null);
  }
  const found = corners.every(Boolean);
  return {
    source: 'ai',
    corners: found ? corners : null,
    peaks,
    minPeak: Math.min.apply(null, peaks),
    meanPeak: peaks.reduce((a, b) => a + b, 0) / 4,
    ms: Math.round(ms)
  };
}

/* Cổ điển @quannqit/doc-scanner trên RGBA (tối đa ~720px) */
function classicDetect(rgba, w, h, mode) {
  const t0 = performance.now();
  try {
    const img = { data: new Uint8ClampedArray(rgba), width: w, height: h };
    let res = dsDetect(img, mode === 'final'
      ? { workSize: 400, refineSize: 1000 }
      : { workSize: 360, refineSize: 560 });
    /* Đo thực tế: workSize 300 cứu được một số ca mặc định trả null */
    if (!res && mode === 'final') {
      res = dsDetect(img, { workSize: 300, refineSize: 760 });
    }
    if (!res || !res.corners) return { source: 'classic', corners: null, ms: Math.round(performance.now() - t0) };
    return {
      source: 'classic',
      corners: res.corners.map((p) => ({ x: p.x / w, y: p.y / h })),
      confidence: typeof res.confidence === 'number' ? res.confidence : null,
      ms: Math.round(performance.now() - t0)
    };
  } catch (e) {
    return { source: 'classic', corners: null, ms: Math.round(performance.now() - t0) };
  }
}



/* Chất lượng khung hình: nét (phương sai Laplacian), sáng trung bình,
   tỉ lệ chói (>245) / tối (<25), chữ ký độ sáng lưới 12x10 để nhận lật trang */
function frameQuality(rgba, w, h) {
  const data = new Uint8ClampedArray(rgba);
  const gray = new Float32Array(w * h);
  let sum = 0, glare = 0, dark = 0;
  for (let i = 0; i < w * h; i++) {
    const g = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    gray[i] = g; sum += g;
    if (g > 245) glare++;
    if (g < 25) dark++;
  }
  let lapSum = 0, lapSq = 0, lapN = 0;
  const step = Math.max(1, Math.floor(Math.min(w, h) / 240));
  for (let y = step; y < h - step; y += step) {
    for (let x = step; x < w - step; x += step) {
      const i = y * w + x;
      const lap = gray[i - step] + gray[i + step] + gray[i - step * w] + gray[i + step * w] - 4 * gray[i];
      lapSum += lap; lapSq += lap * lap; lapN++;
    }
  }
  const lapMean = lapN ? lapSum / lapN : 0;
  const sharpness = lapN ? lapSq / lapN - lapMean * lapMean : 0;
  const sig = [];
  for (let gy = 0; gy < 10; gy++) {
    for (let gx = 0; gx < 12; gx++) {
      const x0 = Math.floor(gx * w / 12), x1 = Math.floor((gx + 1) * w / 12);
      const y0 = Math.floor(gy * h / 10), y1 = Math.floor((gy + 1) * h / 10);
      let s = 0, n = 0;
      for (let y = y0; y < y1; y += 4) for (let x = x0; x < x1; x += 4) { s += gray[y * w + x]; n++; }
      sig.push(n ? Math.round(s / n) : 0);
    }
  }
  return {
    mean: Math.round(sum / (w * h)),
    glareRatio: Math.round(glare / (w * h) * 1000) / 1000,
    darkRatio: Math.round(dark / (w * h) * 1000) / 1000,
    sharpness: Math.round(sharpness),
    signature: sig
  };
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'init') {
    const ok = await initAI();
    self.postMessage({ type: 'init-done', ok });
    return;
  }
  if (msg.type !== 'detect') return;
  const { id, mode, aiInput, rgba, width, height } = msg;
  try {
    const quality = frameQuality(rgba, width, height);
    const ai = aiInput ? await aiDetect(new Float32Array(aiInput)) : null;
    let classic = null;
    /* Live: AI chắc thì khỏi chạy cổ điển cho nhanh; final: chạy cả hai để so */
    const aiSure = ai && ai.corners && ai.minPeak >= (mode === 'final' ? 0.55 : 0.3);
    if (mode === 'final' || !aiSure) classic = classicDetect(rgba, width, height, mode);
    self.postMessage({ type: 'detect-done', id, ai, classic, quality });
  } catch (err) {
    self.postMessage({ type: 'detect-done', id, ai: null, classic: null, quality: null, error: String(err && err.message || err) });
  }
};
