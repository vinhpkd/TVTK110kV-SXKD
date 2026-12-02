# TVTK 110kV NPSC – Quản lý dự án & Báo cáo SXKD tuần

Bản web mới dựa trên [TVTK110kV-mau-](https://github.com/vinhpkd/TVTK110kV-mau-), giữ các chức năng cũ
(bảng điều khiển, tìm kiếm dự án, cảnh báo chậm trễ, doanh thu & tiến độ, trợ lý chat, đồng bộ Google Sheets,
nhập Excel; mục "Báo cáo tuần" cũ đã bỏ theo yêu cầu) và bổ sung:

- **Báo cáo SXKD tuần**: xem trước số liệu phần "Tư vấn thiết kế ĐTXD lưới điện 110/220 kV" và xuất file Word
  theo đúng mẫu của phòng (mặc định là mẫu tuần 48 trong `mau/`). Có thể chọn file mẫu khác (nên dùng báo cáo tuần
  trước đã chỉnh hoàn chỉnh) và sửa nội dung mục 1.2 trước khi xuất.
- **Giao diện mới** chuyên nghiệp hơn (sáng/tối), dùng tốt trên điện thoại.
- **Trợ lý chat 1** (mục riêng, dùng API Key Google AI Studio như bản cũ): nhớ hội thoại, hiểu câu hỏi nối tiếp,
  biết số liệu tổng quan và báo cáo tuần; không có Key vẫn trả lời bằng tìm kiếm cục bộ.
- **Trợ lý chat 2** (nút nổi ở mọi mục, Ctrl+K; cần API Key `sk-ant-...` lấy tại console.anthropic.com):
  tự tra cứu dữ liệu đã tải (danh sách dự án, sheet Báo Cáo, Đã XHĐ, nhật ký, doanh thu...) trước khi trả lời,
  nên số liệu chính xác; phân tích, so sánh, đề xuất dựa trên số liệu đó. Key chỉ lưu trong trình duyệt và gửi
  thẳng tới api.anthropic.com.

## Báo cáo SXKD lấy số liệu từ đâu

Google Sheet `1UMIJC0fAFuNfAARb6fyUETrD7nOV7whfHokbNa35Y2w`:

| Sheet | Dùng cho |
|---|---|
| Báo Cáo | Bảng tổng quan, tiến độ, KC-ĐĐ 2026, các câu số liệu mục 1–2 |
| Đã XHĐ | Số hợp đồng đã XHĐ (ô C2), hóa đơn xuất trong tuần (thứ 7 tuần trước → thứ 6) |
| Các DA Đang thực hiện | Nhật ký có ngày trong tuần → mục 1.2 |
| Các DA KC.ĐĐ2026 | Nhật ký có ngày trong tuần → thêm vào bảng mục 2.2 |

Các phần khác của báo cáo (trung hạ áp, thí nghiệm, công nợ...) giữ nguyên như file mẫu.
Khi chưa đồng bộ được Google Sheets, trang dùng số liệu dự phòng trong `data/sxkd_snapshot.js`.

## Chạy

- Trên mạng: bật GitHub Pages (Settings → Pages → Deploy from a branch → `main` / root).
- Trên máy: chạy `run.bat` (Windows) rồi mở `http://localhost:8080/`.

## Tệp chính

- `index.html`, `index.css`, `app.js`, `chat-helper.js`: ứng dụng gốc.
- `theme-pro.css`: giao diện mới.
- `ai-pro.js`: trợ lý chat 1.
- `assistant2.js`: trợ lý chat 2 (các công cụ tra cứu dữ liệu chạy trong trình duyệt).
- `sxkd-report.js`: báo cáo SXKD tuần (đọc sheet, điền file Word mẫu bằng JSZip).
- `mau/Bao_cao_SXKD_mau.docx`, `mau/mau_docx.js`: file mẫu Word (bản nhúng dùng khi chạy).
