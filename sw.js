/*
 * Quét Tài Liệu — Service Worker (PWA offline + tự cập nhật)
 * Thầy Trần Hồng Quân · aigiaoduc.io.vn
 *
 * CÁCH CẬP NHẬT BẢN MỚI:
 *   1. Thay các file mới (index.html / css / js / lib ...).
 *   2. Tăng VERSION ở dòng dưới, ví dụ 'quet-tai-lieu-v1.3.0' -> 'quet-tai-lieu-v1.3.1'
 *      (bắt buộc đổi VERSION thì trình duyệt mới coi đây là bản service worker mới,
 *       tải lại app shell và xóa cache cũ).
 *   3. Commit + push lên GitHub Pages.
 *   Người dùng KHÔNG cần xóa cache thủ công: app tự kiểm tra bản mới khi mở,
 *   định kỳ và khi quay lại tab; có bản mới thì hiện thông báo
 *   "Đã có phiên bản mới" với nút "Cập nhật ngay" / "Để sau". Bấm Cập nhật
 *   ngay -> trang gửi SKIP_WAITING -> worker mới kích hoạt, xóa cache cũ,
 *   trang tải lại một lần vào bản mới (tài liệu IndexedDB giữ nguyên).
 *   Mã app phục vụ cache-first theo VERSION nên bản đang dùng ổn định cho
 *   tới khi người dùng bấm cập nhật; vì vậy BẮT BUỘC tăng VERSION mỗi lần
 *   đẩy bản mới.
 *
 * Giao tiếp với trang (postMessage):
 *   - { type: 'CACHE_ALL' }     -> tải + cache toàn bộ app shell và thư viện
 *                                  để dùng offline; xong gửi lại cho client đã yêu cầu:
 *                                  { type: 'CACHE_ALL_DONE', ok, cached, failed: [...] }
 *   - { type: 'SKIP_WAITING' }  -> kích hoạt ngay bản service worker đang chờ.
 */

const VERSION = 'quet-tai-lieu-v1.4.0';
const CACHE_NAME = VERSION;
const CACHE_PREFIX = 'quet-tai-lieu-';
/* Cache mô hình AI riêng: KHÔNG xóa khi app cập nhật phiên bản, để
 * người dùng không phải tải lại ~16 MB mô hình + runtime mỗi bản mới. */
const AI_CACHE = 'quet-tai-lieu-ai-v1';

/* App shell: khung ứng dụng + icon. Đường dẫn tương đối theo vị trí sw.js
 * (gốc thư mục app) nên chạy đúng cả khi đăng ở thư mục con của GitHub Pages. */
const APP_SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/util.js',
  './js/icons.js',
  './js/db.js',
  './js/image.js',
  './js/detect-client.js',
  './js/detect-worker.js',
  './js/camera.js',
  './js/editor.js',
  './js/export.js',
  './js/pdftools.js',
  './js/import.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './assets/icon-coffee.webp',
  './assets/qr-ung-ho-ca-phe.png',
];

/* Thư viện đóng gói sẵn trong lib/ (dùng offline), khớp đúng
 * danh sách file thật trong lib/VENDOR.md. */
const LIB_FILES = [
  './lib/doc-scanner/detect.js',
  './lib/doc-scanner/edges.js',
  './lib/doc-scanner/geometry.js',
  './lib/doc-scanner/image.js',
  './lib/pdf.min.js',
  './lib/pdf.worker.min.js',
  './lib/pdf-lib.min.js',
  './lib/jszip.min.js',
  './lib/mammoth.browser.min.js',
  './lib/xlsx.full.min.js',
];

const PRECACHE_URLS = APP_SHELL.concat(LIB_FILES);

/* Mô hình AI + runtime: tải lười khi mở camera/nhập ảnh lần đầu, giữ
 * trong AI_CACHE để dùng offline; nút "Dùng ngoại tuyến" tải sẵn luôn. */
const AI_FILES = [
  './lib/ai/docaligner-lcnet100.onnx',
  './lib/ai/ort.wasm.min.mjs',
  './lib/ai/ort-wasm-simd-threaded.mjs',
  './lib/ai/ort-wasm-simd-threaded.wasm',
];

