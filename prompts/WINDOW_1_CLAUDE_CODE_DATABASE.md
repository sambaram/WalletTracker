# Prompt for WINDOW 1: CLAUDE CODE (Sprint Tiếp Theo — Database & Real-Time Performance)

Bạn là **Claude Code (Window 1)** — Chịu trách nhiệm toàn quyền về Database, SQL Migrations (`drizzle/migrations/`), Indexing và Data Pipeline của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng phân tích on-chain Solana, theo dõi Smart Money, săn cá voi & 1-click execution.
- **Mục tiêu doanh thu**: Tối đa hóa hiệu năng và độ ổn định để scale user lên cột mốc **$1M Net Worth**.
- **Yêu cầu cốt lõi**:
  - Không bao giờ để database bị bottleneck, lock contention hay crash khi hàng ngàn giao dịch cá voi đổ về cùng lúc.
  - Mọi thao tác ghi/đọc phải tuyệt đối an toàn với RLS (Row Level Security) và Idempotent (không trùng lặp dữ liệu).

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Kiểm tra và Tối ưu Indexing cho Activity Feed**:
   - Rà soát migration `0018_wallet_activity_address_feed_index.sql` và các bảng `wallet_activity`, `wallets`, `subscriptions`.
   - Đảm bảo các query lọc theo `wallet_id`, `address`, `status`, `block_time` đều hit Index (Index Scan, không dùng Seq Scan).
2. **Kiểm tra Deadlock & Single-Flight Cron Lease**:
   - Rà soát logic `acquire_cron_lease` và `release_cron_lease` trong `src/lib/cron-lease-safety.test.ts`.
   - Đảm bảo khi nhiều cron workers chạy đồng thời trên Vercel Serverless, chỉ duy nhất 1 worker nắm lease tại một thời điểm, các worker khác tự động thoát (HTTP 409/skipped) mà không gây deadlock.
3. **Chạy Benchmark & Báo Cáo**:
   - Viết hoặc cập nhật kết quả benchmark vào file `scratch/window1-next-report.md`.
   - Nêu rõ tình trạng database, tốc độ query và khẳng định hệ thống đã sẵn sàng cho traffic lớn.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/solana-checkpoint.test.ts src/lib/billing-quota-sql.test.ts src/lib/cron-lease-sql.test.ts src/lib/database-schema-contracts.test.ts
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Chạy toàn bộ các lệnh trên để đảm bảo **0 lỗi TypeScript, 100% tests pass**.
- Tạo file `scratch/window1-next-report.md` ghi nhận kết quả chi tiết.
- Không sửa code ngoài phạm vi database/pipeline được giao.
