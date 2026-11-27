import { beforeEach, describe, expect, it } from "vitest";
import {
  CHAIN_OBSERVATIONS_TABLE,
  createObservationMeshServices,
  resetObservationMeshCache,
} from "./observation-mesh.server";
import { observationFromNormalized } from "./observation-facts";
import type { ActivityIntelligence, NormalizedActivity } from "./solana-activity";

const ADDRESS = "So11111111111111111111111111111111111111112";
const SIGNATURE = "5".repeat(64);

const intelligence: ActivityIntelligence = {
  is_signer: true,
  is_fee_payer: true,
  is_writable: true,
  has_sol_balance_change: false,
  has_token_balance_change: true,
  wallet_fee_lamports: 5000,
  transaction_fee_lamports: 5000,
  involvement: "SIGNER_FEE_PAYER",
  token_metadata_status: "complete",
  wallet: {
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    has_sol_balance_change: false,
    has_token_balance_change: true,
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    involvement: "SIGNER_FEE_PAYER",
  },
  mev_tip: null,
  failure: null,
};

const normalized: NormalizedActivity = {
  signature: SIGNATURE,
  slot: 900,
  block_time: "2026-11-27T00:00:00.000Z",
  status: "success",
  fee_lamports: 5000,
  classification: "swap",
  token_deltas: [{ mint: "Mint111", amountDelta: "1000", decimals: 6, uiAmountDelta: 0.001 }],
  token_metadata_status: "complete",
  intelligence,
};

const storedRow = {
  address: ADDRESS,
  signature: SIGNATURE,
  slot: 900,
  block_time: "2026-11-27T00:00:00.000Z",
  status: "success",
  fee_lamports: 5000,
  classification: "swap",
  payload: { deltas: normalized.token_deltas, intelligence },
  source_host: "rpc.example.com",
};

type QueryError = { code?: string; message?: string } | null;

function makeFakeClient(
  rows: Record<string, unknown>[],
  options: {
    queryError?: QueryError;
    upsertError?: QueryError;
  } = {},
) {
  const state = {
    queries: 0,
    upserts: [] as Record<string, unknown>[][],
    tables: [] as string[],
  };

  const client = {
    from(table: string) {
      state.tables.push(table);
      return {
        select() {
          return {
            eq(_column: string, value: string) {
              return {
                async in(_col: string, values: string[]) {
                  state.queries += 1;
                  if (options.queryError) {
                    return { data: null, error: options.queryError };
                  }
                  return {
                    data: rows.filter(
                      (row) =>
                        row["address"] === value && values.includes(String(row["signature"])),
                    ),
                    error: null,
                  };
                },
              };
            },
          };
        },
        async upsert(rowsToWrite: Record<string, unknown>[]) {
          state.upserts.push(rowsToWrite);
          return { error: options.upsertError ?? null };
        },
      };
    },
  };

  return { client: client as never, state };
}

describe("observation-mesh: lookup", () => {
  beforeEach(() => resetObservationMeshCache());

  it("returns parsed facts for the requested signatures", async () => {
    const { client, state } = makeFakeClient([storedRow, { ...storedRow, signature: "other" }]);
    const mesh = createObservationMeshServices({ client });

    const facts = await mesh.findObservations(ADDRESS, [SIGNATURE, "missing"]);

    expect(state.queries).toBe(1);
    expect(state.tables).toEqual([CHAIN_OBSERVATIONS_TABLE]);
    expect(facts.size).toBe(1);
    const fact = facts.get(SIGNATURE);
    expect(fact).toMatchObject({
      address: ADDRESS,
      signature: SIGNATURE,
      slot: 900,
      status: "success",
      classification: "swap",
    });
    expect(fact?.token_deltas).toHaveLength(1);
    expect(fact?.intelligence?.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("skips malformed payloads instead of throwing", async () => {
    const { client } = makeFakeClient([
      { ...storedRow, payload: { deltas: "not-an-array" } },
      { ...storedRow, signature: "6".repeat(64), status: "pending" },
    ]);
    const mesh = createObservationMeshServices({ client });
    await expect(mesh.findObservations(ADDRESS, [SIGNATURE])).resolves.toEqual(new Map());
  });

  it("degrades to empty when the relation is missing", async () => {
    const { client } = makeFakeClient([], {
      queryError: { code: "PGRST205", message: "Could not find the table" },
    });
    const mesh = createObservationMeshServices({ client });
    await expect(mesh.findObservations(ADDRESS, [SIGNATURE])).resolves.toEqual(new Map());
  });

  it("does not query for an empty signature list", async () => {
    const { client, state } = makeFakeClient([]);
    const mesh = createObservationMeshServices({ client });
    await expect(mesh.findObservations(ADDRESS, [])).resolves.toEqual(new Map());
    expect(state.queries).toBe(0);
  });
});

describe("observation-mesh: publish", () => {
  beforeEach(() => resetObservationMeshCache());

  it("writes the normalized envelope and serves it from L1 afterwards", async () => {
    const { client, state } = makeFakeClient([]);
    const mesh = createObservationMeshServices({ client });
    const fact = observationFromNormalized(ADDRESS, "rpc.example.com", normalized);

    await mesh.recordObservations([fact]);
    expect(state.upserts).toHaveLength(1);
    expect(state.upserts[0]?.[0]).toMatchObject({
      address: ADDRESS,
      signature: SIGNATURE,
      status: "success",
      classification: "swap",
      source_host: "rpc.example.com",
      payload: { deltas: normalized.token_deltas, intelligence },
    });

    // A subsequent lookup is answered from the process-local fact cache,
    // without a Postgres round trip.
    const facts = await mesh.findObservations(ADDRESS, [SIGNATURE]);
    expect(state.queries).toBe(0);
    expect(facts.get(SIGNATURE)?.signature).toBe(SIGNATURE);
  });

  it("never throws when the publish fails", async () => {
    const { client } = makeFakeClient([], {
      upsertError: { code: "PGRST205", message: "Could not find the table" },
    });
    const mesh = createObservationMeshServices({ client });
    await expect(
      mesh.recordObservations([observationFromNormalized(ADDRESS, null, normalized)]),
    ).resolves.toBeUndefined();
  });
});
