import { api } from './api';

const CITY_LATITUDE = 14.2117;
const CITY_LONGITUDE = 121.1653;
const WEATHER_CACHE_MS = 60_000;

type CacheEntry = { value: any; loadedAt: number };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<any>>();

async function loadWeather(key: string, url: string) {
  const cached = cache.get(key);
  if (cached && Date.now() - cached.loadedAt < WEATHER_CACHE_MS) return cached.value;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const request = api.get(url)
    .then((response) => {
      const value = response.data ?? null;
      if (value) cache.set(key, { value, loadedAt: Date.now() });
      return value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

export async function getCityCurrentWeather() {
  return loadWeather('current', `/weather?latitude=${CITY_LATITUDE}&longitude=${CITY_LONGITUDE}`);
}

export async function getCityForecastWeather() {
  return loadWeather('forecast', `/weather?latitude=${CITY_LATITUDE}&longitude=${CITY_LONGITUDE}&forecast_days=7`);
}
