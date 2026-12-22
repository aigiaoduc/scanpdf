/*
 * Quét Tài Liệu — Service Worker (PWA offline + tự cập nhật)
 * Thầy Trần Hồng Quân · aigiaoduc.io.vn
 *
 * CÁCH CẬP NHẬT BẢN MỚI:
 *   1. Thay các file mới (index.html / css / js / lib ...).
 *   2. Tăng VERSION ở dòng dưới, ví dụ 'quet-tai-lieu-v1.1.0' -> 'quet-tai-lieu-v1.1.1'
 *      (bắt buộc đổi VERSION thì trình duyệt mới coi đây là bản service worker mới,
 *       tải lại app shell và xóa cache cũ).
 *   3. Commit + push lên GitHub Pages.
 *   Người dùng mở lại app là tự nhận bản mới, KHÔNG cần xóa cache thủ công:
 *   - index.html / css / js của app: network-first (có mạng lấy bản mới ngay,
 *     mất mạng dùng bản trong cache).
 *   - lib / icons: cache-first (nặng, ít đổi) nhưng vẫn được làm mới
 *     khi VERSION đổi hoặc khi app gửi CACHE_ALL.
 *
 * Giao tiếp với trang (postMessage):
 *   - { type: 'CACHE_ALL' }     -> tải + cache toàn bộ app shell và thư viện
 *                                  để dùng offline; xong gửi lại cho client đã yêu cầu:
 *                                  { type: 'CACHE_ALL_DONE', ok, cached, failed: [...] }
 *   - { type: 'SKIP_WAITING' }  -> kích hoạt ngay bản service worker đang chờ.
 */

const VERSION = 'quet-tai-lieu-v1.1.0';
const CACHE_NAME = VERSION;
const CACHE_PREFIX = 'quet-tai-lieu-';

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
  './lib/pdf.min.js',
  './lib/pdf.worker.min.js',
  './lib/pdf-lib.min.js',
  './lib/jszip.min.js',
  './lib/mammoth.browser.min.js',
  './lib/xlsx.full.min.js',
];

const PRECACHE_URLS = APP_SHELL.concat(LIB_FILES);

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
async function cacheUrls(urls) {
  const cache = await caches.open(CACHE_NAME);
  const results = await Promise.allSettled(urls.map((url) => fetchAndCache(cache, url)));
  const failed = [];
  let cached = 0;
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') cached += 1;
    else failed.push(urls[i]);
  });
  return { cached, failed };
}

/* ---- Cài đặt: precache app shell + thư viện, kích hoạt ngay ---- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await cacheUrls(PRECACHE_URLS);
      await self.skipWaiting();
    })()
  );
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
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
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
          const { cached, failed } = await cacheUrls(PRECACHE_URLS);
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
 * - Điều hướng trang (navigate): network-first, offline rơi về index.html
 *   trong cache.
 * - Mã app (index.html, css/app.css, js/app.js, manifest): network-first —
 *   có mạng là thấy bản mới ngay, mất mạng dùng cache. (Đây là cách "tự cập
 *   nhật không cần xóa cache"; đánh đổi là khi online, các file nhỏ này chờ
 *   mạng một nhịp thay vì lấy cache tức thì.)
 * - Còn lại (lib/, icons, ảnh...): cache-first, thiếu
 *   mới tải mạng rồi lưu cache cho lần sau (runtime cache). Nhờ vậy mọi file
 *   js/lib phụ mà app nạp thêm trong lúc chạy cũng tự vào cache offline. */
function isAppCode(url) {
  const path = url.pathname;
  if (path.includes('/lib/')) return false; // thư viện: cache-first
  return (
    path.endsWith('/') ||
    path.endsWith('.html') ||
    path.endsWith('.css') ||
    path.endsWith('.js') ||
    path.endsWith('.webmanifest')
  );
}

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
        try {
          return await networkFirst(request);
        } catch (err) {
          const cache = await caches.open(CACHE_NAME);
          const fallback =
            (await cache.match('./index.html', { ignoreSearch: true })) ||
            (await cache.match('./', { ignoreSearch: true }));
          if (fallback) return fallback;
          throw err;
        }
      })()
    );
    return;
  }

  event.respondWith(isAppCode(url) ? networkFirst(request) : cacheFirst(request));
});
