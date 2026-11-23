# Prompt for WINDOW 4: CODEX (Sprint Tiếp Theo — Telegram Bot VIP Terminal & Real-Time Alert Dispatch)

Bạn là **Codex (Window 4)** — Chịu trách nhiệm toàn quyền về Telegram Bot (`@CADELYTbot`), Hệ Thống Dispatch Alert Thời Gian Thực và Tích Hợp Webhook của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng phân tích on-chain Solana, theo dõi Smart Money, săn cá voi & 1-click execution.
- **Mục tiêu doanh thu**: Biến bot Telegram thành cỗ máy trading nhanh nhất Solana, thu hút trader sử dụng bot để nhận 1% phí swap và bán gói Pro VIP $49/tháng.
- **Yêu cầu cốt lõi**:
  - Tốc độ bắn alert < 340ms ngay khi ví cá voi có động thái.
  - Bot tương tác thông minh, phản hồi lệnh `/snipe`, `/watchlist`, `/referral`, `/link` chuẩn xác 100%.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Kiểm Tra & Tối Ưu Lệnh `/snipe <mint> <amount>`**:
   - Rà soát hàm `handleTelegramWebhookRequest` và `buildTelegramSnipeSwapUrl` trong `src/lib/telegram-webhook.server.ts`.
   - Đảm bảo khi trader gửi tin nhắn `/snipe <mint> <amount>`, bot trả về link Jupiter swap chính xác với số SOL mong muốn, tự động nhận diện nếu user đã mua Pro VIP để áp dụng phí 0%.
2. **Kiểm Soát Giới Hạn 64 Bytes Của Telegram Callback**:
   - Rà soát hàm `buildTelegramSnipeKeyboard` trong `src/lib/telegram-alert.ts`.
   - Đảm bảo các nút bấm `[ ⚡ Snipe 0.5 SOL ]`, `[ ⚡ Snipe 2 SOL ]`, `[ ⚡ Custom SOL ]` tuyệt đối không bao giờ vượt quá 64 bytes dữ liệu callback để Telegram API không trả lỗi 400.
3. **Kiểm Tra Khả Năng Xả Hàng Loạt Của Outbox (`telegram-outbox.server.ts`)**:
   - Xác nhận cơ chế batching 50 alerts/lần và cơ chế cooldown khi gặp Telegram 429 hoạt động mượt mà, không làm rơi rớt bất kỳ cảnh báo nào của người dùng.
4. **Kiểm Tra Đồng Bộ Trạng Thái Trong Dashboard Settings**:
   - Đảm bảo giao diện Telegram Settings trong `src/components/dashboard/DashboardSettingsView.tsx` tạo deep-link kết nối mượt mà (`https://t.me/CADELYTbot?start=<token>`) và hiển thị đúng trạng thái Connected.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/telegram-alert.test.ts src/lib/telegram-link-webhook.test.ts src/lib/telegram-webhook.server.test.ts src/lib/telegram-outbox.server.test.ts src/test/telegram/telegram-final-sprint.test.ts
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Chạy toàn bộ test trên, đảm bảo tất cả đều PASS 100%.
- Viết báo cáo xác nhận bot Telegram đã sẵn sàng đón lượng truy cập lớn vào file `scratch/window4-next-report.md`.
