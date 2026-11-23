import { useEffect } from "react";

// Augment window object for Lenis global from /vendor/lenis.min.js
declare global {
  interface Window {
    Lenis?: new (options?: {
      duration?: number;
      easing?: (t: number) => number;
      direction?: "vertical" | "horizontal";
      gestureDirection?: "vertical" | "horizontal" | "both";
      smoothWheel?: boolean;
      wheelMultiplier?: number;
      touchMultiplier?: number;
      infinite?: boolean;
      autoResize?: boolean;
      syncTouch?: boolean;
      syncTouchLerp?: number;
    }) => {
      raf: (time: number) => void;
      destroy: () => void;
      scrollTo: (target: string | number | HTMLElement, options?: { offset?: number; immediate?: boolean; duration?: number }) => void;
    };
    __lenis?: any;
  }
}

/**
 * SmoothScrollProvider
 * Official Lenis Smooth Scroll Engine (1.1.18) matching Dulcedo / Awwwards Site-of-the-Day standard.
 * - Ultra-smooth exponential inertia physics
 * - Eliminates wheel jitter and synthetic scroll lag
 * - Native touch handling with momentum
 */
export function SmoothScrollProvider() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let lenisInstance: any = null;
    let rafId: number | null = null;

    function initLenis() {
      if (!window.Lenis) return false;

      // Dulcedo exact smooth scroll curve & inertia physics:
      // duration 1.25s, exponential ease-out with smoothWheel and touch inertia
      lenisInstance = new window.Lenis({
        duration: 1.2,
        easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        direction: "vertical",
        gestureDirection: "vertical",
        smoothWheel: true,
        wheelMultiplier: 1.0,
        touchMultiplier: 1.5,
        infinite: false,
        autoResize: true,
      });

      window.__lenis = lenisInstance;

      function raf(time: number) {
        lenisInstance?.raf(time);
        rafId = requestAnimationFrame(raf);
      }

      rafId = requestAnimationFrame(raf);
      return true;
    }

    if (!initLenis()) {
      // Script might still be loading in head
      const interval = setInterval(() => {
        if (initLenis()) {
          clearInterval(interval);
        }
      }, 50);

      const timeout = setTimeout(() => clearInterval(interval), 4000);
      return () => {
        clearInterval(interval);
        clearTimeout(timeout);
        if (rafId) cancelAnimationFrame(rafId);
        lenisInstance?.destroy();
        delete window.__lenis;
      };
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      lenisInstance?.destroy();
      delete window.__lenis;
    };
  }, []);

  return null;
}
