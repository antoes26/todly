"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

type Pane = "menu" | "content";
export type PullIndicator = { pane: Pane; label: string };
const threshold = 66;

export function pullDirection(dx: number, dy: number) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return "waiting";
  return dy > Math.abs(dx) * 1.25 ? "pull" : "cancel";
}

export function usePullRefresh(
  sidebar: RefObject<HTMLElement | null>, main: RefObject<HTMLElement | null>,
  menuOpen: boolean, blocked: boolean, reload: () => Promise<boolean>,
) {
  const [indicator, setIndicator] = useState<PullIndicator | null>(null);
  const latest = useRef({ menuOpen, blocked, reload });
  latest.current = { menuOpen, blocked, reload };

  useEffect(() => {
    const phone = window.matchMedia("(max-width: 760px)");
    const menu = sidebar.current, content = main.current;
    if (!menu || !content) return;
    let active = true, busy = false, timer: ReturnType<typeof setTimeout>;
    let gesture: { pane: Pane; id: number; x: number; y: number; started: boolean; armed: boolean } | null = null;
    const ready = (pane: Pane) => phone.matches && !latest.current.blocked && (pane === "menu") === latest.current.menuOpen;
    const inUnscrolledPane = (event: TouchEvent, pane: Pane) => {
      if (pane === "menu" ? menu.scrollTop > 1 : window.scrollY > 1 || content.scrollTop > 1) return false;
      const root = pane === "menu" ? menu : content;
      for (let el = event.target instanceof Element ? event.target : null; el && el !== root; el = el.parentElement) {
        if (el.matches("input, textarea, select, [contenteditable], [data-no-pull-refresh]")) return false;
        if (el.scrollTop > 1 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) return false;
      }
      return true;
    };
    const reset = () => { gesture = null; if (!busy) setIndicator(null); };
    const start = (event: TouchEvent, pane: Pane) => {
      if (busy || !ready(pane) || event.touches.length !== 1 || !inUnscrolledPane(event, pane)) {
        if (event.touches.length > 1) reset();
        return;
      }
      clearTimeout(timer);
      setIndicator(null);
      const t = event.touches[0];
      gesture = { pane, id: t.identifier, x: t.clientX, y: t.clientY, started: false, armed: false };
    };
    const move = (event: TouchEvent) => {
      const g = gesture;
      if (!g) return;
      if (!ready(g.pane) || event.touches.length !== 1 || event.touches[0].identifier !== g.id) { reset(); return; }
      const touch = event.touches[0];
      const dy = touch.clientY - g.y;
      if (!g.started) {
        const direction = pullDirection(touch.clientX - g.x, dy);
        if (direction === "waiting") return;
        if (direction === "cancel") { reset(); return; }
        g.started = true;
      }
      if (event.cancelable) event.preventDefault();
      const armed = dy >= threshold;
      if (armed !== g.armed || dy >= 9) setIndicator(prev => {
        const label = armed ? "Rilascia per aggiornare" : "Trascina per aggiornare";
        return prev?.pane === g.pane && prev.label === label ? prev : { pane: g.pane, label };
      });
      g.armed = armed;
    };
    const finish = (event: TouchEvent) => {
      const g = gesture;
      if (!g || !Array.from(event.changedTouches).some(t => t.identifier === g.id)) return;
      gesture = null;
      if (!g.armed || !ready(g.pane) || busy) { setIndicator(null); return; }
      busy = true;
      setIndicator({ pane: g.pane, label: "Aggiornamento…" });
      void latest.current.reload().catch(() => false).then(ok => {
        busy = false;
        if (!active) return;
        setIndicator({ pane: g.pane, label: ok ? "Aggiornato" : "Non aggiornato. Riprova." });
        timer = setTimeout(() => setIndicator(null), 1400);
      });
    };
    const startMenu = (e: TouchEvent) => start(e, "menu");
    const startContent = (e: TouchEvent) => start(e, "content");
    menu.addEventListener("touchstart", startMenu, { passive: true });
    content.addEventListener("touchstart", startContent, { passive: true });
    for (const pane of [menu, content]) {
      pane.addEventListener("touchmove", move, { passive: false });
      pane.addEventListener("touchend", finish, { passive: true });
      pane.addEventListener("touchcancel", reset, { passive: true });
    }
    return () => {
      active = false;
      clearTimeout(timer);
      menu.removeEventListener("touchstart", startMenu);
      content.removeEventListener("touchstart", startContent);
      for (const pane of [menu, content]) {
        pane.removeEventListener("touchmove", move);
        pane.removeEventListener("touchend", finish);
        pane.removeEventListener("touchcancel", reset);
      }
    };
  }, [sidebar, main]);
  return indicator;
}
