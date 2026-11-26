/**
 * QuickNode Streams — Source-Level Filter Function (Copy & Paste into QuickNode Dashboard).
 *
 * Drops failed transactions, validator votes, and non-DEX spam at the QuickNode edge
 * BEFORE hitting https://cadelyt.com/api/webhooks/quicknode-stream — saving >95%
 * QuickNode credits & Vercel function invocations.
 */

const TRUSTED_DEX_PROGRAMS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // Jupiter v6
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB", // Jupiter v4
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM V4
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", // Raydium CPMM
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", // Raydium CLMM
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", // Pump.fun
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", // PumpSwap
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB", // Meteora Pools
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Orca Whirlpool
]);

const VOTE_PROGRAM_ID = "Vote111111111111111111111111111111111111111";

// Optional: add specific KOL / tracked wallet addresses here to filter strictly at QuickNode edge
const TRACKED_WALLETS = new Set([
  // "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
]);

function main(stream) {
  const blocks = Array.isArray(stream.data) ? stream.data : [stream.data];
  const filteredTxs = [];

  for (const block of blocks) {
    if (!block || !Array.isArray(block.transactions)) continue;

    for (const tx of block.transactions) {
      // 1. Drop failed / reverted transactions
      if (!tx || !tx.meta || tx.meta.err !== null) continue;

      const keys = tx.transaction?.message?.accountKeys || [];
      const keyStrings = keys.map((k) => (typeof k === "string" ? k : k?.pubkey)).filter(Boolean);

      // 2. Drop validator vote transactions
      if (keyStrings.includes(VOTE_PROGRAM_ID)) continue;

      // 3. Require at least one trusted DEX program ID
      const loadedWritable = tx.meta.loadedAddresses?.writable || [];
      const loadedReadonly = tx.meta.loadedAddresses?.readonly || [];
      const allKeys = [...keyStrings, ...loadedWritable, ...loadedReadonly];
      const isDexSwap = allKeys.some((pk) => TRUSTED_DEX_PROGRAMS.has(pk));
      if (!isDexSwap) continue;

      // 4. Optional wallet filter (if TRACKED_WALLETS is populated)
      if (TRACKED_WALLETS.size > 0) {
        const hasTracked = allKeys.some((pk) => TRACKED_WALLETS.has(pk));
        if (!hasTracked) continue;
      }

      filteredTxs.push({
        slot: block.slot,
        blockTime: block.blockTime,
        transaction: tx.transaction,
        meta: tx.meta,
      });
    }
  }

  return filteredTxs.length > 0 ? { data: filteredTxs } : null;
}
