import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // 1. Check if user is connected via Solana wallet
    if (typeof window !== "undefined") {
      const walletAddr = localStorage.getItem("cadelyt_wallet_address");
      if (walletAddr) {
        return; // Authenticated via Solana wallet! Proceed straight into dashboard!
      }
    }

    // 2. Fallback check for Supabase session
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!error && data?.user) {
        return; // Authenticated via Supabase user!
      }
    } catch (err) {
      if (err && typeof err === "object" && "to" in err) {
        throw err;
      }
    }

    throw redirect({
      to: "/auth",
      search: { mode: "signin" },
    });
  },
  component: () => <Outlet />,
});
