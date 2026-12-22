import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { canReuseWebRescueLocation, type WebLocationFix } from './residentRescuePerformance';
import { shouldAcceptLiveLocation } from './liveLocationQuality';

export type LiveLocation = WebLocationFix;
export { shouldAcceptLiveLocation };
export type LiveLocationSubscription = { remove: () => void };

export type LocationAccessResult =
  | { ok: true; location: LiveLocation }
  | { ok: false; message: string };

const LOCATION_TIMEOUT_MS = 15000;

function toLiveLocation(position: Location.LocationObject): LiveLocation {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyMeters: position.coords.accuracy ?? undefined,
    capturedAt: position.timestamp,
  };
}

function timeoutAfter(ms: number) {
  return new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('LOCATION_TIMEOUT')), ms);
  });
}

function permissionMessage(canAskAgain: boolean) {
  if (Platform.OS === 'web') {
    return 'Location access is required. Allow location from the icon beside the browser address bar, then select Try Again.';
  }
  if (!canAskAgain) {
    return 'Location access is required. Open your device settings, allow location for this app, then select Try Again.';
  }
  return 'Location access is required to use this app. Select Try Again and allow the location request.';
}

async function requestWebLocation(): Promise<LocationAccessResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { ok: false, message: 'Location is not supported by this browser.' };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        ok: true,
        location: {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
          capturedAt: position.timestamp,
        },
      }),
      (error) => resolve({
        ok: false,
        message: error.code === error.PERMISSION_DENIED
          ? 'Location permission was blocked. Allow location from the icon beside the browser address bar, then select Allow Location.'
          : 'A live location could not be detected. Turn on device location, then select Allow Location.',
      }),
      { enableHighAccuracy: true, timeout: LOCATION_TIMEOUT_MS, maximumAge: 0 },
    );
  });
}

/** Permission alone is insufficient when the device location service is off. */
export async function requireLiveLocation(requestPermission: boolean): Promise<LocationAccessResult> {
  try {
    // Calling the browser geolocation API directly from the modal button is
    // what triggers the browser/device permission prompt on the web build.
    if (Platform.OS === 'web') {
      return await requestWebLocation();
    }

    const permission = requestPermission
      ? await Location.requestForegroundPermissionsAsync()
      : await Location.getForegroundPermissionsAsync();

    if (permission.status !== 'granted') {
      return { ok: false, message: permissionMessage(permission.canAskAgain) };
    }

    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        ok: false,
        message: 'Your device location is turned off. Turn it on to continue and keep automatic barangay assignment active.',
      };
    }

    // Both portals maintain a location watcher. Reuse its recent accurate fix
    // before waking GPS and waiting for another satellite/network position.
    const recent = await Location.getLastKnownPositionAsync({
      maxAge: 30_000,
      requiredAccuracy: 200,
    }).catch(() => null);
    if (recent) return { ok: true, location: toLiveLocation(recent) };

    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: true,
      }),
      timeoutAfter(LOCATION_TIMEOUT_MS),
    ]);

    return { ok: true, location: toLiveLocation(position) };
  } catch (error: any) {
    // Android can keep showing a valid map position while a later one-shot GPS
    // request waits for a new satellite fix. Keep using a recent OS-cached fix
    // instead of incorrectly treating that temporary timeout as no location.
    if (Platform.OS !== 'web') {
      try {
        const cached = await Location.getLastKnownPositionAsync({
          maxAge: 120000,
          requiredAccuracy: 2000,
        });
        if (cached) return { ok: true, location: toLiveLocation(cached) };
      } catch {
        // Fall through to the actionable error below.
      }
    }
    const rawMessage = String(error?.message || '').toLowerCase();
    return {
      ok: false,
      message: rawMessage.includes('location_timeout')
        ? 'A live location could not be detected. Make sure location is turned on, then select Try Again.'
        : 'Location is unavailable. Turn on device location and allow access for this app, then select Try Again.',
    };
  }
}

/**
 * Acquires the authoritative fix used for emergency routing. Unlike the
 * preliminary screen position this asks Android for a current fix, then only
 * accepts a very recent accurate cached fix if the provider temporarily fails.
 */
export async function requireEmergencyRoutingLocation(recentLocation?: LiveLocation | null): Promise<LocationAccessResult> {
  if (Platform.OS === 'web') {
    if (canReuseWebRescueLocation(recentLocation)) return { ok: true, location: recentLocation! };
    return requestWebLocation();
  }
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return { ok: false, message: permissionMessage(permission.canAskAgain) };
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      return { ok: false, message: 'Your device location is turned off. Turn it on before calculating an emergency route.' };
    }
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: true,
      }),
      timeoutAfter(LOCATION_TIMEOUT_MS),
    ]);
    return { ok: true, location: toLiveLocation(position) };
  } catch {
    const recent = await Location.getLastKnownPositionAsync({
      maxAge: 30_000,
      requiredAccuracy: 100,
    }).catch(() => null);
    if (recent) return { ok: true, location: toLiveLocation(recent) };
    return {
      ok: false,
      message: 'A sufficiently recent and accurate location could not be validated. Move to an open area, then try again.',
    };
  }
}

/**
 * Uses Android/iOS's continuous provider so the responder screen does not
 * start overlapping one-shot GPS requests. Permission must be requested by
 * requireLiveLocation first, keeping the prompt tied to a user-visible flow.
 */
export async function watchLiveLocation(
  onLocation: (location: LiveLocation) => void,
  onError?: (message: string) => void,
  requestPermission = false,
): Promise<LiveLocationSubscription | null> {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
    const watchId = navigator.geolocation.watchPosition(
      (position) => onLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracyMeters: position.coords.accuracy,
        capturedAt: position.timestamp,
      }),
      (error) => onError?.(error.code === error.PERMISSION_DENIED
        ? 'Location permission was blocked in the browser.'
        : 'The live high-accuracy location stream was interrupted.'),
      { enableHighAccuracy: true, timeout: LOCATION_TIMEOUT_MS, maximumAge: 0 },
    );
    return { remove: () => navigator.geolocation.clearWatch(watchId) };
  }

  const permission = requestPermission
    ? await Location.requestForegroundPermissionsAsync()
    : await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted' || !(await Location.hasServicesEnabledAsync())) return null;

  return Location.watchPositionAsync(
    {
      // Arrival validation intentionally keeps its 10 m accuracy ceiling.
      // Ask Android for its navigation-grade provider so a stationary
      // responder can produce fixes that meet that ceiling instead of
      // repeatedly publishing High-mode fixes that the backend must reject.
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: 5000,
      // Keep time-based fixes flowing after the responder stops beside the
      // resident so three distinct arrival samples can still be validated.
      distanceInterval: 0,
      mayShowUserSettingsDialog: true,
    },
    (position) => onLocation(toLiveLocation(position)),
  );
}
