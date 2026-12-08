export function startStaggeredPolling(
  callback: () => void,
  intervalMs: number,
  spreadFraction = 0.25,
) {
  const safeSpread = Math.max(0, Math.min(0.5, spreadFraction));
  const firstDelay = intervalMs * (1 - (Math.random() * safeSpread));
  let interval: ReturnType<typeof setInterval> | null = null;
  const timeout = window.setTimeout(() => {
    callback();
    interval = window.setInterval(callback, intervalMs);
  }, firstDelay);
  return () => {
    window.clearTimeout(timeout);
    if (interval) window.clearInterval(interval);
  };
}
