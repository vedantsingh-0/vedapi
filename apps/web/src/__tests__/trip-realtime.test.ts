import { afterEach, describe, it, vi, expect } from "vitest";
import { liveTracking } from "../tracking/api";
import { acceptFix, connectTrip, type Grant } from "../tracking/realtime";

const clock = Date.UTC(2026, 11, 29);
const base = {
  latitude: 25.28,
  longitude: 82.99,
  accuracy: 10,
  capturedAt: clock,
};
const grant: Grant = {
  url: "https://example.supabase.co",
  key: "sb_publishable_test",
  token: "example",
  topic: "vedapi:trip:one",
  sender: false,
  expires: clock + 60000,
};
const callbacks = new Map<string, (event: { payload?: unknown }) => void>();
const socket = vi.hoisted(() => ({
  channel: vi.fn(),
  send: vi.fn(async () => "ok"),
  setAuth: vi.fn(async () => {}),
  disconnect: vi.fn(),
  remove: vi.fn(async () => {}),
  connected: vi.fn(() => true),
  subscribe: vi.fn(),
  on: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    channel: socket.channel,
    removeChannel: socket.remove,
    realtime: {
      setAuth: socket.setAuth,
      isConnected: socket.connected,
      disconnect: socket.disconnect,
    },
  }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  callbacks.clear();
});

describe("private trip updates", () => {
  it("rejects malformed, stale and reordered fixes", () => {
    expect(acceptFix(base, 0, clock)?.receivedAt).toBe(clock);
    for (const v of [
      undefined,
      {},
      { ...base, latitude: Infinity },
      { ...base, longitude: 182 },
      { ...base, accuracy: -1 },
      { ...base, capturedAt: clock - 31000 },
      { ...base, capturedAt: clock + 12000 },
    ])
      expect(acceptFix(v, 0, clock)).toBeNull();
    expect(acceptFix(base, clock, clock)).toBeNull();
  });
  it("sends at four-second intervals, saves at 20 and stops on leaving the screen", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    const clearWatch = vi.fn();
    let onPosition: (pos: GeolocationPosition) => void = () => {};
    vi.stubGlobal("window", {
      setInterval,
      clearInterval,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const doc = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("document", doc);
    vi.stubGlobal("navigator", {
      geolocation: {
        clearWatch,
        watchPosition: (cb: typeof onPosition) => {
          onPosition = cb;
          return 7;
        },
      },
    });
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const fail = vi.fn(),
      send = vi.fn(async () => {});
    const cancel = liveTracking.start("one", fail, {
      send,
      close: vi.fn(),
      renew: vi.fn(),
    });
    for (let i = 0; i < 24; i++) {
      onPosition({
        coords: base,
        timestamp: Date.now(),
      } as unknown as GeolocationPosition);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(send.mock.calls.length).toBe(7);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      "/api/tracking/one/checkpoint",
      "/api/tracking/one/checkpoint",
    ]);
    doc.hidden = true;
    const listener = doc.addEventListener.mock.calls.find(
      (x) => x[0] === "visibilitychange",
    )![1];
    listener();
    expect(fail).toHaveBeenCalledOnce();
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(send).toHaveBeenLastCalledWith(null);
    cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledTimes(8);
  });
  it("joins a private channel, refreshes the token and refuses writes from the viewer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    const channel = {
      state: "joined",
      on: socket.on,
      subscribe: socket.subscribe,
      send: socket.send,
    };
    socket.channel.mockReturnValue(channel);
    socket.on.mockImplementation((_, config, cb) =>
      callbacks.set(config.event, cb),
    );
    socket.subscribe.mockImplementation((cb) => cb("SUBSCRIBED"));
    const update = vi.fn(),
      fail = vi.fn();
    const receiver = await connectTrip(grant, update, fail);
    expect(socket.channel).toHaveBeenCalledWith(grant.topic, {
      config: { private: true, broadcast: { self: false, ack: true } },
    });
    callbacks.get("position")!({ payload: base });
    callbacks.get("position")!({ payload: base });
    expect(update).toHaveBeenCalledOnce();
    await expect(receiver.send(base)).rejects.toThrow();
    await receiver.renew({ ...grant, token: "renewed" });
    expect(socket.setAuth).toHaveBeenLastCalledWith("renewed");
    callbacks.get("stop")!({});
    expect(update).toHaveBeenLastCalledWith(null);
    receiver.close();
    callbacks.get("position")!({
      payload: { ...base, capturedAt: clock + 1000 },
    });
    expect(update).toHaveBeenCalledTimes(2);
    const sender = await connectTrip({ ...grant, sender: true }, update, fail);
    await sender.send(base);
    expect(socket.send).toHaveBeenCalledWith({
      type: "broadcast",
      event: "position",
      payload: base,
    });
    await sender.send(null);
    expect(socket.send).toHaveBeenLastCalledWith({
      type: "broadcast",
      event: "stop",
      payload: {},
    });
    vi.setSystemTime(clock + 61000);
    await expect(sender.send(base)).rejects.toThrow();
    sender.close();
  });
});
