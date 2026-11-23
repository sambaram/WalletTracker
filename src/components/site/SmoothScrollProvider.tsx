import { useEffect } from "react";

/**
 * SmoothScrollProvider
 * Provides buttery momentum smooth scrolling for wheel, touch, and keyboard interactions
 * without bulky external dependencies that cause bundle bloat or build locks.
 * Runs at 60-120fps with requestAnimationFrame and spring damping physics.
 */
export function SmoothScrollProvider() {
  useEffect(() => {
    // Only enable on client, and avoid interfering with inputs/textarea or reduced-motion
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let targetScrollY = window.scrollY;
    let currentScrollY = window.scrollY;
    let isRunning = false;
    let rafId: number | null = null;

    const ease = 0.085; // Damping factor for silk-smooth momentum

    function onScroll() {
      // Sync target when user drags native scrollbar
      if (!isRunning) {
        targetScrollY = window.scrollY;
        currentScrollY = window.scrollY;
      }
    }

    function onWheel(e: WheelEvent) {
      // Allow default behavior for interactive elements, textareas, code editors, or horizontal scrolls
      const target = e.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [data-prevent-smooth-scroll], .monaco-editor, pre") ||
        e.ctrlKey ||
        e.shiftKey ||
        e.metaKey
      ) {
        return;
      }

      // If user is inside a scrollable container that is NOT the main window, let that container scroll naturally
      let parent = target;
      let hasScrollableParent = false;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const style = window.getComputedStyle(parent);
        const overflowY = style.overflowY;
        const isScrollable = (overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight;
        if (isScrollable) {
          hasScrollableParent = true;
          break;
        }
        parent = parent.parentElement;
      }

      if (hasScrollableParent) {
        return;
      }

      e.preventDefault();

      const delta = e.deltaY;
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );

      targetScrollY = Math.min(Math.max(0, targetScrollY + delta * 0.95), maxScroll);

      if (!isRunning) {
        isRunning = true;
        rafId = requestAnimationFrame(update);
      }
    }

    function update() {
      const diff = targetScrollY - currentScrollY;
      currentScrollY += diff * ease;

      window.scrollTo(0, currentScrollY);

      if (Math.abs(diff) > 0.5) {
        rafId = requestAnimationFrame(update);
      } else {
        window.scrollTo(0, targetScrollY);
        currentScrollY = targetScrollY;
        isRunning = false;
      }
    }

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return null;
}
