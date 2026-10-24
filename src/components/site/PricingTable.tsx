import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const plansQuery = {
  queryKey: ["plans"],
  queryFn: async () => {
    const { data, error } = await supabase.from("plans").select("*").order("sort_order");
    if (error) throw error;
    return data;
  },
};

export function PricingTable() {
  const { data, isLoading } = useQuery(plansQuery);
  if (isLoading || !data)
    return <div className="grid gap-6 md:grid-cols-2"><Skeleton className="h-96" /><Skeleton className="h-96" /></div>;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {data.map((p) => {
        const pro = p.id === "pro";
        const features = (p.features as string[]) ?? [];
        return (
          <div key={p.id} className={cn("lift rounded-xl border p-8", pro ? "border-ink bg-ink text-ink-foreground" : "bg-background")}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">{p.name}</h3>
              {pro && <span className="rounded-full border border-ink-border px-2.5 py-0.5 text-xs text-ink-muted">Test mode</span>}
            </div>
            <div className="mt-6 flex items-baseline gap-1">
              <span className="tabular text-5xl font-semibold tracking-tight">${(p.price_cents / 100).toFixed(p.price_cents ? 2 : 0)}</span>
              <span className={pro ? "text-ink-muted" : "text-muted-foreground"}>/month</span>
            </div>
            <ul className="mt-8 space-y-3 text-sm">
              {features.map((f) => (
                <li key={f} className="flex gap-3"><Check className="mt-0.5 h-4 w-4 shrink-0" />{f}</li>
              ))}
            </ul>
            <Button asChild variant={pro ? "secondary" : "default"} className="press mt-10 w-full">
              <Link to="/auth" search={{ mode: "signup" }}>{pro ? "Start with Pro" : "Start free"}</Link>
            </Button>
          </div>
        );
      })}
    </div>
  );
}
