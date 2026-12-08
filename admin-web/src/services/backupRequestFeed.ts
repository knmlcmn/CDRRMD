import { api } from './apiClient';

type Subscriber = (rows: unknown[]) => void;

const subscribers = new Set<Subscriber>();
let snapshot: unknown[] | null = null;
let inFlight: Promise<unknown[]> | null = null;
let timer: number | null = null;

export function refreshBackupRequests() {
  if (inFlight) return inFlight;
  inFlight = api.get('/backup-requests')
    .then(({ data }) => Array.isArray(data) ? data : [])
    .then((rows) => {
      snapshot = rows;
      subscribers.forEach((subscriber) => subscriber(rows));
      return rows;
    })
    .finally(() => { inFlight = null; });
  return inFlight;
}

function start() {
  if (timer !== null) return;
  timer = window.setInterval(() => { void refreshBackupRequests().catch(() => {}); }, 5_000);
  void refreshBackupRequests().catch(() => {});
}

function stop() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
}

export function subscribeBackupRequests(subscriber: Subscriber) {
  subscribers.add(subscriber);
  if (snapshot) subscriber(snapshot);
  start();
  return () => {
    subscribers.delete(subscriber);
    if (!subscribers.size) stop();
  };
}
