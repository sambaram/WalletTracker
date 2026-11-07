import { useEffect, useRef } from "react";

/**
 * OpenAI Codex-style ASCII Character Cursor Trail
 *
 * Replicates the exact OpenAI Codex interactive effect:
 * - Fine, small monospace ASCII glyph grid (`-`, `_`, `>`, `o`, `·`)
 * - Thin, narrow trail along cursor path (1-2 characters wide)
 * - Noticeable delay before decay (~400ms hold, then smooth fade-out over ~1.8s)
 * - Renders at z-[1] so it naturally flows UNDER UI cards, boards, and surfaces (z-10+)
 *   and seamlessly re-appears when moving out of the board.
 */
export function CursorTrail() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isTouch || prefersReducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Small, crisp monospace grid sizing (matching Codex)
    const charWidth = 10;
    const charHeight = 15;
    const font = "10px 'Geist Mono', monospace, ui-monospace";

    let cols = 0;
    let rows = 0;
    let totalCells = 0;

    // State per cell
    let activeAt: Float64Array; // Timestamp when cell was energized (ms)
    let glyphIndex: Uint8Array; // Character displayed

    // Codex glyph set
    const glyphs = ["-", "_", ">", ">", "-", "_", "o", "·"];

    const initGrid = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;

      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(dpr, dpr);

      cols = Math.ceil(w / charWidth);
      rows = Math.ceil(h / charHeight);
      totalCells = cols * rows;

      activeAt = new Float64Array(totalCells);
      glyphIndex = new Uint8Array(totalCells);
    };

    initGrid();

    let animId: number;
    let lastX = -1000;
    let lastY = -1000;
    let hasMoved = false;

    // Energize a small cell radius around a point
    const energizeAt = (x: number, y: number, now: number, speed: number) => {
      const centerCol = Math.floor(x / charWidth);
      const centerRow = Math.floor(y / charHeight);

      // Tight, small radius: 1 cell radius (only immediate 1-neighbor cells)
      const radius = 1;
      for (let r = -radius; r <= radius; r++) {
        for (let c = -radius; c <= radius; c++) {
          const col = centerCol + c;
          const row = centerRow + r;

          if (col >= 0 && col < cols && row >= 0 && row < rows) {
            const dist = Math.hypot(c, r);
            if (dist <= 1.25) {
              const idx = row * cols + col;
              activeAt[idx] = now;

              // When moving quickly, prefer directional glyphs (-, _, >)
              // When moving slowly, mix in (o, ·)
              if (speed > 4) {
                glyphIndex[idx] = Math.random() > 0.4 ? 2 : Math.random() > 0.5 ? 0 : 1; // >, -, _
              } else {
                glyphIndex[idx] = Math.floor(Math.random() * glyphs.length);
              }
            }
          }
        }
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const now = performance.now();
      const x = e.clientX;
      const y = e.clientY;

      if (!hasMoved || lastX < 0) {
        lastX = x;
        lastY = y;
        hasMoved = true;
      }

      const dx = x - lastX;
      const dy = y - lastY;
      const dist = Math.hypot(dx, dy);

      // Interpolate along movement path so fast swipes leave a continuous unbroken fine line
      const step = 6; // px per sample
      const steps = Math.max(1, Math.floor(dist / step));

      for (let i = 1; i <= steps; i++) {
        const interpX = lastX + (dx * i) / steps;
        const interpY = lastY + (dy * i) / steps;
        energizeAt(interpX, interpY, now, dist);
      }

      lastX = x;
      lastY = y;
    };

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("resize", initGrid);

    // Timing parameters:
    // 1. delayMs: stays fully energized and visible for ~400ms
    // 2. fadeMs: then smoothly fades out over ~1800ms (total ~2.2s persistence)
    const delayMs = 400;
    const fadeMs = 1800;
    const totalDuration = delayMs + fadeMs;

    const render = (now: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const birth = activeAt[idx]!;

          if (birth > 0) {
            const elapsed = now - birth;

            if (elapsed >= totalDuration) {
              activeAt[idx] = 0;
              continue;
            }

            let alpha = 0.7;
            if (elapsed > delayMs) {
              // Fade curve after the delay
              const progress = (elapsed - delayMs) / fadeMs;
              alpha = 0.7 * (1 - progress);
            }

            if (alpha > 0.02) {
              const char = glyphs[glyphIndex[idx]!]!;
              const posX = c * charWidth + charWidth / 2;
              const posY = r * charHeight + charHeight / 2;

              // Soft white translucent character (Codex style)
              ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
              ctx.fillText(char, posX, posY);
            }
          }
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", initGrid);
      cancelAnimationFrame(animId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-[1] h-full w-full"
      aria-hidden="true"
    />
  );
}
