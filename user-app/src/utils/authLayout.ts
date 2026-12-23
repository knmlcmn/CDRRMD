export function getAuthLayout(width: number, height: number) {
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(1, height);
  const wide = safeWidth >= 900 && safeWidth / safeHeight >= 1.25;
  const compactMobile = !wide && (safeWidth <= 390 || safeHeight <= 700);
  const brandHeight = compactMobile ? 60 : 76;
  const photoHeight = Math.min(
    safeWidth / (2000 / 1761),
    safeHeight * (compactMobile ? 0.22 : 0.3),
    compactMobile ? 190 : 320,
  );
  return {
    wide,
    compactMobile,
    mobileSceneHeight: brandHeight + photoHeight + (compactMobile ? 14 : 20),
  };
}