/* Tải một URL và đưa vào cache. Trả về true nếu cache thành công.
 * Dùng cache: 'reload' để bỏ qua HTTP cache của trình duyệt, luôn lấy bản
 * mới nhất trên máy chủ khi precache / CACHE_ALL. */
async function fetchAndCache(cache, url) {
  const request = new Request(url, { cache: 'reload' });
  const response = await fetch(request);
  if (!response || !response.ok) {
    throw new Error('HTTP ' + (response ? response.status : 'no-response') + ' ' + url);
  }
  await cache.put(url, response.clone());
  return true;
}

/* Cache một danh sách URL bằng allSettled: từng file lỗi/thiếu không làm
 * hỏng cả quá trình. Trả về { cached, failed }. */
async function cacheUrls(urls, cacheName) {
  const cache = await caches.open(cacheName || CACHE_NAME);
  const results = await Promise.allSettled(urls.map((url) => fetchAndCache(cache, url)));
  const failed = [];
  let cached = 0;
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') cached += 1;
    else failed.push(urls[i]);
  });
  return { cached, failed };
}

/* ---- Cài đặt: precache app shell + thư viện rồi CHỜ người dùng bấm
 * "Cập nhật ngay" (trang gửi SKIP_WAITING). Không tự skipWaiting để app
 * hiện thông báo cập nhật thay vì tự đổi bản giữa chừng. Lần cài đầu tiên
 * không có worker cũ nên trình duyệt tự kích hoạt ngay. ---- */
self.addEventListener('install', (event) => {
  event.waitUntil(cacheUrls(PRECACHE_URLS));
});

/* ---- Kích hoạt: xóa cache của các phiên bản cũ của app này, nhận quyền
 * điều khiển các tab đang mở ngay (không xóa cache của app khác cùng origin,
 * ví dụ các app khác trên cùng tài khoản GitHub Pages). ---- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME && key !== AI_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* ---- Nhận lệnh từ trang ---- */
self.addEventListener('message', (event) => {
  const data = event.data || {};

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'CACHE_ALL') {
    const reply = (message) => {
      /* Ưu tiên trả qua MessageChannel nếu trang có gửi port, không thì
       * gửi thẳng cho client đã yêu cầu. */
      if (event.ports && event.ports[0]) event.ports[0].postMessage(message);
      else if (event.source) event.source.postMessage(message);
    };
    event.waitUntil(
      (async () => {
        try {
          const main = await cacheUrls(PRECACHE_URLS);
          const ai = await cacheUrls(AI_FILES, AI_CACHE);
          const cached = main.cached + ai.cached;
          const failed = main.failed.concat(ai.failed);
          reply({ type: 'CACHE_ALL_DONE', ok: failed.length === 0, cached, failed });
        } catch (err) {
          reply({
            type: 'CACHE_ALL_DONE',
            ok: false,
            cached: 0,
            failed: PRECACHE_URLS.slice(),
          });
        }
      })()
    );
  }
});

/* ---- Chiến lược fetch ----
 * Chỉ xử lý GET cùng origin; request khác origin để trình duyệt tự xử lý.
 *
 * Mọi tài nguyên của app: cache-first theo VERSION đang kích hoạt. Bản mới
 * nằm ở worker "waiting" cùng cache riêng của nó; người dùng bấm
 * "Cập nhật ngay" mới chuyển sang bản mới, nên không bao giờ trộn file
 * cũ/mới và nút "Để sau" có ý nghĩa thật. Thiếu trong cache mới tải mạng
 * rồi lưu cache cho lần sau (runtime cache). */
async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // khác origin: bỏ qua

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match('./index.html', { ignoreSearch: true })) ||
          (await cache.match('./', { ignoreSearch: true }));
        if (cached) return cached;
        return networkFirst(request);
      })()
    );
    return;
  }

  /* File AI: cache riêng bền qua các phiên bản app */
  if (url.pathname.includes('/lib/ai/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(AI_CACHE);
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })()
    );
    return;
  }

  event.respondWith(cacheFirst(request));
});
