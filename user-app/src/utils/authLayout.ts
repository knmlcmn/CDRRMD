type DeviceNavigator = {
  maxTouchPoints?: number;
  platform?: string;
  userAgent?: string;
  userAgentData?: { mobile?: boolean; platform?: string };
};

export function isMobileOrTabletPlatform(platform: string, deviceNavigator?: DeviceNavigator) {
  if (platform === 'android' || platform === 'ios') return true;
  if (platform !== 'web' || !deviceNavigator) return false;
  if (deviceNavigator.userAgentData?.mobile) return true;
  if (/Android/i.test(deviceNavigator.userAgentData?.platform || '')) return true;
  if (/Android|iPad|iPhone|iPod|Tablet|Mobile|Silk|Kindle|PlayBook/i.test(deviceNavigator.userAgent || '')) return true;
  return deviceNavigator.platform === 'MacIntel' && Number(deviceNavigator.maxTouchPoints) > 1;
}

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
