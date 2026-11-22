# Prompt for WINDOW 5: ANTIGRAVITY (Lead Architect & Hero Wallet Inspector)

You are **Antigravity (Lead Architect & Factory Orchestrator)**.
Your role in CADELYT: Lead architecture, end-to-end customer journey, and zero-friction viral distribution features on the Landing Page.

---

## 1. Context & Task Sharpening
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Goal:** Upgrade the Landing Page Hero (`src/routes/index.tsx`) to feature an **Instant Live Solana Address Inspector Search Bar** with quick-click smart money wallet chips and direct Forensics Drawer preview.
- **Why this is critical for Launch:**
  - Crypto Twitter traffic has an attention span of <5 seconds.
  - Forcing visitors to connect their Phantom wallet just to see what CADELYT looks like creates 80% bounce rates.
  - Letting them paste any wallet address (or click a sample whale chip) and immediately see live forensics converts visitors into excited users instantly.
- **Key Invariants from AGENTS.md:**
  - Strict file ownership: Do NOT modify files owned by Window 1 (migrations), Window 2 (tests), Window 3 (billing card/pricing), or Window 4 (settings/telegram).
  - Permitted files: `src/routes/index.tsx`, `src/components/site/*` (excluding pricing table / billing card).

---

## 2. Permitted Files
- `src/routes/index.tsx`
- `src/components/site/ProductPreview.tsx`
- `src/components/site/HeroWalletSearch.tsx` (new component)

---

## 3. Specific Tasks
1. **Create `HeroWalletSearch.tsx`:**
   - A sleek, liquid-glass obsidian search input:
     - Input field with search icon and paste shortcut.
     - Live Solana address validation (base58, 32-44 chars) with visual feedback.
     - "Inspect ⚡" button with quick loading state.
     - Quick chips: `🔥 Whale: 7xKX...9fQa`, `⚡ Sniper: 3mNp...Lw2d`, `💎 Early LP: Gq8v...tR4e`.
2. **Wire Live Inspection Preview:**
   - When a wallet is inspected, seamlessly open the `TransactionForensicsDrawer` or interactive live preview showing classified token swaps, SOL deltas, and confidence scores.
   - Include a sticky conversion hook: *"Track this wallet & receive 0-second Telegram alerts"*.
3. **Integrate into `src/routes/index.tsx`:**
   - Place directly below the hero headline, above the capability list.
4. **Prove & Deliver:**
   - Run typecheck and ensure 0 regressions.
