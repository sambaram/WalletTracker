import { useState } from "react";
import { Check, Copy, Download, Share2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { shortAddress } from "@/lib/solana";

export interface ViralShareWallet {
  walletLabel: string;
  walletAddress: string;
  pnlSol: number;
  winRate?: number;
}

interface ViralShareModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: ViralShareWallet | null;
  referralCode?: string;
}

const CARD_WIDTH = 1600;
const CARD_HEIGHT = 900;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatPnl(value: number): string {
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
  return `+${safeValue.toLocaleString("en-US", {
    minimumFractionDigits: safeValue % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  })} SOL`;
}

function createShareCard(data: ViralShareWallet, referralCode: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  ctx.lineWidth = 1;
  for (let x = 80; x < CARD_WIDTH; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CARD_HEIGHT);
    ctx.stroke();
  }
  for (let y = 80; y < CARD_HEIGHT; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CARD_WIDTH, y);
    ctx.stroke();
  }

  const glow = ctx.createRadialGradient(1260, 150, 20, 1260, 150, 620);
  glow.addColorStop(0, "rgba(52,211,153,0.24)");
  glow.addColorStop(0.5, "rgba(52,211,153,0.05)");
  glow.addColorStop(1, "rgba(52,211,153,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.fillStyle = "#ffffff";
  ctx.font = '600 28px "Arial", sans-serif';
  ctx.fillText("CADELYT", 88, 92);
  ctx.fillStyle = "rgba(255,255,255,0.52)";
  ctx.font = '500 18px "Arial", sans-serif';
  ctx.fillText("SMART MONEY / PROOF OF ALPHA", 88, 128);

  drawRoundedRect(ctx, 1274, 64, 238, 52, 26);
  ctx.fillStyle = "rgba(52,211,153,0.13)";
  ctx.fill();
  ctx.strokeStyle = "rgba(52,211,153,0.42)";
  ctx.stroke();
  ctx.fillStyle = "#34d399";
  ctx.font = '600 17px "Arial", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("7D REALIZED", 1393, 98);
  ctx.textAlign = "left";

  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = '500 20px "Arial", sans-serif';
  ctx.fillText("COPYING", 88, 246);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 72px "Arial", sans-serif';
  ctx.fillText(data.walletLabel.slice(0, 28), 88, 330);

  ctx.fillStyle = "rgba(255,255,255,0.56)";
  ctx.font = '500 22px "Arial", sans-serif';
  ctx.fillText(shortAddress(data.walletAddress, 8), 88, 382);

  ctx.fillStyle = "#34d399";
  ctx.font = '600 112px "Arial", sans-serif';
  ctx.fillText(formatPnl(data.pnlSol), 84, 548);

  if (typeof data.winRate === "number") {
    ctx.fillStyle = "rgba(255,255,255,0.54)";
    ctx.font = '500 22px "Arial", sans-serif';
    ctx.fillText(`${data.winRate.toFixed(1)}% win rate`, 90, 608);
  }

  drawRoundedRect(ctx, 72, 690, 1456, 142, 28);
  ctx.fillStyle = "rgba(255,255,255,0.035)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.11)";
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.46)";
  ctx.font = '500 17px "Arial", sans-serif';
  ctx.fillText("JOIN THE SIGNAL", 108, 738);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 27px "Arial", sans-serif';
  ctx.fillText(`35% recurring SOL commissions · Code ${referralCode.slice(0, 28)}`, 108, 788);

  ctx.fillStyle = "#34d399";
  ctx.font = '600 19px "Arial", sans-serif';
  ctx.fillText("cadelyt.com/smart-money", 1010, 788);

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not render the share card."));
    }, "image/png");
  });
}

