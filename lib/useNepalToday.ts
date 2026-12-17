"use client";

import { useEffect, useState } from "react";
import { nepalTodayKey } from "@/lib/nepalTime";

/**
 * Today in Nepal ("YYYY-MM-DD"), and it changes at Nepal midnight. A page left
 * open overnight (the shop tablet keeps the POS open) would otherwise keep
 * counting the day before as "today", because nothing redraws it at 12:00 a.m.
 * Put the result in a useMemo's dependencies so "today" figures recompute.
 *
 * Checked every 30 seconds, and again whenever the tablet wakes up or the app
 * is brought back, since a sleeping device pauses timers.
 */
export function useNepalToday() {
  const [today, setToday] = useState(nepalTodayKey);
  useEffect(() => {
    const check = () => setToday(prev => {
      const now = nepalTodayKey();
      return now === prev ? prev : now;
    });
    const timer = window.setInterval(check, 30_000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, []);
  return today;
}
