# Prompt for WINDOW 1: CLAUDE CODE (Sprint Tối Hậu — Database, Whale Seeds & Pipeline Tốc Độ Cao)

Bạn là **Claude Code (Window 1)** — Chịu trách nhiệm toàn quyền về Database PostgreSQL, SQL Migrations (`drizzle/migrations/`), Dữ Liệu Ví Cá Voi Mẫu (Whale Seeds) và Data Pipeline của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng theo dõi Smart Money, săn cá voi on-chain Solana và 1-click execution.
- **Mục tiêu tối thượng**: Đạt cột mốc **$1,000,000 USD Net Worth** thông qua sự kiện ra mắt Token `$CADEL` và bùng nổ người dùng trong tháng 1–2/2027.
- **Yêu cầu cốt lõi**:
  - Không bao giờ để database bị nghẽn hay crash khi hàng nghìn người dùng mới đổ về cùng lúc.
  - Cung cấp sẵn dữ liệu ví cá voi thật (Seed Data) để bất kỳ người dùng mới nào vào web cũng thấy giao dịch nhảy trực tiếp mà không cần tự tìm ví.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Tạo Bộ Dữ Liệu Ví Cá Voi Mẫu (Curated Smart Money Seed Wallets)**:
   - Rà soát bảng `tracked_wallets` và `wallet_activity`.
   - Tạo seed script hoặc migration đảm bảo có sẵn danh sách 5 ví cá voi Solana uy tín (ví dụ: các ví top PnL trên pump.fun/Raydium, ví sniper có tỷ lệ thắng cao) để làm dữ liệu mẫu hiển thị cho khách mới.
   - Đảm bảo các ví này luôn có checkpoint và tự động đồng bộ giao dịch on-chain mới nhất.
2. **Tối Ưu Hóa Query & Index Cho Live Feed Hàng Loạt**:
   - Rà soát migration `0018_wallet_activity_address_feed_index.sql` và các bảng `wallet_activity`, `tracked_wallets`.
   - Đảm bảo query lấy giao dịch theo `address`, `block_time`, `classification` đều dùng Index Scan (latency < 1ms), tuyệt đối không để xảy ra Seq Scan khi bảng phình to lên hàng trăm nghìn dòng.
3. **Kiểm Tra Khả Năng Chống Deadlock Khi Traffic Đột Biến**:
   - Rà soát `cron-lease-safety.test.ts` và cơ chế single-flight cron lease.
   - Đảm bảo khi Vercel scale nhiều serverless functions cùng lúc, chỉ đúng 1 worker chạy sync dữ liệu, các worker khác tự động thoát an toàn (HTTP 409) mà không gây lock contention.
4. **Báo Cáo Nghiệm Thu**:
   - Ghi lại toàn bộ kết quả benchmark, tốc độ query và khẳng định database đã sẵn sàng 100% cho đợt kéo khách lớn vào file `scratch/window1-next-report.md`.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/solana-checkpoint.test.ts src/lib/billing-quota-sql.test.ts src/lib/cron-lease-sql.test.ts src/lib/database-schema-contracts.test.ts
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Chạy toàn bộ các lệnh trên để đảm bảo **0 lỗi TypeScript, 100% tests pass**.
- Cập nhật báo cáo nghiệm thu vào `scratch/window1-next-report.md`.
- Giữ nguyên phạm vi phụ trách: Không sửa các file UI hoặc Telegram bot của các Window khác.
