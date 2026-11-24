import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Link2,
  Share2,
  Sparkles,
  TrendingUp,
  Waves,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";

export interface ViralShareData {
  walletLabel: string;
  walletAddress: string;
  pnlSol: number;
  pnlPercent?: number;
}

interface ViralShareModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: ViralShareData | null;
  referralCode?: string;
}

const CARD_WIDTH = 1600;
const CARD_HEIGHT = 900;
const DEFAULT_PNL_PERCENT = 340;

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

function formatSol(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  return `+${safe.toLocaleString("en-US", {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  })} SOL`;
}

function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : DEFAULT_PNL_PERCENT;
  return `+${safe.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

export function buildXIntentUrl(text: string, referralCode: string): string {
  const referralUrl = `https://cadelyt.com?start=ref_${encodeURIComponent(referralCode)}`;
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(referralUrl)}`;
}

function createShareCard(
  data: ViralShareData,
  referralCode: string,
  pnlPercent: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.strokeStyle = "rgba(255,255,255,0.05)";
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

  const glow = ctx.createRadialGradient(1260, 130, 20, 1260, 130, 650);
  glow.addColorStop(0, "rgba(52,211,153,0.24)");
  glow.addColorStop(0.48, "rgba(52,211,153,0.055)");
  glow.addColorStop(1, "rgba(52,211,153,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.fillStyle = "#ffffff";
  ctx.font = '600 29px "Arial", sans-serif';
  ctx.fillText("CADELYT", 88, 92);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = '500 17px "Arial", sans-serif';
  ctx.fillText("SMART MONEY / PROOF OF ALPHA", 88, 128);

  drawRoundedRect(ctx, 1242, 62, 270, 54, 27);
  ctx.fillStyle = "rgba(52,211,153,0.14)";
  ctx.fill();
  ctx.strokeStyle = "rgba(52,211,153,0.48)";
  ctx.stroke();
  ctx.fillStyle = "#34d399";
  ctx.font = '600 16px "Arial", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("WHALE HUNTER", 1377, 96);
  ctx.textAlign = "left";

  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = '500 20px "Arial", sans-serif';
  ctx.fillText("COPYING", 88, 242);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 70px "Arial", sans-serif';
  ctx.fillText(data.walletLabel.slice(0, 28), 88, 326);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = '500 21px "Arial", sans-serif';
  ctx.fillText(shortAddress(data.walletAddress, 8), 88, 376);

  ctx.fillStyle = "#34d399";
  ctx.font = '600 122px "Arial", sans-serif';
  ctx.fillText(formatPercent(pnlPercent), 84, 548);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 46px "Arial", sans-serif';
  ctx.fillText(formatSol(data.pnlSol), 88, 620);

  drawRoundedRect(ctx, 72, 690, 1456, 142, 28);
  ctx.fillStyle = "rgba(255,255,255,0.04)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.46)";
  ctx.font = '500 17px "Arial", sans-serif';
  ctx.fillText("JOIN THE SIGNAL", 108, 738);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 27px "Arial", sans-serif';
  ctx.fillText(`35% recurring SOL commissions · Code ${referralCode.slice(0, 24)}`, 108, 776);
  ctx.fillStyle = "#34d399";
  ctx.font = '600 16px "Arial", sans-serif';
  const referralPath = `cadelyt.com?start=ref_${encodeURIComponent(referralCode)}`;
  ctx.fillText(referralPath, 108, 812);

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not render the PnL card."));
    }, "image/png");
  });
}

export function ViralShareModal({
  open,
  onOpenChange,
  data,
  referralCode,
}: ViralShareModalProps) {
  const [copied, setCopied] = useState(false);
  const [localReferral, setLocalReferral] = useState("trader");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const walletAddress = localStorage.getItem("cadelyt_wallet_address");
    if (walletAddress) setLocalReferral(walletAddress);
  }, []);

  if (!data) return null;
  const shareData = data;
  const pnlPercent = data.pnlPercent ?? DEFAULT_PNL_PERCENT;
  const referral = referralCode?.trim() || localReferral;
  const referralUrl = `https://cadelyt.com?start=ref_${encodeURIComponent(referral)}`;
  const shareText = `I'm copying ${data.walletLabel} on CADELYT: ${formatPercent(pnlPercent)} PnL and ${formatSol(data.pnlSol)} tracked. Join the smart money loop and earn 35% lifetime referral commissions.`;
  const xIntentUrl = buildXIntentUrl(shareText, referral);

  async function copyText(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not copy to the clipboard.");
    }
  }

  async function downloadCard() {
    try {
      const canvas = createShareCard(shareData, referral, pnlPercent);
      const blob = await canvasToBlob(canvas);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = "cadelyt-whale-pnl-card.png";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      toast.success("High-resolution PnL card downloaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate the card.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-white/[0.12] bg-[#050505] p-0 text-white sm:max-w-3xl sm:rounded-[28px]">
        <div className="p-6 sm:p-8">
          <DialogHeader className="pr-8">
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#34d399]">
              <Sparkles className="h-3.5 w-3.5" />
              Viral PnL receipt
            </div>
            <DialogTitle className="text-2xl font-medium tracking-tight text-white">
              Post the proof. Keep the referral loop.
            </DialogTitle>
            <DialogDescription className="max-w-xl text-sm leading-relaxed text-zinc-400">
              Share a high-resolution whale card with X intent pre-filled. Your referral link
              attributes 35% recurring SOL commissions.
            </DialogDescription>
          </DialogHeader>

          <div className="relative mt-6 overflow-hidden rounded-[24px] border border-white/[0.13] bg-black p-5 sm:p-7">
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
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#34d399]/35 bg-[#34d399]/10 px-3 py-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#34d399]">
                <Waves className="h-3 w-3" />
                Whale Hunter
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
              <div className="mt-8 flex flex-wrap items-end gap-x-5 gap-y-2">
                <div className="text-5xl font-semibold tracking-tight text-[#34d399] sm:text-7xl">
                  {formatPercent(pnlPercent)}
                </div>
                <div className="pb-1 text-xl font-medium text-white sm:text-3xl">
                  {formatSol(data.pnlSol)}
                </div>
              </div>
            </div>

            <div className="relative mt-10 flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-zinc-950/80 px-4 py-4 sm:flex-row sm:items-end">
              <div>
                <div className="text-[9px] uppercase tracking-[0.18em] text-zinc-500">
                  Referral engine
                </div>
                <div className="mt-1 text-sm text-white">
                  35% recurring SOL commissions
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-500">
                  {shortAddress(referral, 10)}
                </div>
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34d399]">
                <TrendingUp className="h-3.5 w-3.5" />
                cadelyt.com
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              asChild
              className="h-11 rounded-full bg-[#34d399] font-semibold text-black hover:bg-[#6ee7b7]"
            >
              <a
                data-testid="x-share-link"
                href={xIntentUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Share2 className="h-4 w-4" />
                Share on X
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={downloadCard}
              className="h-11 rounded-full border-white/[0.14] bg-transparent text-white hover:bg-[rgba(255,255,255,0.06)]"
            >
              <Download className="h-4 w-4" />
              Download high-res card
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyText(shareText, "PnL post copied.")}
              className="h-11 rounded-full border-white/[0.14] bg-transparent text-white hover:bg-[rgba(255,255,255,0.06)]"
            >
              {copied ? <Check className="h-4 w-4 text-[#34d399]" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy brag post"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyText(referralUrl, "Referral link copied.")}
              className="h-11 rounded-full border-white/[0.14] bg-transparent text-white hover:bg-[rgba(255,255,255,0.06)]"
            >
              <Link2 className="h-4 w-4" />
              Copy 35% referral link
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
