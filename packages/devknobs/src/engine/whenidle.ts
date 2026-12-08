/**
 * Run once the page is loaded and idle. A framework that hydrates server
 * markup compares it with its own render first, and must not find it changed.
 */
export function whenIdle(run: () => void): () => void {
  let idle = 0;
  let timer = 0;
  const schedule = () => {
    if (typeof requestIdleCallback === "function") idle = requestIdleCallback(run, { timeout: 1000 });
    else timer = window.setTimeout(run, 200);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    window.removeEventListener("load", schedule);
    if (idle) cancelIdleCallback(idle);
    clearTimeout(timer);
  };
}
