import type { Grant, Channel } from "./realtime";
import { api } from "@/api/client";
export type Coordinates = { latitude: number; longitude: number };
export type Point = Coordinates & {
  accuracy: number;
  capturedAt: number;
  receivedAt: number;
};
export type TripState = {
  realtime?: Grant;
  active: boolean;
  status: string;
  point: Point | null;
  target: Coordinates | null;
  sample?: { progress: number; minutes: number; remaining: number };
};
export type Tracking = {
  read: (id: string) => Promise<TripState>;
  start: (
    id: string,
    fail: (message: string) => void,
    channel?: Channel,
  ) => () => void;
  replay?: (id: string) => void;
};
const path = (id: string) => "/api/tracking/" + encodeURIComponent(id);
export const liveTracking: Tracking = {
  read: (id) => api.get<TripState>(path(id)),
  start(id, fail, channel) {
    let stopped = false,
      writing = false,
      lastSent = -Infinity,
      lastCheckpoint = -Infinity,
      latest: GeolocationPosition | undefined;
    const watch: { id?: number } = {};
    const endSharing = () => (channel ? channel.send(null) : api.del(path(id)));
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (watch.id !== undefined) navigator.geolocation.clearWatch(watch.id);
      window.clearInterval(timer);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", onVisibility);
      // Stop immediately even while a checkpoint request is in flight.
      if (channel || !writing)
        void endSharing().catch(() => {
          // A lost stop signal is handled by expiry on the viewer.
        });
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
        fail(
          "Sharing paused when the app went into the background. Start again to resume.",
        );
      }
    };
    async function send() {
      if (stopped || !latest || writing || Date.now() - lastSent < 4000) return;
      const { coords, timestamp } = latest;
      latest = undefined;
      if (Date.now() - timestamp > 25_000) return;
      writing = true;
      lastSent = Date.now();
      try {
        const fix = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          capturedAt: timestamp,
        };
        if (channel) {
          await channel.send(fix);
          if (!stopped && lastSent - lastCheckpoint >= 20000) {
            lastCheckpoint = lastSent;
            await api.post(path(id) + "/checkpoint", fix);
          }
        } else await api.post(path(id), fix);
      } catch {
        if (!stopped) {
          stop();
          fail(
            "Location sharing stopped. Check your connection and try again.",
          );
        }
      } finally {
        writing = false;
        if (stopped && !channel) void endSharing().catch(() => {});
      }
    }
    const timer = window.setInterval(() => void send(), 1000);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", onVisibility);
    if (!navigator.geolocation) {
      stop();
      fail(
        "Location is unavailable. Use HTTPS or localhost and enable location permissions.",
      );
      return stop;
    }
    watch.id = navigator.geolocation.watchPosition(
      (pos) => {
        if (!stopped) {
          latest = pos;
          void send();
        }
      },
      (error) => {
        if (!stopped) {
          stop();
          fail(
            error.code === 1
              ? "Location permission was denied. Allow it for Vedapi to share your position."
              : "Could not get a location fix. Try again outdoors.",
          );
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    return stop;
  },
};
export function distance(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180;
  const dlat = (b.latitude - a.latitude) * rad,
    dlon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(dlon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export const formatDistance = (m: number) =>
  m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(1) + " km";
