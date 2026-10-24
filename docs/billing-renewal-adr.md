# Architectural Decision Record: Automatic vs Customer-Initiated Solana Subscription Renewals

## Status
**DECIDED** — Customer-Initiated Renewal for Native SOL; Automatic Debit is Strictly Prohibited without Delegated Smart Contracts.

## Context
CADELYT offers a `pro` subscription plan priced in SOL (or USD converted to SOL at checkout). On EVM chains or Web2 platforms, recurring subscriptions typically rely on:
1. Credit card tokens (Stripe).
2. ERC-20 allowances with approval for an operator contract to transfer funds periodically (`transferFrom`).

On Solana:
- **Native SOL Transfers**: Native SOL transfers require an ed25519 signature from the user's private key for each transfer transaction. Phantom, Solflare, and Backpack wallets do NOT expose an API for dApps to pull native SOL arbitrarily from a user wallet without an explicit user transaction approval.
- **SPL Token Delegation**: SPL tokens support token delegate authorities with an amount limit, but native SOL is not an SPL token unless wrapped into wSOL.
- **Smart Contract Escrows/Streaming**: Protocols like Sablier or Superfluid (or Solana equivalents such as Zebec) require the user to pre-deposit funds into an escrow program or establish a token streaming account.

## Security & Architectural Analysis

### 1. Phishing / Drainer Risk of Delegations
Requesting broad approval or unlimited delegation from users creates severe security hazards and reputational risk. If CADELYT were to request broad key-delegation or custody:
- Any vulnerability in the server or billing key could drain customer funds.
- Modern Solana wallets (Blowfish / Phantom guard) actively warn against or block transactions requesting open authority delegations.

### 2. The "Silent Debit" Anti-Pattern
Silently debiting a user's wallet without real-time interaction contradicts Web3 transparency and security best practices. Web3 users expect explicit signature requests for state mutations and fund movements.

### 3. Price Volatility of SOL
A fixed USD price (e.g. $9.99/mo) means the SOL equivalent fluctuates dynamically based on market exchange rates. An automated pull of a variable SOL quantity without user re-confirmation poses price slippage and dispute risks.

## Decision

1. **Model: Customer-Initiated Invoice & Extension**
   - Each billing cycle, the user generates a one-time payment invoice (valid for 1 hour).
   - The user signs the transfer in their connected Solana wallet (e.g., Phantom) to the verified CADELYT treasury address.
   - The server verifies the confirmed on-chain transaction against the exact invoice parameters and extends `current_period_end` by 30 days.

2. **Grace Period & Notification Flow**
   - When `current_period_end` is within 3 days of expiration, the app notifies the user via Telegram and the dashboard banner that renewal is due.
   - If `current_period_end` lapses, the subscription transitions to `expired` after a 24-hour grace period, gracefully downgrading tracked wallets to the `free` tier limit.

3. **Disabled Automatic Renewal**
   - No automatic recurring pull or background wallet debiting shall be implemented or attempted for native SOL.
   - Any recurring billing proposal in the future must undergo security review and rely on an audited, non-custodial SPL escrow program with hard per-period caps.
