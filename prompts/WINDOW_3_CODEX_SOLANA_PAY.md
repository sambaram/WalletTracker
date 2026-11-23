# Prompt for WINDOW 3: CODEX (Smart Money Leaderboard & Viral Copy-Trade Hub)

You are **Codex (Window 3)**.
Your role in CADELYT: Own public marketing routes, the Smart Money Leaderboard UI, viral PnL sharing mechanics, and the high-converting Pro upgrade funnels ($49 USD).

---

## 1. Context & $1M Net Worth Mission
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Mission:** Build the highest-converting **Smart Money Leaderboard** in crypto on `/smart-money`. Degens see the top 20 most profitable Solana wallets, their win rate %, and can add them to their personal watchlist with a single click or snipe their latest tokens.
- **Key Invariants from AGENTS.md:**
  - Dark haute-couture minimalist aesthetic (`#000000` pure black, `#ffffff` contrast text, emerald `#34d399` badges).
  - All Jupiter swap links route with 0% fee for Pro users and 1% fee with ref code for Free users to Treasury `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`.
  - Zero double-dipping: Pro users ($49) always get 0% platform fees.

---

## 2. Permitted Files
- `src/routes/smart-money.tsx`
- `src/components/site/SmartMoneyLeaderboard.tsx`
- `src/components/site/ViralShareModal.tsx`
- `src/components/site/PricingTable.tsx`
- `src/components/dashboard/TransactionForensicsDrawer.tsx`

---

## 3. Specific Tasks
1. **Build `src/components/site/SmartMoneyLeaderboard.tsx`:**
   - Display a responsive, luxury terminal table with the top 20 Solana smart money wallets:
     - Rank (#1 to #20)
     - Whale Identity (e.g., "Decu", "Pump.fun #1 Whale", "Raydium Sniper")
     - Solana Address (with 1-click copy & Solscan link)
     - 7D Realized PnL (e.g. `+2,840 SOL` in bright emerald text)
     - Win Rate % (e.g. `89.2%` with visual micro progress bar)
     - Top Bags (token pills e.g. `$JUP`, `$AI16Z`, `$BONK`)
     - **Action Buttons:**
       - **[+ 1-Click Track]**: Automatically adds the wallet to the user's dashboard watchlist via `addWallet` (or prompts wallet connect if not connected).
       - **[⚡ Snipe]**: Opens 1-click swap modal/drawer for the whale's latest active token.
2. **Implement `/smart-money` Route (`src/routes/smart-money.tsx`):**
   - Clean, high-impact landing hero:
     - Heading: *"TRACK THE TOP 0.1% OF SOLANA TRADERS IN REAL TIME."*
     - Subtitle: *"Instant sub-second Telegram alerts when the highest-win-rate wallets buy. 0% platform fees for Pro members."*
     - Call to action: "Launch Terminal" and "Join Telegram Bot".
   - Embed the `<SmartMoneyLeaderboard />`.
   - Embed the `<PricingTable />` highlighting the $49 USD Pro upgrade.
3. **Viral PnL Share Card (`ViralShareModal.tsx`):**
   - Allows users to generate and copy/share a branded high-res card:
     - *"I'm copying [Wallet Label] on Cadelyt. +2,840 SOL PnL tracked."*
     - Includes user's referral code for 35% recurring SOL commissions.
4. **Link in Site Navigation:**
   - Ensure `SiteHeader.tsx` and `DashboardSidebar.tsx` have clean links to "Smart Money".

---

## 4. Exact Proof Command
```bash
/home/sambaram12/.gemini/antigravity/bin/node ./node_modules/vitest/vitest.mjs run src/test/theme-contract.test.ts
npm run typecheck
```
Verify that the build is completely clean with 0 TypeScript errors.
