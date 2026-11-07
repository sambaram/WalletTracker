import { useEffect, useRef } from "react";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  hue: number;
}

export function CursorTrail() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    // Only run on clients with a fine pointer (desktop mouse/trackpad) and no reduced-motion preference
    if (typeof window === "undefined") return;
    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isTouch || prefersReducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId: number;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener("resize", handleResize);

    const particles: Particle[] = [];
    const maxParticles = 65;
    let mouse = { x: -100, y: -100 };
    let lastMouse = { x: -100, y: -100 };

    const handleMouseMove = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;

      const dx = mouse.x - lastMouse.x;
      const dy = mouse.y - lastMouse.y;
      const dist = Math.hypot(dx, dy);

      // Spawn subtle particles along the mouse movement path
      if (dist > 3) {
        const count = Math.min(Math.floor(dist / 5) + 1, 3);
        for (let i = 0; i < count; i++) {
          if (particles.length >= maxParticles) {
            particles.shift();
          }
          const interpX = lastMouse.x + dx * (i / count);
          const interpY = lastMouse.y + dy * (i / count);

          particles.push({
            x: interpX + (Math.random() - 0.5) * 4,
            y: interpY + (Math.random() - 0.5) * 4,
            vx: (Math.random() - 0.5) * 0.8 + dx * 0.05,
            vy: (Math.random() - 0.5) * 0.8 + dy * 0.05,
            size: Math.random() * 2.2 + 1.2,
            alpha: 0.75,
            // Subtle cool Solana purple/cyan/silver hues
            hue: Math.random() > 0.5 ? 265 + Math.random() * 25 : 175 + Math.random() * 20,
          });
        }
        lastMouse.x = mouse.x;
        lastMouse.y = mouse.y;
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      // Draw subtle glow connecting the most recent points if close
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]!;
        p.x += p.vx;
        p.y += p.vy;
        p.alpha *= 0.94;
        p.size *= 0.97;

        if (p.alpha <= 0.02 || p.size <= 0.3) {
          particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.hue}, 85%, 65%, ${p.alpha})`;
        ctx.shadowColor = `hsla(${p.hue}, 85%, 65%, ${p.alpha * 0.8})`;
        ctx.shadowBlur = 8;
        ctx.fill();
        ctx.restore();
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mousemove", handleMouseMove);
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
