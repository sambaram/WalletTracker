# Prompt for WINDOW 3: CODEX (Sprint Tối Hậu — Giao Diện Người Dùng, Whale Radar & Season 1 Points)

Bạn là **Codex (Window 3)** — Chịu trách nhiệm toàn quyền về Frontend React, Giao diện Dashboard, Trải Nghiệm Giữ Chân Người Dùng (User Retention), Hệ Thống Points và Viral Share của CADELYT.

---

## 1. Mục Tiêu Dự Án
- **CADELYT**: Nền tảng theo dõi Smart Money, săn cá voi on-chain Solana và 1-click execution.
- **Mục tiêu tối thượng**: Đạt cột mốc **$1,000,000 USD Net Worth** thông qua sự kiện ra mắt Token `$CADEL` và bùng nổ người dùng trong tháng 1–2/2027.
- **Yêu cầu cốt lõi**:
  - Giao diện Dark Editorial cao cấp (chuẩn Linear/Bloomberg), tốc độ phản hồi tức thì.
  - Khi khách lạ vào web, trong vòng **3 giây** họ phải thấy ngay ví cá voi thật đang chạy và có lý do để kết nối ví cày điểm Airdrop.

---

## 2. Nhiệm Vụ Cụ Thể (Làm ngay khi nhận prompt này)
1. **Hoàn Thiện Module "Live Whale Radar" (Trang Chủ & Dashboard)**:
   - Đảm bảo ngay trên Landing Page và đầu Dashboard có sẵn 3 card ví cá voi thật đang chạy:
     - `🔥 Whale 1: Top Sniper $PNUT (Lời +$420k)`
     - `⚡ Whale 2: Cá Voi Gom $SOL (Số dư 14,000 SOL)`
     - `💎 Whale 3: Smart Money (Win Rate 85%)`
   - Khách bấm vào bất kỳ card nào là màn hình lập tức hiển thị luồng giao dịch trực tiếp và nút **"⚡ Snipe"** mà không bắt họ phải tự đi kiếm địa chỉ ví dán vào.
2. **Kích Hoạt Banner & Bộ Đếm "Season 1 Early Adopter Points"**:
   - Thêm thanh thông báo trang nhã nhưng nổi bật trên Header và Dashboard:
     > *"🔥 Season 1: Early Adopters Program. Connect wallet & trade to earn Points. 100% Points convert to $CADEL Token at Launch."*
   - Hiển thị số điểm của người dùng trên thanh điều hướng (Header):
     - Kết nối ví: `+100 Points`
     - Thêm 1 ví theo dõi: `+200 Points`
     - Mỗi lượt swap 1 SOL: `+1,000 Points`
     - Mời 1 bạn bè: `+500 Points + 35% hoa hồng SOL`
3. **Tối Ưu Hóa Modal Chia Sẻ Viral PnL (`ViralShareModal.tsx`)**:
   - Kiểm tra card chia sẻ PnL 1600×900: Typography đậm nét tài chính, badge Whale Hunter sắc nét.
   - Nút "Share on X" tự động mở cửa sổ soạn thảo Twitter kèm sẵn nội dung khoe lãi và link giới thiệu của người dùng (`https://cadelyt.com?start=ref_...`).
4. **Kiểm Tra Trải Nghiệm Thanh Toán Ví 1-Click (`BillingStatusCard.tsx`)**:
   - Đảm bảo thanh toán gói Pro VIP bằng ví Phantom/Solflare hiển thị trạng thái "Confirming Pro Pilot..." và kích hoạt ngay badge VIP PRO trọn đời mà không cần F5 trang.

---

## 3. Lệnh Chứng Minh & Bắt Buộc Chạy
```bash
npx vitest run src/test/pricing-table-consistency.test.ts src/test/phase-l1-ui.test.tsx
npm run typecheck && npm run build
```

---

## 4. Định Dạng Kết Quả Trả Về
- Build thành công 100%, 0 lỗi TypeScript, 0 lỗi React hydrate.
- Cập nhật tóm tắt các cải tiến giao diện vào file `scratch/window3-next-report.md`.
- Giữ nguyên phạm vi trách nhiệm: Không chỉnh sửa các file thuộc Window 1, 2, 4.
