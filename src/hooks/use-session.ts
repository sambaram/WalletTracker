import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

function buildSyntheticWalletSession(walletAddr: string): Session {
  return {
    access_token: `wallet-${walletAddr}`,
    refresh_token: `wallet-refresh-${walletAddr}`,
    expires_in: 3600 * 24,
    expires_at: Math.floor(Date.now() / 1000) + 3600 * 24,
    token_type: "bearer",
    user: {
      id: `wallet-${walletAddr.slice(0, 8)}`,
      app_metadata: {},
      user_metadata: { wallet_address: walletAddr },
      aud: "authenticated",
      created_at: new Date().toISOString(),
      email: `${walletAddr.slice(0, 4)}…${walletAddr.slice(-4)}@solana`,
    },
  } as unknown as Session;
}

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;

    function evaluateSession() {
      // 1. Check Supabase
      supabase.auth.getSession().then(({ data }) => {
        if (!mounted) return;
        if (data?.session) {
          setSession(data.session);
          setLoading(false);
          return;
        }

        // 2. Check local Solana wallet
        if (typeof window !== "undefined") {
          const walletAddr = localStorage.getItem("cadelyt_wallet_address");
          if (walletAddr) {
            setSession(buildSyntheticWalletSession(walletAddr));
            setLoading(false);
            return;
          }
        }

        setSession(null);
        setLoading(false);
      });
    }

    evaluateSession();

    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      if (!mounted) return;
      if (s) {
        setSession(s);
      } else {
        evaluateSession();
      }
    });

    const handleStorage = () => evaluateSession();
    window.addEventListener("storage", handleStorage);
    window.addEventListener("cadelyt:wallet-connected", handleStorage);

    return () => {
      mounted = false;
      data.subscription.unsubscribe();
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("cadelyt:wallet-connected", handleStorage);
    };
  }, []);

  return { session, loading };
}
