/** Coalesce pushes while a snapshot is loading without dropping the newest invalidation. */
export function createRefreshQueue() {
  let running: Promise<void> | undefined;
  let queued: (() => Promise<void>) | undefined;
  return function refresh(load: () => Promise<void>): Promise<void> {
    queued = load;
    if (running) return running;
    running = (async () => {
      while (queued) { const next = queued; queued = undefined; await next(); }
    })().finally(() => { running = undefined; });
    return running;
  };
}
