import { describe, expect, it } from "vitest";
import { handleTelegramLoginRequest } from "./telegram-login.server";

const RAW_TOKEN = "a".repeat(64);

function loginClient(options: {
  consumedRow?: { user_id?: string; next_path?: string } | null;
  email?: string | null;
  hashedToken?: string | null;
}) {
  return {
    from(table: string) {
      expect(table).toBe("telegram_login_tokens");
      return {
        update: () => ({
          eq: () => ({
            is: () => ({
              gt: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: options.consumedRow ?? null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      };
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { email: options.email ?? "telegram-778899@telegram.cadelyt.com" } },
          error: null,
        }),
        generateLink: async () => ({
          data: { properties: { hashed_token: options.hashedToken ?? "hashed-token" } },
          error: null,
        }),
      },
    },
  };
}

describe("handleTelegramLoginRequest", () => {
  it("consumes the token and redirects to the auth callback with the hashed token", async () => {
    const res = await handleTelegramLoginRequest(
      new Request(`https://cadelyt.com/api/telegram-login?t=${RAW_TOKEN}`, { method: "GET" }),
      {
        client: loginClient({
          consumedRow: { user_id: "user-1", next_path: "/dashboard#billing-checkout" },
        }),
        webOrigin: "https://cadelyt.com",
      },
    );

    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location).toBe(
      "https://cadelyt.com/auth/callback?token_hash=hashed-token&type=magiclink&next=%2Fdashboard%23billing-checkout",
    );
    expect(location).not.toContain(RAW_TOKEN);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("redirects to a safe sign-in error when the token is invalid or already used", async () => {
    const res = await handleTelegramLoginRequest(
      new Request(`https://cadelyt.com/api/telegram-login?t=${RAW_TOKEN}`, { method: "GET" }),
      {
        client: loginClient({ consumedRow: null }),
        webOrigin: "https://cadelyt.com",
      },
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://cadelyt.com/auth?mode=signin&error=telegram_login",
    );
  });

  it("rejects non-GET requests", async () => {
    const res = await handleTelegramLoginRequest(
      new Request(`https://cadelyt.com/api/telegram-login?t=${RAW_TOKEN}`, { method: "POST" }),
      { client: loginClient({}), webOrigin: "https://cadelyt.com" },
    );
    expect(res.status).toBe(405);
  });
});
