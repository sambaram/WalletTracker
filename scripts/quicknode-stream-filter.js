/**
 * =========================================================================
 * CADELYT — QuickNode Stream Filter Function (Solana Mainnet)
 * =========================================================================
 *
 * HOW TO USE IN QUICKNODE STREAMS:
 * 1. Go to QuickNode Dashboard -> Streams -> Create Stream.
 * 2. Network: Solana Mainnet.
 * 3. Dataset: Transactions (with metadata and inner instructions).
 * 4. Paste this code directly into the "Filter / Transform Code" editor.
 * 5. Destination URL:
 *    - Production (Vercel): https://cadelyt.com/api/webhooks/quicknode-stream
 *    - Dedicated Worker (Fly.io): https://cadelyt-telegram-bot.fly.dev/api/webhooks/quicknode-stream
 * 6. Custom Headers:
 *    - x-quicknode-secret: <YOUR_QUICKNODE_STREAM_SECRET>
 *
 * CREDIT ECONOMICS (Zero RPC burn for 50-200 users):
 * - Normal JSON-RPC Polling: 500 wallets x 60 calls/hr x 24h = millions of credits burned daily!
 * - QuickNode Streams: Filter runs at QuickNode's Edge. You only receive the
 *   exact DEX swaps relevant to Cadelyt. 0 calls to getSignaturesForAddress / getTransaction!
 */

// Trusted Solana DEX Program IDs
const TRUSTED_DEX_PROGRAMS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // Jupiter v6
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB", // Jupiter v4
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM v4
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", // Raydium CPMM
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn", // Raydium CLMM
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", // Pump.fun
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", // PumpSwap
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB", // Meteora Dynamic Pools
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Orca Whirlpool
]);

// Minimum delta threshold (0.01 SOL = 10,000,000 lamports) to discard dust spam
const MIN_SOL_DUST_LAMPORTS = 10_000_000;

function main(stream) {
  const data = stream.data;
  if (!data) return null;

  // Handle stream payloads: block transactions or individual txs
  const transactions = Array.isArray(data)
    ? data
    : Array.isArray(data.transactions)
      ? data.transactions
      : [data];

  const matched = [];

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];

    // 1. Chặn giao dịch lỗi: err !== null (loại bỏ ngay tại edge của QuickNode)
    if (!tx || !tx.meta || tx.meta.err !== null) {
      continue;
    }

    // 2. Chặn giao dịch không tương tác với bất kỳ DEX Program uy tín nào
    const accountKeys = tx.transaction?.message?.accountKeys || [];
    let hasDexInteraction = false;

    for (let k = 0; k < accountKeys.length; k++) {
      const key = typeof accountKeys[k] === "string" ? accountKeys[k] : accountKeys[k]?.pubkey;
      if (key && TRUSTED_DEX_PROGRAMS.has(key)) {
        hasDexInteraction = true;
        break;
      }
    }

    // Kiểm tra thêm trong innerInstructions nếu router gọi gián tiếp qua CPI
    if (!hasDexInteraction && tx.meta.innerInstructions) {
      const innerList = tx.meta.innerInstructions;
      for (let j = 0; j < innerList.length; j++) {
        const ixs = innerList[j].instructions || [];
        for (let m = 0; m < ixs.length; m++) {
          if (ixs[m].programId && TRUSTED_DEX_PROGRAMS.has(ixs[m].programId)) {
            hasDexInteraction = true;
            break;
          }
        }
        if (hasDexInteraction) break;
      }
    }

    if (!hasDexInteraction) {
      continue;
    }

    // 3. Lọc giao dịch bụi (Dust transfers): Bỏ qua giao dịch < 0.01 SOL hoặc không có biến động token
    const preBalances = tx.meta.preBalances || [];
    const postBalances = tx.meta.postBalances || [];
    let hasSignificantSolDelta = false;

    const count = Math.min(preBalances.length, postBalances.length);
    for (let b = 0; b < count; b++) {
      const delta = Math.abs(postBalances[b] - preBalances[b]);
      if (delta >= MIN_SOL_DUST_LAMPORTS) {
        hasSignificantSolDelta = true;
        break;
      }
    }

    // Kiểm tra biến động SPL token balances (e.g. USDC, Meme tokens)
    const preTokens = tx.meta.preTokenBalances || [];
    const postTokens = tx.meta.postTokenBalances || [];
    const hasTokenDelta = preTokens.length > 0 || postTokens.length > 0;

    if (!hasSignificantSolDelta && !hasTokenDelta) {
      continue;
    }

    // Giao dịch hợp lệ, đầy đủ meta và inner instructions -> Đẩy về Cadelyt
    matched.push(tx);
  }

  // Nếu không có giao dịch thỏa mãn, QuickNode drop payload -> 0 credits / bandwidth tốn thêm
  if (matched.length === 0) {
    return null;
  }

  return { transactions: matched };
}
