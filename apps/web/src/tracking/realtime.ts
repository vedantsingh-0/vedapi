import type { Point } from "./api";

export type Grant = {
  url: string;
  key: string;
  token: string;
  topic: string;
  expires: number;
  sender: boolean;
};
export type Fix = Omit<Point, "receivedAt">;
export type Channel = {
  renew: (grant: Grant) => Promise<void>;
  send: (value: Fix | null) => Promise<void>;
  close: () => void;
};

export function acceptFix(
  value: unknown,
  previous: number,
  now = Date.now(),
): Point | null {
  if (!value || typeof value !== "object") return null;
  const { latitude, longitude, accuracy, capturedAt } = value as Fix;
  if (
    ![latitude, longitude, accuracy, capturedAt].every(Number.isFinite) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    accuracy < 0 ||
    accuracy > 1000 ||
    !Number.isSafeInteger(capturedAt) ||
    capturedAt <= previous ||
    capturedAt < now - 30000 ||
    capturedAt > now + 10000
  )
    return null;
  return { latitude, longitude, accuracy, capturedAt, receivedAt: now };
}

export async function connectTrip(
  initial: Grant,
  update: (point: Point | null) => void,
  failed: () => void,
): Promise<Channel> {
  const { createClient } = await import("@supabase/supabase-js");
  let current = initial,
    closed = false,
    joined = false,
    latest = 0;
  let stopping: Promise<unknown> | undefined;
  const client = createClient(initial.url, initial.key, {
    accessToken: async () => current.token,
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: { timeout: 8000 },
  });
  await client.realtime.setAuth(initial.token);
  const channel = client.channel(initial.topic, {
    config: { private: true, broadcast: { self: false, ack: true } },
  });
  function close() {
    if (closed) return;
    closed = true;
    // Leave after a pending stop has been acknowledged, or the SDK times out.
    void Promise.resolve(stopping)
      .catch(() => {})
      .then(() => client.removeChannel(channel))
      .finally(() => client.realtime.disconnect())
      .catch(() => {});
  }
  if (!initial.sender) {
    channel.on("broadcast", { event: "position" }, ({ payload }) => {
      if (closed || !joined || current.expires <= Date.now()) return;
      const fix = acceptFix(payload, latest);
      if (fix) {
        latest = fix.capturedAt;
        update(fix);
      }
    });
    channel.on("broadcast", { event: "stop" }, () => {
      if (!closed && joined) {
        latest = Math.max(latest, Date.now());
        update(null);
      }
    });
  }
  await new Promise<void>((resolve, reject) => {
    channel.subscribe((status) => {
      if (closed) return;
      if (status === "SUBSCRIBED") {
        joined = true;
        resolve();
        return;
      }
      close();
      if (joined) failed();
      else reject(new Error("Trip channel unavailable"));
    });
  });
  return {
    async renew(next) {
      if (
        closed ||
        next.topic !== initial.topic ||
        next.sender !== initial.sender ||
        next.url !== initial.url ||
        next.key !== initial.key ||
        next.expires <= Date.now()
      )
        throw new Error("Trip closed");
      current = next;
      await client.realtime.setAuth(next.token);
    },
    async send(value) {
      if (
        closed ||
        !initial.sender ||
        current.expires <= Date.now() ||
        channel.state !== "joined" ||
        !client.realtime.isConnected()
      )
        throw new Error("Trip channel unavailable");
      const delivery = channel.send({
        type: "broadcast",
        event: value ? "position" : "stop",
        payload: value ?? {},
      });
      if (!value) stopping = delivery;
      if ((await delivery) !== "ok")
        throw new Error("Trip message not acknowledged");
    },
    close,
  };
}
