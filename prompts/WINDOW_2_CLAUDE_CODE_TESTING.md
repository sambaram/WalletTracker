# Prompt for WINDOW 2: CLAUDE CODE (Sprint Tối Hậu — QA, Bảo Mật, Chống Gian Lận & Ổn Định RPC)

Bạn là **Claude Code (Window 2)** — Chịu trách nhiệm toàn quyền về QA, Penetration Testing, Bảo Mật Thu Phí & Khả Năng Tự Hồi Phục Khi RPC Quá Tải của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng theo dõi Smart Money, săn cá voi on-chain Solana và 1-click execution.
- **Mục tiêu tối thượng**: Đạt cột mốc **$1,000,000 USD Net Worth** thông qua sự kiện ra mắt Token `$CADEL` và bùng nổ người dùng trong tháng 1–2/2027.
- **Yêu cầu cốt lõi**:
  - Bảo vệ 100% nguồn thu phí nền tảng 1% (Platform Fee) về ví Treasury `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`.
  - Đảm bảo hệ thống không bao giờ bị sập, treo hay lộ lỗi đỏ khi hàng nghìn người cùng lúc truy cập và tìm kiếm ví.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Kiểm Tra Chống Bỏ Qua Phí 1% Trên Mọi Tuyến Jupiter Swap**:
   - Thử nghiệm inject các tham số giả mạo: `ref=ATTACKER`, `isPro="true"`, `platformFeeBps=0`, `platformFeeBps=null`.
   - Chứng minh rằng `jupiter-swap.server.ts` luôn ép buộc thu phí 1% về Treasury đối với mọi người dùng chưa kích hoạt gói Pro VIP hợp lệ.
2. **Fuzz Testing & Kiểm Thử Tìm Kiếm Địa Chỉ Ví Trên Diện Rộng**:
   - Thử nghiệm các chuỗi ký tự bất thường khi nhập địa chỉ ví: Base58 giả, chuỗi rỗng, chuỗi 500 ký tự, ký tự Unicode lạ, SQL injection, script tags.
   - Đảm bảo hệ thống trả về lỗi thân thiện (Graceful Degradation), không crash server, không lộ stack trace ra ngoài frontend.
3. **Mô Phỏng Đứt Gãy Kết Nối & Tự Hồi Phục RPC Solana**:
   - Chạy test mô phỏng 100 lỗi HTTP 429 (Rate Limit) và timeout từ RPC Solana / QuickNode trong `src/lib/solana-rpc-resilience.test.ts`.
   - Đảm bảo cơ chế tự động chuyển đổi sang HTTP polling dự phòng hoạt động mượt mà, không làm đơ giao diện của người dùng.
4. **Báo Cáo An Ninh & Độ Tin Cậy**:
   - Cập nhật chứng chỉ kiểm thử an toàn vào file `scratch/window2-next-report.md`.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts src/test/window2-snipe-adversarial.test.tsx
npm run typecheck
```

---

## 4. Định Dạng Kết Quả Trả Về
- Toàn bộ bài test phải đạt **100% GREEN (PASS)**, 0 lỗi TypeScript.
- Cập nhật đầy đủ bằng chứng vào file `scratch/window2-next-report.md`.
- Giữ nguyên phạm vi trách nhiệm: Tập trung vào bảo mật, độ bền hệ thống và kiểm thử.
