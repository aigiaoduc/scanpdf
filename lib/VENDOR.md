# Thư viện đóng gói cục bộ (vendor) — Quét Tài Liệu

Ngày đóng gói: 22/12/2026. Tất cả thư viện lấy từ gói npm chính thức
(`npm pack` trong thư mục tạm, chỉ copy file cần thiết vào `lib/`, không cài
gì vào app). Mọi file JS đã kiểm chứng: không rỗng, đúng thư viện (xem đầu
file), qua `node --check`.

## Bảng thư viện

| File trong `lib/` | Thư viện / phiên bản | Global | Giấy phép | Dung lượng (byte) | Nguồn |
|---|---|---|---|---:|---|
| `pdf.min.js` | PDF.js (`pdfjs-dist`) 3.11.174 | `pdfjsLib` | Apache-2.0 | 320.004 | https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-3.11.174.tgz (`build/pdf.min.js`) |
| `pdf.worker.min.js` | PDF.js 3.11.174 (worker) | — | Apache-2.0 | 1.087.212 | cùng gói trên (`build/pdf.worker.min.js`) |
| `pdf-lib.min.js` | pdf-lib 1.17.1 | `PDFLib` | MIT | 525.099 | https://registry.npmjs.org/pdf-lib/-/pdf-lib-1.17.1.tgz (`dist/pdf-lib.min.js`) |
| `jszip.min.js` | JSZip 3.10.1 | `JSZip` | MIT (chọn MIT trong dual MIT/GPL-3.0) | 97.630 | https://registry.npmjs.org/jszip/-/jszip-3.10.1.tgz (`dist/jszip.min.js`) |
| `mammoth.browser.min.js` | mammoth 1.8.0 | `mammoth` | BSD-2-Clause | 642.194 | https://registry.npmjs.org/mammoth/-/mammoth-1.8.0.tgz (`mammoth.browser.min.js`) |
| `xlsx.full.min.js` | SheetJS (`xlsx`) 0.18.5 | `XLSX` | Apache-2.0 | 881.727 | https://registry.npmjs.org/xlsx/-/xlsx-0.18.5.tgz (`dist/xlsx.full.min.js`) |

PDF.js cố ý dùng bản 3.11.174: đây là dòng còn bản UMD/global `pdfjsLib`
(`build/pdf.min.js`), nạp bằng thẻ `<script>` thường, không cần ESM `.mjs`.

Tổng dung lượng payload trên (6 file): **3.553.866 byte ≈ 3,39 MiB**.
Cộng thư mục `LICENSES/` (57.659 byte): **3.611.525 byte ≈ 3,44 MiB**
(chưa tính chính file `VENDOR.md` này).

## Giấy phép

File LICENSE gốc của từng thư viện nằm trong `lib/LICENSES/`:

- `pdf.js-LICENSE.txt` — Apache-2.0
- `pdf-lib-LICENSE.md` — MIT
- `jszip-LICENSE.markdown` — dual MIT/GPL-3.0-or-later; **app dùng theo MIT**
- `mammoth-LICENSE.txt` — BSD-2-Clause
- `sheetjs-xlsx-LICENSE.txt` — Apache-2.0

Giữ nguyên thư mục `LICENSES/` khi phát hành app.

## Cấu hình PDF.js 3.11.174

```html
<script src="lib/pdf.min.js"></script>
<script>
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
</script>
```

## Thứ tự nạp script

```html
<script src="lib/pdf.min.js"></script>
<script src="lib/pdf-lib.min.js"></script>
<script src="lib/jszip.min.js"></script>
<script src="lib/mammoth.browser.min.js"></script>
<script src="lib/xlsx.full.min.js"></script>
```

`pdf.worker.min.js` không nạp bằng thẻ script — PDF.js tự nạp qua
`workerSrc`.

## Bổ sung v1.4.0 — AI bắt mép

| File | Thành phần | Giấy phép | Dung lượng (byte) | Nguồn |
|---|---|---|---:|---|
| `ai/docaligner-lcnet100.onnx` | DocAligner LCNet100 heatmap (DocsaidLab), SHA-256 `f4117b786e3a18470f3865c93f3c2bd69d9b998edd60f385574a5c665e79594e` | Apache-2.0 | 4.767.987 | https://github.com/DocsaidLab/DocAligner (bản sao nguyên văn qua Hugging Face kittypdf/DocAligner-ONNX, khớp manifest SHA-256) |
| `ai/ort.wasm.min.mjs` + `ai/ort-wasm-simd-threaded.mjs` + `ai/ort-wasm-simd-threaded.wasm` | ONNX Runtime Web 1.20.1 (Microsoft), bản WASM | MIT | 48.904 + 24.618 + 11.246.032 | npm `onnxruntime-web@1.20.1` |
| `doc-scanner/detect.js`, `edges.js`, `geometry.js`, `image.js` | @quannqit/doc-scanner 0.2.3 (bộ dò cổ điển dự phòng) | MIT | 37.993 | npm `@quannqit/doc-scanner@0.2.3` |

Giấy phép tương ứng: `LICENSES/DocAligner-LICENSE.txt` (Apache-2.0),
`LICENSES/onnxruntime-web-LICENSE.txt` (MIT), `LICENSES/doc-scanner-LICENSE.txt` (MIT).
Mô hình AI và runtime tải lười lần đầu, lưu cache riêng `quet-tai-lieu-ai-v1`.
