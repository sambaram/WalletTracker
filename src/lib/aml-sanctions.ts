import { isValidSolanaAddress } from "./solana";

export interface SanctionedAddressEntry {
  address: string;
  list: "OFAC_SDN" | "CUSTOM_BLOCKLIST" | "SCORECHAIN";
  entityName: string;
  program: string;
  uid?: string | undefined;
}

export interface LocalSanctionCheckResult {
  sanctioned: boolean;
  entry: SanctionedAddressEntry | null;
}

/**
 * Official US Treasury OFAC Specially Designated Nationals (SDN) Solana addresses.
 * Kept in-memory for zero-latency (0ms) Layer 1 blocking in both Edge/Server and UI risk badges,
 * and supplemented dynamically by the live OFAC SDN feed refresher (`aml-screening.server.ts`).
 */
export const OFAC_SDN_SOLANA_SEED: readonly SanctionedAddressEntry[] = [
  {
    address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
    list: "OFAC_SDN",
    entityName: "SOKOLOVSKI, Rolan",
    program: "ILLICIT-DRUGS-EO14059",
    uid: "56360",
  },
  {
    address: "6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U",
    list: "OFAC_SDN",
    entityName: "SHPS SHELBIT (SHELBIT EXCHANGE)",
    program: "SDGT",
    uid: "58287",
  },
  {
    address: "Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH",
    list: "OFAC_SDN",
    entityName: "OFAC Designated Solana Wallet",
    program: "OFAC-SDN-SOL",
  },
  {
    address: "FuCC7GoYwt5TsNTjWL23Xx9UKCvC18chjMEFPL3vJDCC",
    list: "OFAC_SDN",
    entityName: "OFAC Designated Solana Wallet",
    program: "OFAC-SDN-SOL",
  },
] as const;

const SEED_MAP = new Map<string, SanctionedAddressEntry>(
  OFAC_SDN_SOLANA_SEED.map((entry) => [entry.address, entry]),
);

const SOLANA_OFAC_ADDRESS_REGEX =
  /(?:alt\.\s*)?Digital Currency Address - SOL\s+([1-9A-HJ-NP-Za-km-z]{32,44})/gi;

function parseFirstCsvColumns(line: string): [string, string, string] {
  const cols: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length && cols.length < 4; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      cols.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (cols.length < 4) cols.push(current.trim());
  return [cols[0] ?? "", cols[1] ?? "", cols[3] ?? ""];
}

/**
 * Parses official US Treasury `sdn.csv` content and extracts all designated
 * `Digital Currency Address - SOL` base58 Solana public keys.
 */
export function parseOfacSdnCsvForSolana(csvText: string): SanctionedAddressEntry[] {
  if (!csvText || typeof csvText !== "string") return [];

  const entries = new Map<string, SanctionedAddressEntry>();
  const lines = csvText.split(/\r?\n/);

  for (const line of lines) {
    if (!line || !line.includes("Digital Currency Address - SOL")) continue;
    SOLANA_OFAC_ADDRESS_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SOLANA_OFAC_ADDRESS_REGEX.exec(line)) !== null) {
      const addr = match[1]?.trim();
      if (!addr || !isValidSolanaAddress(addr)) continue;
      const [uid, rawName, rawProgram] = parseFirstCsvColumns(line);
      entries.set(addr, {
        address: addr,
        list: "OFAC_SDN",
        entityName: rawName.replace(/^"+|"+$/g, "") || "OFAC Designated Entity",
        program: rawProgram.replace(/^"+|"+$/g, "") || "OFAC-SDN",
        uid: uid || undefined,
      });
    }
  }

  return Array.from(entries.values());
}

/**
 * O(1) Layer 1 check against the built-in OFAC SDN Solana list plus optional
 * dynamically synced entries. Solana base58 addresses are case-sensitive.
 */
export function checkLocalOfacSanction(
  address: string | null | undefined,
  extraEntries?: ReadonlyMap<string, SanctionedAddressEntry> | null,
): LocalSanctionCheckResult {
  if (typeof address !== "string") {
    return { sanctioned: false, entry: null };
  }
  const clean = address.trim();
  if (!clean) {
    return { sanctioned: false, entry: null };
  }

  const fromExtra = extraEntries?.get(clean);
  if (fromExtra) {
    return { sanctioned: true, entry: fromExtra };
  }

  const fromSeed = SEED_MAP.get(clean);
  if (fromSeed) {
    return { sanctioned: true, entry: fromSeed };
  }

  return { sanctioned: false, entry: null };
}

/**
 * Screens an array of addresses (e.g., transaction counterparties) against Layer 1 OFAC SDN.
 */
export function findSanctionedAddresses(
  addresses: readonly (string | null | undefined)[],
  extraEntries?: ReadonlyMap<string, SanctionedAddressEntry> | null,
): SanctionedAddressEntry[] {
  const seen = new Set<string>();
  const hits: SanctionedAddressEntry[] = [];

  for (const addr of addresses) {
    if (!addr) continue;
    const clean = addr.trim();
    if (!clean || seen.has(clean)) continue;
    const res = checkLocalOfacSanction(clean, extraEntries);
    if (res.sanctioned && res.entry) {
      seen.add(clean);
      hits.push(res.entry);
    }
  }

  return hits;
}
