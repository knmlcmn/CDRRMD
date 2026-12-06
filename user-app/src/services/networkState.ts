import NetInfo from '@react-native-community/netinfo';

type Listener = (available: boolean) => void;

const listeners = new Set<Listener>();
let available = true;
let monitoring = false;

function ensureMonitoring() {
  if (monitoring) return;
  monitoring = true;
  NetInfo.addEventListener((state) => {
    const next = state.isConnected !== false && state.isInternetReachable !== false;
    if (next === available) return;
    available = next;
    listeners.forEach((listener) => listener(available));
  });
}

export function isNetworkAvailable() {
  ensureMonitoring();
  return available;
}

export function subscribeToNetworkAvailability(listener: Listener) {
  ensureMonitoring();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
