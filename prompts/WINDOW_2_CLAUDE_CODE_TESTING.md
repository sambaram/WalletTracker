# Prompt for WINDOW 2: CLAUDE CODE (Sprint Tiếp Theo — Adversarial Penetration Testing & Bảo Mật Tuyệt Đối)

Bạn là **Claude Code (Window 2)** — Chịu trách nhiệm toàn quyền về QA, Penetration Testing, Bảo Mật Thu Phí & Khả Năng Chống Chịu Tải của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng phân tích on-chain Solana, theo dõi Smart Money, săn cá voi & 1-click execution.
- **Mục tiêu doanh thu**: Bảo vệ nguồn thu 1% Platform Fee và bảo vệ người dùng VIP $49/tháng khỏi mọi hình thức tấn công hoặc gian lận.
- **Yêu cầu cốt lõi**:
  - Không ai có thể gian lận để swap miễn phí nếu chưa trả $49/tháng.
  - Mọi thao tác kết nối RPC Solana, webhook Telegram và Jupiter swap đều phải Fail-Closed (tự động khóa an toàn nếu có dấu hiệu bất thường).

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Đóng Vai Hacker Thử Phá Vỡ Hệ Thống Routing Jupiter Swap**:
   - Thử nghiệm inject tham số `ref` lạ, thử pass `isPro = "true"` (dạng string thay vì boolean), thử pass `platformFeeBps = 0` vào API.
   - Chứng minh rằng hệ thống server-side trong `src/lib/jupiter-swap.server.ts` luôn ghi đè và ép buộc thu 1% phí về Treasury `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz` đối với tất cả người dùng Free.
2. **Stress-Test Custom Snipe Inputs (Fuzz Testing)**:
   - Thử nghiệm các giá trị bất thường: `-100`, `0`, `0.0000000001`, `999999999`, `NaN`, `Infinity`, các chuỗi ký tự unicode, SQL injection, Base58 mint giả mạo.
   - Đảm bảo Drawer và Telegram Bot tự động chặn đứng ngay từ vòng gửi xe.
3. **Kiểm Tra Khả Năng Tự Hồi Phục Khi RPC Solana Bị Nghẽn**:
   - Chạy test mô phỏng 100 lỗi HTTP 429 và timeout từ QuickNode / Helius RPC trong `src/lib/solana-rpc-resilience.test.ts`.
   - Đảm bảo exponential backoff + jitter hoạt động chuẩn xác, không làm worker bị treo hoặc rò rỉ bộ nhớ.
4. **Báo Cáo An Ninh**:
   - Ghi lại toàn bộ bằng chứng kiểm thử và chứng nhận hệ thống đạt chuẩn an toàn 100% vào `scratch/window2-next-report.md`.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts src/test/window2-snipe-adversarial.test.tsx
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Chạy lệnh test trên để chứng minh tất cả các bài tấn công đều bị chặn (Tests GREEN 100%).
- Xuất file báo cáo `scratch/window2-next-report.md`.
