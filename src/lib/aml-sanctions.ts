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

export type AmlRiskLevel = "low" | "medium" | "high" | "critical";
export type AmlProgramCategory =
  | "privacy_mixer"
  | "privacy_protocol"
  | "cross_chain_bridge";

export type AmlSignalCode =
  | "OFAC_COUNTERPARTY"
  | "PRIVACY_MIXER_PROGRAM"
  | "CROSS_CHAIN_BRIDGE"
  | "DUSTING_INBOUND_MICRO_SOL";

export interface AmlProgramDescriptor {
  programId: string;
  name: string;
  category: AmlProgramCategory;
  baseWeight: number;
}

export interface AmlSignal {
  code: AmlSignalCode;
  severity: AmlRiskLevel;
  weight: number;
  label: string;
  detail: string;
  address?: string | undefined;
}

export interface AmlTransactionRisk {
  score: number;
  level: AmlRiskLevel;
  sanctioned_counterparties: SanctionedAddressEntry[];
  flagged_programs: Array<{
    programId: string;
    name: string;
    category: AmlProgramCategory;
  }>;
  signals: AmlSignal[];
  counterparties_checked: number;
}

/**
 * Verified Solana mainnet privacy mixers, ZK compression/privacy protocols,
 * and cross-chain bridges commonly observed in source-of-funds forensics.
 * Bridges are flagged strictly as informational medium-weight hops, never blocked alone.
 */