export function ViralShareModal({
  open,
  onOpenChange,
  data,
  referralCode,
}: ViralShareModalProps) {
  const { session } = useSession();
  const [copied, setCopied] = useState(false);

  if (!data) return null;
  const shareData = data;

  const metadataAddress = session?.user.user_metadata?.["wallet_address"] as string | undefined;
  const resolvedReferralCode =
    referralCode?.trim() || metadataAddress || session?.user.id || "trader";
  const referralLink = `https://cadelyt.com/smart-money?ref=${encodeURIComponent(resolvedReferralCode)}`;
  const shareText = `I'm copying ${shareData.walletLabel} on CADELYT. ${formatPnl(shareData.pnlSol)} PnL tracked.`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(`${shareText}\n\n${referralLink}`);
      setCopied(true);
      toast.success("Share copy and referral link copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy the share text.");
    }
  }

  async function handleDownload() {
    try {
      const canvas = createShareCard(shareData, resolvedReferralCode);
      const blob = await canvasToBlob(canvas);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `cadelyt-${shareData.walletLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-pnl.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      toast.success("High-resolution PnL card downloaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate the share card.");
    }
  }

  async function handleShare() {
    try {
      const canvas = createShareCard(shareData, resolvedReferralCode);
      const blob = await canvasToBlob(canvas);
      const file = new File([blob], "cadelyt-smart-money-pnl.png", { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: "CADELYT Smart Money",
          text: `${shareText}\n${referralLink}`,
          files: [file],
        });
        return;
      }
      await handleCopy();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      toast.error("Native sharing is unavailable. Use Copy or Download instead.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-white/[0.12] bg-[#050505] p-0 text-white sm:max-w-3xl sm:rounded-[28px]">
        <div className="p-6 sm:p-8">
          <DialogHeader className="pr-8">
            <div className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.2em] text-[#34d399]">
              <Sparkles className="h-3.5 w-3.5" />
              Viral PnL receipt
            </div>
            <DialogTitle className="text-2xl font-medium tracking-tight text-white">
              Turn your edge into distribution.
            </DialogTitle>
            <DialogDescription className="max-w-xl text-sm leading-relaxed text-zinc-400">
              Export a branded high-resolution card with your referral code. Qualified referrals
              earn 35% recurring SOL commissions.
            </DialogDescription>
          </DialogHeader>

          <div className="relative mt-6 overflow-hidden rounded-[24px] border border-white/[0.12] bg-black p-5 sm:p-7">
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#34d399]/10 blur-3xl" />
            <div className="relative flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.22em] text-white">
                  CADELYT
                </div>
                <div className="mt-1 text-[9px] uppercase tracking-[0.18em] text-zinc-500">
                  Smart money / proof of alpha
                </div>
              </div>
              <span className="rounded-full border border-[#34d399]/35 bg-[#34d399]/10 px-3 py-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#34d399]">
                7D Realized
              </span>
            </div>

            <div className="relative mt-12">
              <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
                Copying
              </div>
              <div className="mt-1 text-3xl font-medium tracking-tight text-white sm:text-5xl">
                {data.walletLabel}
              </div>
              <div className="mt-2 font-mono text-[11px] text-zinc-500">
                {shortAddress(data.walletAddress, 8)}
              </div>
              <div className="mt-8 text-4xl font-semibold tracking-tight text-[#34d399] sm:text-6xl">
                {formatPnl(data.pnlSol)}
              </div>
              {typeof data.winRate === "number" && (
                <div className="mt-2 text-xs text-zinc-400">
                  {data.winRate.toFixed(1)}% win rate
                </div>
              )}
            </div>

            <div className="relative mt-10 flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-zinc-950/80 px-4 py-4 sm:flex-row sm:items-end">
              <div>
                <div className="text-[9px] uppercase tracking-[0.18em] text-zinc-500">
                  Join the signal
                </div>
                <div className="mt-1 text-sm text-white">
                  35% recurring SOL commissions
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-500">
                  Code {shortAddress(resolvedReferralCode, 8)}
                </div>
              </div>
              <div className="text-xs font-medium text-[#34d399]">
                cadelyt.com/smart-money
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Button
              type="button"
              onClick={handleShare}
              className="h-11 rounded-full bg-[#34d399] font-semibold text-black hover:bg-[#6ee7b7]"
            >
              <Share2 className="h-4 w-4" />
              Share card
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleCopy}
              className="h-11 rounded-full border-white/[0.14] bg-transparent text-white hover:bg-[rgba(255,255,255,0.06)]"
            >
              {copied ? <Check className="h-4 w-4 text-[#34d399]" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy post"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleDownload}
              className="h-11 rounded-full border-white/[0.14] bg-transparent text-white hover:bg-[rgba(255,255,255,0.06)]"
            >
              <Download className="h-4 w-4" />
              Download PNG
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
