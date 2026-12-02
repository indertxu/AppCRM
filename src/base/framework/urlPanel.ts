import { useEffect, useRef } from "react";

/* =====================================================================
   Panels in the address, so the browser's Back returns to them.
   A page that opens something over itself (a company, a contact, a deal, a
   client, a ticket…) writes it in its own address — /companies?company=<id> —
   on the SAME history entry (no extra step for Back). Going on to another page
   keeps it there, so Back lands on the page with that panel open again; the
   page reads the parameter when it mounts (urlParam) and opens it. Closing the
   panel takes the parameter away. A reload keeps the panel open too.
   ===================================================================== */

/** A parameter of the address as it is now (read once, when the page mounts). */
export function urlParam(name: string): string | null {
  try { return new URLSearchParams(window.location.search).get(name); } catch { return null; }
}

/** Keeps `?<param>=<id>` in this page's address while `id` is open; `on` false leaves the address alone.
 *  `drop`: parameters that only made sense with it open (e.g. &contract=…), taken away when it closes. */
export function useUrlPanel(param: string, id: string | null | undefined, on = true, drop: string[] = []) {
  const path = useRef<string>(typeof window === "undefined" ? "" : window.location.pathname);
  const first = useRef(true);
  useEffect(() => {
    if (!on || typeof window === "undefined") return;
    // the page is leaving (another route is already in the address): leave that entry as it was
    if (window.location.pathname !== path.current) return;
    const want = id || null;
    // first pass with nothing open: the page may be about to open what the address asks for
    if (first.current) { first.current = false; if (!want) return; }
    const u = new URL(window.location.href);
    if (u.searchParams.get(param) === want) return;
    if (want) u.searchParams.set(param, want); else { u.searchParams.delete(param); drop.forEach((k) => u.searchParams.delete(k)); }
    // the router's own bookkeeping (history.state) stays as it is: only the address changes
    window.history.replaceState(window.history.state, "", `${u.pathname}${u.search}${u.hash}`);
  }, [param, id, on]); // eslint-disable-line react-hooks/exhaustive-deps
}
