import { useEffect, useRef } from "react";

/**
 * OpenAI Codex-style ASCII Character Trail Effect
 *
 * Renders a fixed grid of monospace ASCII characters (`_`, `-`, `>`, `o`, `+`, `~`, `/`, `\`)
 * that subtly illuminate, morph, and fade behind the cursor as it moves across the screen.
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

    // Grid sizing
    const charWidth = 14;
    const charHeight = 18;
    const font = "11px 'Geist Mono', monospace, ui-monospace";

    let cols = 0;
    let rows = 0;
    let grid: Float32Array; // Stores energy/opacity (0.0 to 1.0)
    let charIndices: Uint8Array; // Which char to show

    // Characters commonly used in OpenAI Codex / Terminal art
    const glyphs = ["_", "-", "-", ">", ">", "o", "x", "+", "~", "·"];

    const initGrid = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;

      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.scale(dpr, dpr);

      cols = Math.ceil(w / charWidth);
      rows = Math.ceil(h / charHeight);

      grid = new Float32Array(cols * rows);
      charIndices = new Uint8Array(cols * rows);

      for (let i = 0; i < cols * rows; i++) {
        grid[i] = 0;
        charIndices[i] = Math.floor(Math.random() * glyphs.length);
      }
    };

    initGrid();

    let animId: number;
    let lastX = -1000;
    let lastY = -1000;

    const onMouseMove = (e: MouseEvent) => {
      const x = e.clientX;
      const y = e.clientY;

      // Calculate grid coordinate
      const currentCol = Math.floor(x / charWidth);
      const currentRow = Math.floor(y / charHeight);

      // Radius in grid cells
      const radius = 4;
      for (let r = -radius; r <= radius; r++) {
        for (let c = -radius; c <= radius; c++) {
          const col = currentCol + c;
          const row = currentRow + r;

          if (col >= 0 && col < cols && row >= 0 && row < rows) {
            const dist = Math.hypot(c, r);
            if (dist <= radius) {
              const idx = row * cols + col;
              // Strongest at center, falloff at edge
              const intensity = (1 - dist / radius) * 0.95;
              if (intensity > grid[idx]!) {
                grid[idx] = intensity;
                // Morph character randomly when energized
                charIndices[idx] = Math.floor(Math.random() * glyphs.length);
              }
            }
          }
        }
      }

      lastX = x;
      lastY = y;
    };

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("resize", initGrid);

    let lastTime = performance.now();

    const render = (now: number) => {
      const delta = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Fade factor per second (fade out smoothly over ~1.2s)
      const decay = Math.exp(-2.2 * delta);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          let val = grid[idx]!;

          if (val > 0.01) {
            val *= decay;
            grid[idx] = val;

            const char = glyphs[charIndices[idx]!]!;
            const posX = c * charWidth + charWidth / 2;
            const posY = r * charHeight + charHeight / 2;

            // Opacity curve: crisp and clean
            const alpha = Math.min(val * 0.85, 0.75);

            // Subtle color tint (pure crisp white / faint cyan glow like OpenAI Codex)
            ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
            ctx.fillText(char, posX, posY);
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
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
      aria-hidden="true"
    />
  );
}
