import { describe, expect, it } from "vitest";
import type { Database, Tables, TablesInsert, TablesUpdate } from "../integrations/supabase/types";

describe("Database Schema Contracts (Migrations 0000-0012)", () => {
  it("verifies all 9 application tables exist in Database public schema", () => {
    type PublicTables = keyof Database["public"]["Tables"];
    const expectedTables: PublicTables[] = [
      "plans",
      "subscriptions",
      "tracked_wallets",
      "wallet_activity",
      "invoices",
      "billing_payment_signatures",
      "telegram_link_tokens",
      "telegram_links",
      "telegram_alert_deliveries",
    ];

    expect(expectedTables).toHaveLength(9);
  });

  it("verifies invoice row contract matches migration 0006 and 0007", () => {
    const invoiceRow: Tables<"invoices"> = {
      id: "11111111-1111-1111-1111-111111111111",
      user_id: "22222222-2222-2222-2222-222222222222",
      plan_id: "pro",
      amount_lamports: 50_000_000,
      recipient_address: "So11111111111111111111111111111111111111112",
      network: "mainnet-beta",
      status: "pending",
      payment_signature: null,
      settlement_status: "not_applicable",
      expires_at: new Date().toISOString(),
      paid_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    expect(invoiceRow.status).toBe("pending");
    expect(invoiceRow.settlement_status).toBe("not_applicable");
    expect(invoiceRow.amount_lamports).toBe(50_000_000);
  });

  it("verifies billing payment signature contract matches migration 0007", () => {
    const sigRow: Tables<"billing_payment_signatures"> = {
      signature: "5VERIFY_SIG_" + "1".repeat(60),
      invoice_id: "11111111-1111-1111-1111-111111111111",
      user_id: "22222222-2222-2222-2222-222222222222",
      recipient_address: "So11111111111111111111111111111111111111112",
      amount_lamports: 50_000_000,
      slot: 12345678,
      block_time: new Date().toISOString(),
      source_address: "Source11111111111111111111111111111111111111",
      created_at: new Date().toISOString(),
    };

    expect(sigRow.signature).toBeDefined();
    expect(sigRow.invoice_id).toBeDefined();
  });

  it("verifies telegram link and delivery contracts match migration 0007, 0009, 0010, 0012", () => {
    const linkRow: Tables<"telegram_links"> = {
      user_id: "22222222-2222-2222-2222-222222222222",
      chat_id: "123456789",
      linked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      hide_observed_only: true,
      hide_micro_dust: true,
      alert_on_aml_threat: true,
      min_sol_threshold: 0,
      min_conviction_multiple: 0,
      alert_on_first_token_buy: true,
      min_trade_usd: 100,
      min_trade_sol: 0.25,
      alert_action_types: "both",
      market_cap_filter: "any",
      confluence_only: false,
      alert_on_transfers: false,
      dca_cooldown_seconds: 180,
    };

    const deliveryRow: Tables<"telegram_alert_deliveries"> = {
      id: "33333333-3333-3333-3333-333333333333",
      user_id: "22222222-2222-2222-2222-222222222222",
      wallet_id: "44444444-4444-4444-4444-444444444444",
      activity_id: "55555555-5555-5555-5555-555555555555",
      chat_id: "123456789",
      status: "pending",
      attempts: 0,
      claim_version: 1,
      leased_until: null,
      last_attempt_at: null,
      delivered_at: null,
      last_error: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    expect(linkRow.chat_id).toBe("123456789");
    expect(deliveryRow.claim_version).toBe(1);
    expect(deliveryRow.status).toBe("pending");
  });

  it("verifies wallet activity has attempts column from migration 0002", () => {
    const activityInsert: TablesInsert<"wallet_activity"> = {
      wallet_id: "44444444-4444-4444-4444-444444444444",
      address: "So11111111111111111111111111111111111111112",
      signature: "5txsig" + "a".repeat(60),
      attempts: 0,
    };

    expect(activityInsert.attempts).toBe(0);
  });
});
