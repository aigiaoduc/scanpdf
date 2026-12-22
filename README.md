# Quét Tài Liệu

Ứng dụng web quét tài liệu bằng điện thoại/máy tính: tự bắt mép giấy, nắn thẳng, lọc rõ nét và xuất PDF — chạy ngay trên trình duyệt, **xử lý hoàn toàn trên thiết bị**, không cần tài khoản, dùng được ngoại tuyến sau lần tải đầu.

- **Phiên bản:** 1.4.0
- **Tác giả:** Thầy Trần Hồng Quân · [aigiaoduc.io.vn](https://aigiaoduc.io.vn) · Zalo [0355213107](https://zalo.me/0355213107)
- **Nền tảng:** Web app (PWA) — mở bằng trình duyệt, có thể "Cài đặt / Thêm vào màn hình chính" để dùng như app thật. Ưu tiên điện thoại (mobile-first), dùng tốt trên máy tính.

## Mới ở v1.4.0 — AI bắt mép + khung A4 dự phòng

- **AI bắt mép giấy:** mô hình DocAligner LCNet100 (DocsaidLab, Apache-2.0) chạy ngay trên thiết bị bằng ONNX Runtime Web, trong luồng riêng nên giao diện không giật. Mô hình tải lần đầu vào app với khung tiến trình phần trăm + dung lượng (tổng tải lần đầu 16,1 MB chưa nén, khoảng 7,4 MB qua mạng nén gzip), sau đó lưu trong máy để dùng ngoại tuyến và không tải lại khi app cập nhật. Đã đo 3 biến thể DocAligner trên ảnh thật: LCNet100 cho góc chuẩn nhất trong các bản chạy được trên điện thoại (FastViT-T8 hụt nhiều ca, FastViT-SA24 83 MB và suy luận ~0,9 giây/ảnh trên máy tính nên không hợp quét hàng loạt trên điện thoại).
- **Ba lớp dò, cổng kiểm tra chặt:** AI là chính; thư viện cổ điển @quannqit/doc-scanner (MIT) và bộ dò tự viết dự phòng khi AI không chắc (sách mở, góc giấy ngoài khung). Mọi ứng viên qua cổng hình học + chất lượng nét/chói/tối; không chắc thì app từ chối nắn bậy.
- **Khung cố định A4 dự phòng:** không bắt chắc được mép, app hiện khung A4 để căn giấy và chụp cắt theo khung (hoặc bấm bật "Khung A4" trong camera), quét hàng loạt không bị chặn.
- **Chụp xong dò lại:** góc chốt trang được dò lại trên ảnh đã chụp ở độ phân giải cao, không dùng góc live cũ.
- **Giấy trắng đậm mực hơn:** thêm ngưỡng thích ứng Sauvola + làm đậm mực vào bộ lọc Giấy trắng.

## Mới ở v1.3.0 — đại tu quét tự động + trình chỉnh một khung hình

- **Quét tự động ưu tiên:** camera bật sẵn Hàng loạt + Tự chụp khi thấy giấy; giữ yên máy là tự chụp, lật trang là tự chụp tiếp, không chụp trùng; chụp/nhập xong không bắt chỉnh tay từng trang nữa — trang nào chưa dò rõ mép mới gắn dấu **!** để sửa sau một lượt.
- **Góc chuẩn hơn, nắn thật:** phân tích ảnh tĩnh ở độ phân giải cao hơn, thêm ứng viên đường thẳng Hough, tinh chỉnh cạnh bám đỉnh gradient bằng khớp đường thẳng, và nắn phối cảnh bằng phép chiếu homography thật thay cho nội suy cũ.
- **Trang như tờ giấy thật:** bộ lọc mặc định mới **Giấy trắng** ước lượng nền chiếu sáng rồi chuẩn hóa từng kênh — khử bóng đổ/ám vàng, nền giấy về trắng đều, chữ đậm và sắc nét như bản scan, vẫn giữ màu dấu/mực.
- **Trình chỉnh một khung hình kiểu CapCut:** ảnh trang luôn hiện trên màn hình điện thoại, thanh công cụ dưới cùng (Trang · Cắt góc · Bộ lọc · Xoay · Khổ giấy · Xuất), bấm mục nào panel của mục đó hiện ngay phía trên thanh công cụ, không phải kéo xuống/kéo lên nữa.
- **Thông báo cập nhật tự động:** khi có phiên bản mới, app tự hiện thông báo "Đã có phiên bản mới" với nút **Cập nhật ngay** / **Để sau**. Bấm Cập nhật ngay là vào bản mới, tài liệu giữ nguyên, không cần xóa cache. Mỗi lần phát hành bản mới chỉ cần tăng `VERSION` trong `sw.js` (và số phiên bản hiển thị) rồi đẩy lên.

## Mới ở v1.2.0 — sửa bắt mép giấy

- Bộ dò mép viết lại: tách vùng giấy liên thông, chấm điểm tứ giác ứng viên và cổng kiểm tra góc/diện tích/biên thật. Không dò chắc thì app không vẽ khung bậy, không nắn méo — để thầy cô kéo 4 góc thủ công (có kính lúp).
- Khung tím trên camera bám đúng vùng đang nhìn thấy, làm mượt chống rung, tự chụp chỉ khi khung ổn định.
- Sau khi chụp/nhập 1 ảnh có màn kiểm tra 4 góc; trang nào dò yếu được đánh dấu để sửa.

Ý tưởng ổn định khung và ánh xạ tọa độ camera tham khảo ở mức nguyên lý từ dự án DNScanner (github.com/daongocsac/Scanner); mã nguồn bộ dò của Quét Tài Liệu tự viết, không sao chép mã của dự án đó.

## Tính năng chính

### Quét tài liệu
- Chụp bằng camera (quét liên tục nhiều trang, tự chụp khi thấy giấy ổn định, đèn flash nếu máy hỗ trợ) hoặc nhập ảnh có sẵn, dán ảnh từ bộ nhớ tạm (paste), kéo thả tệp vào trang.
- Tự nhận diện 4 góc giấy và nắn phẳng phối cảnh; kéo tay chỉnh lại từng góc khi cần.
- Tự xoay thẳng theo hướng dòng chữ khi chụp sách/tài liệu mở nghiêng chiếm hết khung hình.
- 10 bộ màu làm rõ trang, mặc định **Giấy trắng** (khử bóng đổ, làm trắng nền như bản scan thật): Giấy trắng, Gốc, Làm sáng, Màu đậm, Scan rõ nét, Màu dịu, Đen trắng, Nét mực, Thang xám, Âm bản — kèm 3 mức cường độ và áp dụng cho tất cả trang.
- Xoay 90°, cắt 4 góc, sắp xếp lại thứ tự trang, thêm/xóa trang trong một tài liệu, so với ảnh gốc, phóng to xem trang.
- Khổ giấy khi xuất: A4, Letter, giữ tỷ lệ hoặc tùy chỉnh theo mm.

### Xuất và xử lý PDF
- Xuất **PDF** giữ nguyên ảnh trang đã chỉnh, rõ nét để in và gửi; nút **Lưu PDF nhanh** ngay trên trình chỉnh.
- Ảnh sang PDF: nhiều ảnh thành một tệp.
- Công cụ PDF: ghép nhiều PDF thành một, lấy trang theo dải (ví dụ `1, 3-5, 8`), tách theo nhóm trang hoặc tách mỗi trang một tệp kèm tải ZIP, sắp xếp/xoay/bỏ trang, hoàn tác, lưu kết quả vào thư viện.
- Nhập PDF theo 2 cách: tự động tối ưu trang scan, hoặc tùy chỉnh chọn từng trang.
- Nhập Word/Excel/PowerPoint: lấy nội dung chữ thành trang tài liệu để xuất PDF tiếp (không giữ nguyên bố cục gốc).

### Thư viện tài liệu
- Lưu tài liệu theo thư mục ngay trên thiết bị (IndexedDB), tìm kiếm theo tên, sắp xếp, đổi dạng lưới/danh sách, mở lại sửa/xuất bất cứ lúc nào.
- Không đồng bộ đám mây: dữ liệu nằm trên máy của người dùng.

### Ngoại tuyến (offline) và cập nhật
- Sau lần mở đầu (hoặc sau khi bấm chuẩn bị dùng ngoại tuyến trong tab **Tôi**), toàn bộ app và thư viện được lưu trong bộ nhớ trình duyệt; mất mạng vẫn quét, chỉnh trang và xuất PDF được.
- App tự kiểm tra phiên bản mới khi mở, định kỳ 30 phút và khi quay lại tab. Có bản mới sẽ hiện thông báo **Đã có phiên bản mới** — bấm **Cập nhật ngay** để vào bản mới (tài liệu trên máy giữ nguyên), hoặc **Để sau** để nhắc lại ở lần mở sau. Không bao giờ cần xóa cache thủ công.

## Cấu trúc thư mục

```
quet-tai-lieu/
├── index.html              # Trang chính của ứng dụng
├── manifest.webmanifest    # Khai báo PWA (tên, icon, màu, chế độ toàn màn hình)
├── sw.js                   # Service worker: cache offline + tự cập nhật bản mới
├── css/
│   └── app.css             # Giao diện (tối/tím, mobile-first)
├── js/                     # Logic ứng dụng (util, icons, db, image, camera,
│                           #  editor, export, pdftools, import, app)
├── assets/                 # Hình ly cà phê + mã QR ủng hộ
├── icons/
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── icon-maskable-512.png
│   ├── apple-touch-icon.png
│   └── favicon-32.png
└── lib/                    # Thư viện đóng gói sẵn (xem lib/VENDOR.md)
    ├── pdf.min.js, pdf.worker.min.js        # PDF.js
    ├── pdf-lib.min.js                       # pdf-lib
    ├── jszip.min.js                         # JSZip
    ├── mammoth.browser.min.js               # mammoth (đọc .docx)
    ├── xlsx.full.min.js                     # SheetJS (đọc Excel)
    ├── VENDOR.md                            # Nguồn + phiên bản từng thư viện
    └── LICENSES/                            # Văn bản giấy phép gốc
```

Toàn bộ là file tĩnh (HTML/CSS/JS), không cần máy chủ xử lý, không cần bước build.

## Đăng lên GitHub Pages bằng GitHub Desktop

> Camera chỉ hoạt động trên **HTTPS** (hoặc `localhost`). GitHub Pages có HTTPS sẵn nên dùng tốt; mở file trực tiếp bằng `file://` sẽ không bật được camera và không có offline.

1. Mở **GitHub Desktop** → **File → New repository…**, đặt tên repo (ví dụ `quet-tai-lieu`), chọn thư mục lưu trên máy, bấm **Create repository**.
2. Copy **toàn bộ nội dung bên trong** thư mục `quet-tai-lieu/` vào thư mục repo vừa tạo — lưu ý copy *nội dung*, không copy cả thư mục bọc ngoài, sao cho **`index.html` nằm ở gốc repo**, cùng cấp với `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `lib/`, `icons/`.
3. Quay lại GitHub Desktop: ghi nội dung commit (ví dụ `Quét Tài Liệu v1.4.0`), bấm **Commit to main**, rồi **Publish repository** (hoặc **Push origin** nếu repo đã có trên GitHub).
4. Trên GitHub.com mở repo → **Settings → Pages** → mục *Build and deployment*: Source chọn **Deploy from a branch**, Branch chọn **main**, thư mục **/ (root)**, bấm **Save**.
5. Chờ khoảng 1–3 phút, tải lại trang Settings → Pages sẽ hiện link dạng `https://<tên-tài-khoản>.github.io/quet-tai-lieu/`. Mở link đó trên điện thoại, cho phép quyền camera khi được hỏi.
6. (Khuyến khích) Trong trình duyệt điện thoại chọn **Thêm vào màn hình chính / Cài đặt ứng dụng** để có icon và mở toàn màn hình như app thật.

## Cập nhật bản mới

1. Thay các file mới vào thư mục repo (ghi đè bản cũ).
2. **Tăng số phiên bản trong `sw.js`**: sửa dòng `const VERSION = 'quet-tai-lieu-v1.4.0';` thành số mới, ví dụ `'quet-tai-lieu-v1.4.1'`. Bước này bắt buộc — không đổi VERSION, trình duyệt của người dùng có thể giữ bản cũ trong cache.
3. Commit + **Push** bằng GitHub Desktop, chờ GitHub Pages triển khai xong (1–3 phút).
4. Người dùng mở lại app sẽ tự nhận bản mới: trang và mã app luôn ưu tiên tải bản mới nhất khi có mạng, cache cũ tự bị xóa. **Không ai phải xóa cache thủ công.** Nếu ai đó đang mở app sẵn, đóng mở lại một lần là xong.

Nếu thêm/xóa file trong `lib/` khi cập nhật, nhớ đối chiếu lại danh sách `LIB_FILES` ở đầu `sw.js` cho khớp file thật.

## Quyền riêng tư

- **Xử lý trên thiết bị:** ảnh quét, nắn thẳng, tạo PDF đều chạy trong trình duyệt của người dùng; tài liệu lưu trong IndexedDB trên chính máy đó.
- **Không tài khoản, không quảng cáo, không gửi dữ liệu** tài liệu lên máy chủ nào.
- Xóa dữ liệu duyệt web của trang (hoặc gỡ app) sẽ xóa luôn thư viện tài liệu trên máy — hãy xuất/lưu file quan trọng ra ngoài.

## Giới hạn đã biết

- **Nhập Word/Excel/PowerPoint chỉ lấy nội dung chữ thành trang**, không giữ bố cục, bảng biểu hay hình ảnh gốc.
- **Đèn flash và tự chụp phụ thuộc thiết bị/trình duyệt:** không phải máy nào cũng cho web điều khiển đèn flash hay lấy nét liên tục như app gốc.
- Dung lượng thư viện tài liệu bị giới hạn bởi bộ nhớ trình duyệt cấp cho trang; tài liệu rất nhiều trang/ảnh lớn có thể chạm giới hạn này.
- Camera cần HTTPS và quyền truy cập camera; một số trình duyệt trong ứng dụng (webview của Zalo/Facebook…) có thể chặn camera — nên mở bằng Chrome/Safari.

## Thư viện sử dụng

Chi tiết phiên bản, nguồn tải và dung lượng xem tại [`lib/VENDOR.md`](lib/VENDOR.md); văn bản giấy phép gốc trong [`lib/LICENSES/`](lib/LICENSES/).

| Thành phần | Vai trò | Giấy phép |
|---|---|---|
| [PDF.js](https://mozilla.github.io/pdf.js/) | Đọc/hiển thị PDF | Apache-2.0 |
| [pdf-lib](https://pdf-lib.js.org/) | Tạo/sửa PDF | MIT |
| [JSZip](https://stuk.github.io/jszip/) | Đóng gói ZIP khi tách trang, đọc .pptx | MIT |
| [mammoth](https://github.com/mwilliamson/mammoth.js) | Lấy nội dung chữ từ .docx | BSD-2-Clause |
| [SheetJS](https://sheetjs.com/) | Đọc Excel | Apache-2.0 |

Các thư viện trên thuộc về tác giả của chúng và được sử dụng theo giấy phép tương ứng; app này không sao chép giao diện hay nội dung của bất kỳ ứng dụng quét tài liệu nào khác.

## Tác giả, liên hệ và ủng hộ

**Quét Tài Liệu** là công cụ miễn phí do **Thầy Trần Hồng Quân** ([aigiaoduc.io.vn](https://aigiaoduc.io.vn)) chia sẻ cho thầy cô.

- **Liên hệ / góp ý:** Zalo [0355213107](https://zalo.me/0355213107) (trong app: tab **Tôi** → thẻ Tác giả, hoặc chân trang chủ).
- **Ủng hộ cà phê:** nếu thấy ứng dụng hữu ích, thầy cô có thể mời thầy Quân một ly cà phê bằng mã QR Vietcombank trong app (tab **Tôi** → **Ủng hộ thầy Quân một ly cà phê**, hoặc nút **Ủng hộ cà phê** ở chân trang chủ). Ủng hộ hoàn toàn tự nguyện, ứng dụng không khóa tính năng nào.

Phiên bản 1.4.0. Chúc thầy cô quét tài liệu nhanh, trang thẳng, file đẹp!