export const HIGH_RISK_AND_BRIDGE_PROGRAMS: ReadonlyMap<string, AmlProgramDescriptor> = new Map([
  [
    "4CgyHKuP6yi1vbmcdsArngEKcETR4nZupqYEMk2hEoQd",
    {
      programId: "4CgyHKuP6yi1vbmcdsArngEKcETR4nZupqYEMk2hEoQd",
      name: "Elusiv Privacy Pool",
      category: "privacy_mixer",
      baseWeight: 45,
    },
  ],
  [
    "SySTEM1eSU2p4BGQfQpimFEWWSC1XDFeun3Nqzz3rT7",
    {
      programId: "SySTEM1eSU2p4BGQfQpimFEWWSC1XDFeun3Nqzz3rT7",
      name: "Light Protocol System",
      category: "privacy_protocol",
      baseWeight: 18,
    },
  ],
  [
    "cTokenmWW8bLPjZEBAUgYy3zKxQZW6VKi7bqNFEVv3m",
    {
      programId: "cTokenmWW8bLPjZEBAUgYy3zKxQZW6VKi7bqNFEVv3m",
      name: "Light Protocol Compressed Token",
      category: "privacy_protocol",
      baseWeight: 18,
    },
  ],
  [
    "worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth",
    {
      programId: "worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth",
      name: "Wormhole Core Bridge",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb",
    {
      programId: "wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb",
      name: "Wormhole Token Bridge",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "DEbrdGj3HsRsAzx6uH4MKyREKxVAfBydijLUF3ygsFfh",
    {
      programId: "DEbrdGj3HsRsAzx6uH4MKyREKxVAfBydijLUF3ygsFfh",
      name: "deBridge Gate",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4",
    {
      programId: "src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4",
      name: "deBridge DLN Source",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo",
    {
      programId: "dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo",
      name: "deBridge DLN Destination",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf",
    {
      programId: "FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf",
      name: "Mayan Swap Bridge",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny",
    {
      programId: "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny",
      name: "Mayan Swift Bridge",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "45BazLaS2aKiN5CKcxp4iSbvFJN8fE5aBSX3vhabVsNA",
    {
      programId: "45BazLaS2aKiN5CKcxp4iSbvFJN8fE5aBSX3vhabVsNA",
      name: "Allbridge Core",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
  [
    "BBbD1WSjbHKfyE3TSFWF6vx1JV51c8msKSQy4ess6pXp",
    {
      programId: "BBbD1WSjbHKfyE3TSFWF6vx1JV51c8msKSQy4ess6pXp",
      name: "Allbridge Classic",
      category: "cross_chain_bridge",
      baseWeight: 15,
    },
  ],
]);

export function classifyRiskLevel(score: number): AmlRiskLevel {
  if (score >= 85) return "critical";
  if (score >= 50) return "high";
  if (score >= 15) return "medium";
  return "low";
}

const DUSTING_THRESHOLD_LAMPORTS = 50_000n; // 0.00005 SOL

export function assessTransactionAmlRisk(input: {
  accountKeys?:
    | readonly (
        | string
        | {
            pubkey: string;
            signer?: boolean | undefined;
            writable?: boolean | undefined;
          }
      )[]
    | null
    | undefined;
  programIds?: readonly string[] | undefined;
  solDeltaLamports?: bigint | string | null | undefined;
  isSigner?: boolean | undefined;
  extraSanctions?: ReadonlyMap<string, SanctionedAddressEntry> | null | undefined;
}): AmlTransactionRisk {
  const uniqueKeys = new Set<string>();
  for (const key of input.accountKeys ?? []) {
    const pubkey = typeof key === "string" ? key : key?.pubkey;
    if (pubkey && pubkey.trim()) {
      uniqueKeys.add(pubkey.trim());
    }
  }
  for (const pid of input.programIds ?? []) {
    if (pid && pid.trim()) {
      uniqueKeys.add(pid.trim());
    }
  }

  const allAddresses = Array.from(uniqueKeys);
  const sanctionedHits = findSanctionedAddresses(allAddresses, input.extraSanctions);
  const signals: AmlSignal[] = [];

  for (const hit of sanctionedHits) {
    signals.push({
      code: "OFAC_COUNTERPARTY",
      severity: "critical",
      weight: 100,
      label: `OFAC SDN Match (${hit.program})`,
      detail: `${hit.entityName} (${hit.address}) participated in transaction account keys.`,
      address: hit.address,
    });
  }

  const flaggedProgramsMap = new Map<
    string,
    { programId: string; name: string; category: AmlProgramCategory; baseWeight: number }
  >();
  for (const addr of allAddresses) {
    const prog = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(addr);
    if (prog) {
      flaggedProgramsMap.set(addr, {
        programId: prog.programId,
        name: prog.name,
        category: prog.category,
        baseWeight: prog.baseWeight,
      });
    }
  }

  const flagged_programs = Array.from(flaggedProgramsMap.values()).map(
    ({ programId, name, category }) => ({ programId, name, category }),
  );

  for (const prog of flaggedProgramsMap.values()) {
    const isMixer = prog.category === "privacy_mixer";
    signals.push({
      code: isMixer ? "PRIVACY_MIXER_PROGRAM" : "CROSS_CHAIN_BRIDGE",
      severity: isMixer ? "high" : "medium",
      weight: prog.baseWeight,
      label: isMixer ? `Privacy Pool: ${prog.name}` : `Bridge Hop: ${prog.name}`,
      detail: isMixer
        ? `Transaction interacted with shielded/privacy pool program ${prog.programId}.`
        : `Transaction invoked cross-chain bridge program ${prog.programId}.`,
      address: prog.programId,
    });
  }

  if (input.isSigner === false && input.solDeltaLamports !== undefined && input.solDeltaLamports !== null) {
    let delta: bigint | null = null;
    if (typeof input.solDeltaLamports === "bigint") {
      delta = input.solDeltaLamports;
    } else if (/^-?\d+$/.test(input.solDeltaLamports.trim())) {
      delta = BigInt(input.solDeltaLamports.trim());
    }
    if (delta !== null && delta > 0n && delta <= DUSTING_THRESHOLD_LAMPORTS) {
      signals.push({
        code: "DUSTING_INBOUND_MICRO_SOL",
        severity: "medium",
        weight: 15,
        label: "Micro-SOL Inbound Dust",
        detail: `Unsolicited inbound transfer of ${delta.toString()} lamports without wallet signature (possible address poisoning / dusting).`,
      });
    }
  }

  const rawScore = signals.reduce((sum, s) => sum + s.weight, 0);
  const score = Math.min(100, rawScore);
  return {
    score,
    level: classifyRiskLevel(score),
    sanctioned_counterparties: sanctionedHits,
    flagged_programs,
    signals,
    counterparties_checked: allAddresses.length,
  };
}
