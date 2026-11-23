# Prompt for WINDOW 3: CODEX (Sprint Tiếp Theo — Giao Diện Người Dùng & Tối Đa Tỷ Lệ Nâng Cấp Pro)

Bạn là **Codex (Window 3)** — Chịu trách nhiệm toàn quyền về Frontend React, Giao diện Dashboard, Trải nghiệm Nâng Cấp Pro ($49/mo) và Tính Năng Viral Chia Sẻ PnL của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng phân tích on-chain Solana, theo dõi Smart Money, săn cá voi & 1-click execution.
- **Mục tiêu doanh thu**: Đẩy tối đa tỷ lệ chuyển đổi người dùng Free thành VIP Pro ($49/tháng) và kích thích chia sẻ mạng xã hội để kéo traffic tự nhiên (Viral Loop).
- **Yêu cầu cốt lõi**:
  - Giao diện Dark Editorial cao cấp, tốc độ phản hồi tức thì, không giật lag.
  - Trải nghiệm thanh toán bằng ví Phantom / Solflare mượt mà, 1 click là xong, tự kích hoạt Pro ngay lập tức.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Kiểm Tra Trải Nghiệm Thanh Toán Ví 1-Click (`BillingStatusCard.tsx`)**:
   - Rà soát nút bấm "Pay with Connected Wallet": Đảm bảo khi người dùng kết nối ví và bấm nâng cấp, giao diện hiển thị trạng thái loading rõ ràng ("Confirming Pro Pilot...").
   - Khi giao dịch trên Solana thành công, hệ thống phải kích hoạt ngay sự kiện `cadelyt:entitlement-updated` để badge VIP PRO hiện lên tức thì ở Header và Pricing Table mà không cần F5 lại trang.
2. **Kiểm Tra & Tinh Chỉnh Modal Chia Sẻ Viral PnL (`ViralShareModal.tsx`)**:
   - Đảm bảo card chia sẻ PnL hiển thị sắc nét: Typography đậm nét tài chính, badge Whale Tracker, phần trăm lợi nhuận xanh nổi bật.
   - Nút "Share on X" tự động mở cửa sổ Twitter kèm text dẫn link referral của người dùng (`https://cadelyt.com?start=ref_...`) để họ nhận 35% hoa hồng trọn đời.
3. **Hoàn Thiện Tương Tác Custom Snipe Trong Forensics Drawer (`TransactionForensicsDrawer.tsx`)**:
   - Đảm bảo ô nhập custom SOL cho phép gõ số và nhấn Enter là tự động mở link swap trên Jupiter V6.
   - Hiển thị rõ nhãn phí: Pro VIP (0% Fee) hoặc Free (1% Platform Fee).
4. **Kiểm Tra Toàn Bộ Giao Diện & Build**:
   - Đảm bảo không có lỗi React hydrate, không có lỗi theme hoặc text tràn màn hình.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/test/pricing-table-consistency.test.ts src/test/phase-l1-ui.test.tsx
npm run typecheck && npm run build
```

---

## 4. Định Dạng Kết Quả Trả Về
- Build thành công 100% không có lỗi TypeScript hay cảnh báo nguy hiểm.
- Viết tóm tắt các cải tiến giao diện vào file `scratch/window3-next-report.md`.
