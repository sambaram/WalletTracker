import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) {
      if (typeof supabase.auth.getSession === "function") {
        const sessionRes = await supabase.auth.getSession();
        if (sessionRes?.data?.session?.user) return;
      }
      throw redirect({ to: "/auth" });
    }
  },
  component: () => <Outlet />,
});
