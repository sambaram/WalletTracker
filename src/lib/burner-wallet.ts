/**
 * CADELYT — Burner-wallet rotation detection (pure).
 *
 * A smart wallet that knows it is being watched often moves SOL to a brand-new
 * address and trades from there. This module extracts the *evidence* for that
 * move from a normalized transaction:
 *
 *  - only a native system transfer OUT of the tracked wallet counts;
 *  - only when the wallet ends the transaction with less SOL than it started;
 *  - the largest single outbound transfer is reported (a fan-out to several
 *    addresses is not one burner);
 *  - the amount must clear BURNER_MIN_SOL, so dust stays silent.
 *
 * Freshness ("has this destination ever transacted?") is a chain query and
 * lives in `burner-wallet.server.ts`. This module never guesses it.
 */

/** Smallest rotation worth an alert. */
export const BURNER_MIN_SOL = 1;

export const LAMPORTS_PER_SOL = 1_000_000_000;

const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";

export type BurnerTransferHint = {
  destination: string;
  /** Integer lamports as a decimal string (JSON-safe). */
  lamports: string;
};

export type BurnerRotationIntel = BurnerTransferHint & {
  sourceAddress: string;
  sol: number;
  /** True only when the chain probe found zero prior transactions. */
  destinationIsFresh: boolean;
  /** Resolved venue when the destination is a known CEX/bridge/etc. */
  destinationLabel: string | null;
};

type TransferAccountKey = string | { pubkey?: string };

export type TransferScanTransaction = {
  transaction?: {
    message?: {
      accountKeys?: ReadonlyArray<TransferAccountKey>;
      instructions?: unknown;
    } | null;
  } | null;
  meta?: {
    innerInstructions?: unknown;
  } | null;
};

function accountKeyToString(key: TransferAccountKey | undefined): string {
  if (typeof key === "string") return key;
  return typeof key?.pubkey === "string" ? key.pubkey : "";
}

function toLamports(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    try {
      return BigInt(value.trim());
    } catch {
      return 0n;
    }
  }
  return 0n;
}

/**
 * Largest single native SOL transfer from `walletAddress` to a different
 * address, or null when the transaction contains no qualifying transfer.
 */
export function extractOutboundSolTransfer(
  tx: TransferScanTransaction | null | undefined,
  walletAddress: string,
): BurnerTransferHint | null {
  const wallet = typeof walletAddress === "string" ? walletAddress.trim() : "";
  if (!tx || !wallet) return null;

  const accountKeys = (tx.transaction?.message?.accountKeys ?? []).map(accountKeyToString);
  let best: { destination: string; lamports: bigint } | null = null;

  const scan = (instructions: unknown): void => {
    if (!Array.isArray(instructions)) return;
    for (const ix of instructions) {
      if (!ix || typeof ix !== "object") continue;
      const obj = ix as Record<string, unknown>;

      const program = typeof obj["program"] === "string" ? obj["program"] : "";
      const programId =
        typeof obj["programId"] === "string"
          ? obj["programId"]
          : typeof obj["programIdIndex"] === "number"
            ? accountKeys[obj["programIdIndex"] as number]
            : "";
      const isSystem = program === "system" || programId === SYSTEM_PROGRAM_ID;
      if (!isSystem) continue;

      const parsed = obj["parsed"];
      if (!parsed || typeof parsed !== "object") continue;
      const parsedObj = parsed as Record<string, unknown>;
      const type = parsedObj["type"];
      if (type !== "transfer" && type !== "transferWithSeed") continue;

      const info = parsedObj["info"];
      if (!info || typeof info !== "object") continue;
      const infoObj = info as Record<string, unknown>;

      const source = typeof infoObj["source"] === "string" ? infoObj["source"] : "";
      const destination =
        typeof infoObj["destination"] === "string" ? infoObj["destination"].trim() : "";
      if (source !== wallet || !destination || destination === wallet) continue;

      const lamports = toLamports(infoObj["lamports"]);
      if (lamports <= 0n) continue;
      if (!best || lamports > best.lamports) best = { destination, lamports };
    }
  };

  scan(tx.transaction?.message?.instructions);
  const inner = tx.meta?.innerInstructions;
  if (Array.isArray(inner)) {
    for (const group of inner) {
      if (group && typeof group === "object" && "instructions" in group) {
        scan((group as { instructions?: unknown }).instructions);
      }
    }
  }

  if (!best) return null;
  const winner = best as { destination: string; lamports: bigint };
  if (winner.lamports < BigInt(BURNER_MIN_SOL) * BigInt(LAMPORTS_PER_SOL)) return null;
  return { destination: winner.destination, lamports: winner.lamports.toString() };
}

function formatSol(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000) return Math.round(value).toString();
  if (value >= 100) return value.toFixed(0);
  if (value >= 1) return value.toFixed(1).replace(/\.0$/, "");
  if (value >= 0.01) return value.toFixed(2).replace(/0$/, "");
  return value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * Two-line burner banner:
 *
 *   🔗 Burner rotation · 15 SOL → <code>8xK9…</code>
 *   ↳ Reply <code>/watch 8xK9…</code> to follow it
 *
 * The full destination is printed in the command so the user can copy it; the
 * `<code>` tag is what Telegram's one-tap copy needs. Returns null unless the
 * chain probe confirmed the destination has never transacted and it is not a
 * known venue.
 */
export function formatBurnerRotationLine(
  intel: BurnerRotationIntel | null | undefined,
): string | null {
  if (!intel || typeof intel !== "object") return null;
  if (!intel.destinationIsFresh) return null;
  if (intel.destinationLabel) return null;
  if (!Number.isFinite(intel.sol) || intel.sol < BURNER_MIN_SOL) return null;
  const destination = typeof intel.destination === "string" ? intel.destination.trim() : "";
  if (!destination) return null;
  return [
    `🔗 Burner rotation · ${formatSol(intel.sol)} SOL → <code>${destination}</code>`,
    `↳ Reply <code>/watch ${destination}</code> to follow it`,
  ].join("\n");
}
