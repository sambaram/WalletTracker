import { Flame, Gift, Sparkles, UserPlus, Wallet, Zap } from "lucide-react";
import { useSeasonOnePoints } from "@/hooks/use-season-one-points";
import { cn } from "@/lib/utils";

interface SeasonOneBannerProps {
  variant?: "header" | "dashboard";
}

const RULES = [
  {
    label: "Connect wallet",
    reward: "+100 Points",
    icon: Wallet,
  },
  {
    label: "Track a wallet",
    reward: "+200 Points",
    icon: UserPlus,
  },
  {
    label: "Each 1 SOL swap",
    reward: "+1,000 Points",
    icon: Zap,
  },
  {
    label: "Invite a friend",
    reward: "+500 Points + 35% SOL",
    icon: Gift,
  },
] as const;

export function SeasonOneBanner({ variant = "dashboard" }: SeasonOneBannerProps) {
  const points = useSeasonOnePoints();

  if (variant === "header") {
    return (
      <div className="border-b border-emerald-300/15 bg-[linear-gradient(90deg,rgba(16,185,129,0.12),rgba(255,255,255,0.025),rgba(16,185,129,0.08))]">
        <div className="mx-auto flex min-h-9 max-w-7xl items-center justify-between gap-4 px-6 py-1.5 text-[11px] text-zinc-200 md:px-12">
          <div className="flex min-w-0 items-center gap-2.5">
            <Flame className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
            <p className="truncate">
              <span className="font-semibold text-white">Season 1: Early Adopters</span>
              <span className="hidden lg:inline">
                {" "}
                — connect, trade and earn Points. 100% converts to $CADEL at launch.
              </span>
              <span className="lg:hidden"> — connect &amp; trade to earn $CADEL Points.</span>
            </p>
          </div>
          <div
            aria-live="polite"
            className="shrink-0 rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-2.5 py-1 font-mono text-[10px] font-semibold tracking-[0.08em] text-emerald-200"
          >
            {points.total.toLocaleString("en-US")} PTS
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      id="season-one"
      aria-labelledby="season-one-title"
      className="relative overflow-hidden rounded-[22px] border border-emerald-300/20 bg-[radial-gradient(circle_at_85%_0%,rgba(52,211,153,0.16),transparent_38%),linear-gradient(135deg,rgba(255,255,255,0.055),rgba(255,255,255,0.012))] p-5 shadow-[0_24px_70px_-32px_rgba(52,211,153,0.45)] sm:p-6"
    >
      <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-emerald-300/10 blur-3xl" />
      <div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            Season 1 · Early Adopters Program
          </div>
          <h2 id="season-one-title" className="mt-2 text-lg font-medium tracking-tight text-white">
            Connect wallet &amp; trade to earn Points.
          </h2>
          <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-zinc-300">
            Keep 100% of your Season 1 Points. Every Point converts to $CADEL Token at launch.
          </p>
        </div>
        <div
          aria-live="polite"
          className="shrink-0 rounded-2xl border border-white/[0.12] bg-black/45 px-5 py-3 text-right shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
        >
          <div className="font-mono text-2xl font-semibold tracking-tight text-white">
            {points.total.toLocaleString("en-US")}
          </div>
          <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
            Season Points
          </div>
        </div>
      </div>

      <div className="relative mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {RULES.map((rule) => {
          const Icon = rule.icon;
          return (
            <div
              key={rule.label}
              className={cn(
                "flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/35 px-3.5 py-2.5",
                "transition-colors hover:border-emerald-300/25 hover:bg-black/50",
              )}
            >
              <span className="flex items-center gap-2 text-[11px] text-zinc-300">
                <Icon className="h-3.5 w-3.5 text-zinc-400" />
                {rule.label}
              </span>
              <span className="shrink-0 font-mono text-[10px] font-semibold text-emerald-200">
                {rule.reward}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
