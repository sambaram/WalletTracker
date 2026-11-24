import { useEffect } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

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
      on: (event: string, callback: (...args: any[]) => void) => void;
      raf: (time: number) => void;
      destroy: () => void;
      scrollTo: (target: string | number | HTMLElement, options?: { offset?: number; immediate?: boolean; duration?: number }) => void;
    };
    __lenis?: any;
  }
}

/**
 * SmoothScrollProvider
 * Official Lenis Smooth Scroll Engine (1.1.18) matching Lusion.co / Awwwards standard.
 * - Ultra-smooth exponential inertia physics
 * - Eliminates wheel jitter and synthetic scroll lag
 * - Frame-locked with GSAP ScrollTrigger for 120 FPS buttery transitions
 */
export function SmoothScrollProvider() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let lenisInstance: any = null;
    let tickerCallback: ((time: number) => void) | null = null;

    function initLenis() {
      if (!window.Lenis) return false;

      // Lusion.co signature smooth scroll curve & inertia physics:
      lenisInstance = new window.Lenis({
        duration: 1.25,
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

      // Frame-lock Lenis with GSAP ScrollTrigger to ensure zero desync
      lenisInstance.on("scroll", ScrollTrigger.update);

      tickerCallback = (time: number) => {
        lenisInstance?.raf(time * 1000);
      };
      gsap.ticker.add(tickerCallback);
      gsap.ticker.lagSmoothing(0);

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
        if (tickerCallback) gsap.ticker.remove(tickerCallback);
        lenisInstance?.destroy();
        delete window.__lenis;
      };
    }

    return () => {
      if (tickerCallback) gsap.ticker.remove(tickerCallback);
      lenisInstance?.destroy();
      delete window.__lenis;
    };
  }, []);

  return null;
}
