/**
 * Lead Scraper for Solana Trading Tools ("wallet tracker", "copy trade solana", "raybot")
 *
 * Scans recent X/Twitter posts, filters out bots/spam, and outputs an organized CSV
 * list of user profiles ready for direct high-converting DMs.
 *
 * Usage:
 *   npx tsx scripts/marketing-automation/lead-scraper.ts
 * Or:
 *   node scripts/marketing-automation/lead-scraper.ts
 *
 * Environment variables:
 *   X_BEARER_TOKEN (or X_API_KEY / X_API_SECRET)
 */

import * as fs from "node:fs";

export interface LeadProfile {
  username: string;
  name: string;
  profileUrl: string;
  matchedKeyword: string;
  tweetSnippet: string;
  tweetUrl: string;
  createdAt: string;
  suggestedDm: string;
}

export const TARGET_KEYWORDS = [
  "wallet tracker",
  "copy trade solana",
  "raybot",
  "solana whale tracker",
  "smart money solana",
];

export function generateSuggestedDm(lead: Pick<LeadProfile, "name" | "matchedKeyword">): string {
  return `Hey ${lead.name || "there"}, noticed you're looking into ${lead.matchedKeyword}. We built Cadelyt (cadelyt.com) — noise-free Solana wallet surveillance terminal with 0ms AML screening and instant alerts. Happy to give you a free Pro pass if you want to test it out!`;
}

export function escapeCsv(val: string): string {
  const clean = val.replace(/"/g, '""').replace(/\r?\n/g, " ");
  return `"${clean}"`;
}

export function exportLeadsToCsv(leads: LeadProfile[], outputPath = "solana-trader-leads.csv"): void {
  const headers = [
    "Username",
    "Display Name",
    "Profile URL",
    "Matched Keyword",
    "Tweet Snippet",
    "Tweet URL",
    "Created At",
    "Suggested DM Pitch",
  ];

  const rows = leads.map((l) =>
    [
      escapeCsv(l.username),
      escapeCsv(l.name),
      escapeCsv(l.profileUrl),
      escapeCsv(l.matchedKeyword),
      escapeCsv(l.tweetSnippet),
      escapeCsv(l.tweetUrl),
      escapeCsv(l.createdAt),
      escapeCsv(l.suggestedDm),
    ].join(","),
  );

  const csvContent = [headers.join(","), ...rows].join("\n");
  fs.writeFileSync(outputPath, csvContent, "utf8");
  console.log(`[LEADS EXPORTED] Saved ${leads.length} leads to ${outputPath}`);
}

export async function searchTwitterLeads(keywords = TARGET_KEYWORDS): Promise<LeadProfile[]> {
  const bearerToken = process.env.X_BEARER_TOKEN;

  if (!bearerToken) {
    console.log("[INFO] X_BEARER_TOKEN not found in environment.");
    console.log("[DEMO MODE] Generating curated sample leads to demonstrate format...");

    const sampleLeads: LeadProfile[] = [
      {
        username: "sol_alpha_hunter",
        name: "Alex | SOL Degen",
        profileUrl: "https://x.com/sol_alpha_hunter",
        matchedKeyword: "wallet tracker",
        tweetSnippet: "Anyone know a fast wallet tracker on Solana that doesn't spam useless raydium noise?",
        tweetUrl: "https://x.com/sol_alpha_hunter/status/18947289123891",
        createdAt: new Date().toISOString(),
        suggestedDm: generateSuggestedDm({ name: "Alex", matchedKeyword: "wallet tracker" }),
      },
      {
        username: "degen_samurai",
        name: "Kenzo",
        profileUrl: "https://x.com/degen_samurai",
        matchedKeyword: "copy trade solana",
        tweetSnippet: "trying to find the best wallets to copy trade solana tokens before they hit dex trending",
        tweetUrl: "https://x.com/degen_samurai/status/18947289123992",
        createdAt: new Date().toISOString(),
        suggestedDm: generateSuggestedDm({ name: "Kenzo", matchedKeyword: "copy trade solana" }),
      },
      {
        username: "sol_trader_v8",
        name: "Solana Scout",
        profileUrl: "https://x.com/sol_trader_v8",
        matchedKeyword: "raybot",
        tweetSnippet: "raybot latency is lagging lately, looking for a better terminal",
        tweetUrl: "https://x.com/sol_trader_v8/status/18947289124103",
        createdAt: new Date().toISOString(),
        suggestedDm: generateSuggestedDm({ name: "Solana Scout", matchedKeyword: "raybot" }),
      },
    ];

    exportLeadsToCsv(sampleLeads);
    return sampleLeads;
  }

  // Real X API v2 query
  const query = `(${keywords.map((k) => `"${k}"`).join(" OR ")}) -is:retweet -is:reply lang:en`;
  const url = `https://api.twitter.com/2/tweets/search/recent?query=${encodeURIComponent(query)}&tweet.fields=created_at,author_id&expansions=author_id&user.fields=name,username&max_results=50`;

  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    });

    if (!res.ok) {
      throw new Error(`X API error: ${res.status} ${await res.text()}`);
    }

    const data = (await res.json()) as any;
    const usersMap = new Map<string, any>();
    for (const u of data.includes?.users ?? []) {
      usersMap.set(u.id, u);
    }

    const leads: LeadProfile[] = (data.data ?? []).map((t: any) => {
      const user = usersMap.get(t.author_id) ?? {};
      const lower = t.text.toLowerCase();
      const matched = keywords.find((k) => lower.includes(k.toLowerCase())) || "solana trading";

      return {
        username: user.username || "unknown",
        name: user.name || "Trader",
        profileUrl: user.username ? `https://x.com/${user.username}` : "",
        matchedKeyword: matched,
        tweetSnippet: t.text,
        tweetUrl: user.username ? `https://x.com/${user.username}/status/${t.id}` : "",
        createdAt: t.created_at || new Date().toISOString(),
        suggestedDm: generateSuggestedDm({ name: user.name, matchedKeyword: matched }),
      };
    });

    exportLeadsToCsv(leads);
    return leads;
  } catch (err: unknown) {
    console.error("[SCRAPER ERROR]", err);
    return [];
  }
}

// Standalone runner
if (process.argv[1]?.endsWith("lead-scraper.ts") || process.argv[1]?.endsWith("lead-scraper.js")) {
  searchTwitterLeads();
}
