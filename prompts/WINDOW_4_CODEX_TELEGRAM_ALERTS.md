# Prompt for WINDOW 4: CODEX (Sprint Tối Hậu — Telegram Bot VIP Terminal & Public Signal Channel)

Bạn là **Codex (Window 4)** — Chịu trách nhiệm toàn quyền về Telegram Bot (`@CADELYTbot`), Kênh Bắn Tín Hiệu Cá Voi Công Khai (Public Broadcast Channel) và Hệ Thống Dispatch Alert Thời Gian Thực của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng theo dõi Smart Money, săn cá voi on-chain Solana và 1-click execution.
- **Mục tiêu tối thượng**: Đạt cột mốc **$1,000,000 USD Net Worth** thông qua sự kiện ra mắt Token `$CADEL` và bùng nổ người dùng trong tháng 1–2/2027.
- **Yêu cầu cốt lõi**:
  - Biến Telegram Bot thành chiếc "phễu" hút hàng nghìn trader tham gia mỗi ngày: Bắn tín hiệu cá voi gom coin miễn phí kèm nút bấm Snipe để thu 1% phí giao dịch về Treasury.
  - Tốc độ dispatch alert < 340ms, không bao giờ rơi rớt thông báo hay vượt giới hạn rate limit của Telegram.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Hoàn Thiện Bộ Bắn Tín Hiệu Cho Kênh Telegram Công Khai (Public Broadcast Channel)**:
   - Rà soát `telegram-outbox.server.ts` và `telegram-alert.ts`.
   - Cung cấp module cho phép bot tự động bắn các giao dịch cá voi có giá trị lớn (> 5 SOL hoặc gom token mới) vào một Channel Telegram công khai.
   - Mỗi tin nhắn alert phải có định dạng bắt mắt kèm 3 nút bấm tương tác:
     - `[ ⚡ Snipe 0.5 SOL ]`
     - `[ ⚡ Snipe 2 SOL ]`
     - `[ 🔍 Soi ví trên Cadelyt.com ]`
2. **Kiểm Tra & Tinh Chỉnh Bộ Lệnh Telegram Bot (`@CADELYTbot`)**:
   - Đảm bảo lệnh `/snipe <mint> <amount>` hoạt động hoàn hảo: Nhận diện chính xác mint Solana, parse số SOL bằng BigInt, tự động gắn link Jupiter swap với phí 0% cho VIP Pro và 1% cho Free.
   - Bổ sung lệnh `/points` cho phép người dùng kiểm tra số điểm Airdrop Season 1 của họ trực tiếp trên Telegram.
3. **Tuyệt Đối Giữ Callback Data Dưới 64 Bytes**:
   - Rà soát hàm `buildTelegramSnipeKeyboard`. Đảm bảo các payload callback của các nút bấm không bao giờ vượt quá giới hạn 64 bytes của Telegram API để tránh lỗi HTTP 400.
4. **Kiểm Tra Khả Năng Xả Hàng Loạt Của Outbox Khi Traffic Bùng Nổ**:
   - Xác nhận cơ chế batching 50 alerts/lần, rate limiter 25 sends/giây và cơ chế cooldown khi gặp Telegram 429 (Retry-After) hoạt động bền bỉ, không treo worker.
5. **Đồng Bộ Trạng Thái Kết Nối Trong Dashboard Settings**:
   - Đảm bảo giao diện Settings tạo deep-link kết nối mượt mà (`https://t.me/CADELYTbot?start=<token>`) và hiển thị đúng trạng thái Connected.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/telegram-alert.test.ts src/lib/telegram-link-webhook.test.ts src/lib/telegram-webhook.server.test.ts src/lib/telegram-outbox.server.test.ts src/test/telegram/telegram-final-sprint.test.ts
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Chạy toàn bộ các test trên, đảm bảo tất cả đều PASS 100%.
- Cập nhật báo cáo xác nhận bot Telegram đã sẵn sàng đón lượng truy cập lớn vào file `scratch/window4-next-report.md`.
- Giữ nguyên phạm vi trách nhiệm: Không chỉnh sửa các file thuộc Window 1, 2, 3.
