import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function useMobileViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const touch = window.matchMedia?.("(pointer: coarse)");
    if (!viewport || !touch) return;

    const style = document.documentElement.style;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        const typing = focused?.matches("textarea, input:is([type=text], [type=search], [type=email], [type=number], :not([type]))");
        if (touch.matches && typing && viewport.scale === 1 && viewport.height < document.documentElement.clientHeight) {
          style.setProperty("--notes-viewport-height", `${Math.round(viewport.height)}px`);
        } else {
          style.removeProperty("--notes-viewport-height");
        }
      });
    };
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      style.removeProperty("--notes-viewport-height");
    };
  }, []);
}

export function useMobileDrawer(open: boolean) {
  const [compact, setCompact] = useState(() => window.matchMedia?.("(max-width: 760px)").matches ?? false);
  const sidebar = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusOnClose = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const visible = compact && open;

  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 760px)");
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    if (visible) {
      closeButton.current?.focus({ preventScroll: true });
    } else if (wasOpen.current) {
      const focused = document.activeElement;
      const target = focusOnClose.current ?? opener.current;
      if (compact && (focusOnClose.current || focused === document.body || sidebar.current?.contains(focused))) {
        target?.focus({ preventScroll: true });
      }
      focusOnClose.current = null;
    }
    wasOpen.current = visible;
  }, [compact, visible]);

  return { compact, visible, sidebar, opener, closeButton, focusOnClose };
}
