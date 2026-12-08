export function startStaggeredPolling(
  callback: () => void,
  intervalMs: number,
  spreadFraction = 0.25,
) {
  const safeSpread = Math.max(0, Math.min(0.5, spreadFraction));
  const firstDelay = intervalMs * (1 - (Math.random() * safeSpread));
  let interval: ReturnType<typeof setInterval> | null = null;
  const timeout = setTimeout(() => {
    callback();
    interval = setInterval(callback, intervalMs);
  }, firstDelay);
  return () => {
    clearTimeout(timeout);
    if (interval) clearInterval(interval);
  };
}
