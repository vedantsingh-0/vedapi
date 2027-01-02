import { useEffect, useRef } from "react";
import { House, Navigation } from "lucide-react";
import type { TripState } from "./api";

const path = [
  [0.13, 0.75],
  [0.32, 0.63],
  [0.43, 0.63],
  [0.58, 0.45],
  [0.71, 0.45],
  [0.8, 0.25],
];
function position(p: number) {
  const value = Math.min(0.9999, Math.max(0, p)) * (path.length - 1);
  const i = Math.floor(value);
  const [x, y] = path[i],
    [nx, ny] = path[i + 1];
  return [x + (nx - x) * (value - i), y + (ny - y) * (value - i)];
}
function roadArt(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = "#e6eddf";
  ctx.fillRect(0, 0, w, h);
  function stroke(pts: number[][], color: string, line: number) {
    ctx.beginPath();
    pts.forEach(([x, y], i) =>
      i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h),
    );
    ctx.lineWidth = line;
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  for (let i = -3; i < 10; i++) {
    for (let j = -4; j < 8; j++) {
      const x = i * 0.15 + j * 0.036,
        y = j * 0.17 - i * 0.04;
      ctx.save();
      ctx.translate(x * w, y * h);
      ctx.rotate(-0.13);
      ctx.fillStyle = (i + j) % 8 === 0 ? "#c8e3c7" : "#edf0e8";
      ctx.fillRect(1, 1, w * 0.15 - 6, h * 0.17 - 5);
      ctx.fillStyle = "#dce3d8";
      ctx.fillRect(12, 9, w * 0.07, h * 0.09);
      ctx.fillRect(w * 0.1, 12, w * 0.025, h * 0.11);
      ctx.restore();
    }
  }
  const paths = [
    [
      [-0.1, 0.93],
      [0.13, 0.75],
      [0.32, 0.63],
      [0.43, 0.63],
      [0.58, 0.45],
      [0.71, 0.45],
      [0.8, 0.25],
      [0.95, 0.15],
      [1.1, 0.09],
    ],
    [
      [0.01, -0.1],
      [0.15, 0.29],
      [0.32, 0.63],
      [0.43, 0.92],
      [0.47, 1.1],
    ],
    [
      [0.28, -0.1],
      [0.4, 0.25],
      [0.58, 0.45],
      [0.72, 0.84],
      [0.89, 1.1],
    ],
    [
      [-0.12, 0.33],
      [0.15, 0.29],
      [0.4, 0.25],
      [0.8, 0.25],
      [1.02, 0.18],
    ],
    [
      [0.55, 1.1],
      [0.72, 0.84],
      [0.81, 0.68],
      [0.71, 0.45],
      [0.48, -0.1],
    ],
    [
      [0.8, 0.25],
      [0.93, 0.55],
      [1.1, 0.64],
    ],
    [
      [0.95, 0.15],
      [0.84, -0.2],
    ],
    [
      [0.2, 1.05],
      [0.13, 0.75],
      [0.04, 0.65],
      [-0.12, 0.57],
    ],
  ];
  for (const line of paths) {
    stroke(line, "#d3dbcd", 12);
    stroke(line, "#fffef9", 9);
  }
  stroke(path, "#f7fffd", 11);
  stroke(path, "#127964", 6);
  ctx.fillStyle = "#566a5d";
  ctx.font = "600 13px system-ui";
  ctx.fillText("Lanka", w * 0.62, h * 0.13);
  ctx.fillText("Durgakund", w * 0.075, h * 0.19);
  ctx.fillStyle = "#647568";
  ctx.font = "500 12px system-ui";
  ctx.fillText("BHU area", w * 0.62, h * 0.87);
}
export function TripMap({ state }: { state: TripState }) {
  const { sample, point, target } = state;
  const canvas = useRef<HTMLCanvasElement>(null);
  const isSample = Boolean(sample);
  useEffect(() => {
    const c = canvas.current;
    if (!isSample || !c) return;
    const render = () => {
      const w = c.clientWidth,
        h = c.clientHeight;
      if (!w || !h) return;
      c.width = w * 2;
      c.height = h * 2;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.scale(2, 2);
      roadArt(ctx, w, h);
    };
    const observer = new ResizeObserver(render);
    observer.observe(c);
    render();
    return () => observer.disconnect();
  }, [isSample]);
  let pin = [0.5, 0.5],
    home = [0.8, 0.25];
  if (sample) pin = position(sample.progress);
  else if (target && point) {
    const x =
      (point.longitude - target.longitude) *
      Math.cos((target.latitude * Math.PI) / 180);
    const y = target.latitude - point.latitude;
    const total = Math.max(0.0003, Math.abs(x), Math.abs(y));
    pin = [0.5 + (x / total) * 0.31, 0.5 + (y / total) * 0.29];
    home = [0.5 - (x / total) * 0.31, 0.5 - (y / total) * 0.29];
  }
  const style = (pos: number[]) => ({
    left: pos[0] * 100 + "%",
    top: pos[1] * 100 + "%",
  });
  return (
    <div
      className={"vt-map" + (sample ? " vt-art" : " vt-grid")}
      role="img"
      aria-label={
        sample
          ? "Illustrative route with a moving sample marker"
          : target && point
            ? "Live position relative to the saved address, not a road map"
            : "Location unavailable or no address pin"
      }
    >
      {sample && <canvas ref={canvas} />}
      <div className="vt-map-label">
        {sample
          ? "Sample route"
          : point && target
            ? "Relative position · North up"
            : "Location status"}
      </div>
      {(sample || (target && point)) && (
        <div style={style(home)} className="vt-home">
          <House />
          <span>Visit address</span>
        </div>
      )}
      {point && (
        <div style={style(pin)} className="vt-marker">
          <Navigation />
        </div>
      )}
      {!point && <div className="vt-no-fix">Waiting for location sharing</div>}
      {!sample && point && !target && (
        <div className="vt-no-fix">No address pin saved for this visit.</div>
      )}
    </div>
  );
}
