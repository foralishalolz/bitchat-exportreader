import { useEffect, useRef } from "react";
export function Brand() {
  return (
    <div className="brand">
      <img src="/mark.svg" alt="" />
      <span>
        CASEFILE<span className="period">.</span>
        <small>INVESTIGATOR</small>
      </span>
    </div>
  );
}

/** Decorative network drawn from a fixed seed. No case information is used. */
export function Constellation() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const ctx = canvas.getContext("2d")!;
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      const d = Math.min(2, window.devicePixelRatio);
      canvas.width = w * d;
      canvas.height = h * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.translate(w * 0.5, h * 0.5);
      const s = Math.min(w / 740, h / 600);
      ctx.scale(s, s);
      let seed = 72;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const tau = Math.PI * 2;
      const centers = [
        [-20, -10, 124],
        [-185, 98, 78],
        [140, -142, 91],
        [180, 84, 105],
        [-186, -128, 53],
        [7, 193, 46],
        [-265, 2, 30],
        [275, -56, 39],
      ];
      const dot = (x: number, y: number, r: number, col: string, ring = false) => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, tau);
        ctx.fillStyle = ctx.strokeStyle = col;
        if (ring) ctx.stroke();
        else ctx.fill();
      };
      const edge = (x: number, y: number, a: number, b: number, alpha: number) => {
        ctx.strokeStyle = "rgba(182,205,231," + alpha + ")";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(a, b);
        ctx.stroke();
      };
      ctx.lineWidth = 0.75;
      ctx.setLineDash([2, 6]);
      for (const r of [123, 217, 285]) dot(-20, -10, r, "#9bb9d649", true);
      ctx.setLineDash([]);
      for (let i = 0; i < 120; i++) {
        const a = (tau * i) / 120;
        const t = i % 5 === 0 ? 11 : 4;
        edge(
          -20 + 285 * Math.cos(a),
          -10 + 285 * Math.sin(a),
          -20 + (285 + t) * Math.cos(a),
          -10 + (285 + t) * Math.sin(a),
          0.39,
        );
      }
      for (let i = 0; i < 340; i++) dot(rnd() * 830 - 415, rnd() * 610 - 305, rnd() * 0.9 + 0.2, "#bbd0e261");
      const points = centers.flatMap(([x, y, r], j) =>
        Array.from({ length: Math.floor(r * 1.06) }, (_, i) => {
          const a = rnd() * tau,
            l = i ? Math.sqrt(rnd()) * r * (0.45 + rnd()) : 0;
          return {
            x: x + Math.cos(a) * l,
            y: y + Math.sin(a) * l,
            r: i ? 0.5 + Math.pow(rnd(), 4) * 2.9 : 5,
            j,
            hub: i === 0,
          };
        }),
      );
      points.forEach((p, i) => {
        for (const q of points.slice(0, i)) {
          const l = Math.hypot(p.x - q.x, p.y - q.y);
          if (l < 54 && rnd() < 0.34) edge(p.x, p.y, q.x, q.y, 0.35 * (1 - l / 65));
          else if (l < 250 && p.hub && q.hub) edge(p.x, p.y, q.x, q.y, 0.69);
          else if (l < 210 && rnd() < 0.008) edge(p.x, p.y, q.x, q.y, 0.16);
        }
        if (!p.hub && rnd() < 0.23) edge(p.x, p.y, centers[p.j][0], centers[p.j][1], 0.25);
      });
      for (const p of points) {
        if (p.hub) {
          const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 40);
          glow.addColorStop(0, "#c7def66b");
          glow.addColorStop(1, "#a0caee00");
          ctx.fillStyle = glow;
          ctx.fillRect(p.x - 40, p.y - 40, 80, 80);
          dot(p.x, p.y, 12, "#ecf6ffb0", true);
          dot(p.x, p.y, 17, "#b6d7ff50", true);
        }
        dot(p.x, p.y, p.r, p.hub ? "#fff" : "rgba(216,232,246," + (0.28 + rnd() * 0.66) + ")");
      }
    };
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);
  return <canvas className="network" ref={ref} aria-hidden="true" />;
}
