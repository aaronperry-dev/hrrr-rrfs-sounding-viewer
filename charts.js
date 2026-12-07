/* Chart renderers: Skew-T + hodograph, time-height section, meteogram. Plain SVG, no libraries.
   Every renderer takes a container element and draws into it; colours come from CSS variables so light and dark mode both work. */
"use strict";
const NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs, parent, text) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
const KT = 1;                               // winds are stored in knots already
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = (x, d = 0) => (x == null || !isFinite(x)) ? "–" : x.toFixed(d);

/* ----------------------------------------------------------------------------------------------- profile helpers */
function interpP(prof, key, p) {            // interpolate a profile field at pressure p in ln p; null when p is below ground or above the top
  const P = prof.p, V = prof[key], n = P.length;
  if (p > P[0] + 0.01 || p < P[n - 1]) return null;
  for (let k = 0; k < n - 1; k++) {
    if (P[k] >= p && P[k + 1] <= p) {
      const dz = Math.log(P[k] / P[k + 1]);
      if (dz < 1e-6) return V[k + 1];
      const f = Math.log(P[k] / p) / dz;
      return V[k] + f * (V[k + 1] - V[k]);
    }
  }
  return null;
}
function windDir(u, v) { return (270 - Math.atan2(v, u) * 180 / Math.PI + 360) % 360; }
function windSpd(u, v) { return Math.hypot(u, v); }
function uv2(prof, p) { return [interpP(prof, "u", p), interpP(prof, "v", p)]; }

/* A wind barb at (x, y): staff points toward where the wind comes from, barbs on the clockwise side. */
function barb(parent, x, y, spd, dir, color, len = 26) {
  const g = svgEl("g", { stroke: color, fill: color, "stroke-width": 1.2, "stroke-linecap": "round" }, parent);
  const a = dir * Math.PI / 180, sx = Math.sin(a), sy = -Math.cos(a);                // unit vector toward the source (screen coords)
  if (spd < 2.5) { svgEl("circle", { cx: x, cy: y, r: 3, fill: "none" }, g); return; }
  const ex = x + sx * len, ey = y + sy * len;
  svgEl("line", { x1: x, y1: y, x2: ex, y2: ey }, g);
  let s = Math.round(spd / 5) * 5, pos = len;
  const bx = Math.cos(65 * Math.PI / 180), by = Math.sin(65 * Math.PI / 180);       // barb direction = staff rotated 65 degrees clockwise
  const rot = (vx, vy, ang) => [vx * Math.cos(ang) - vy * Math.sin(ang), vx * Math.sin(ang) + vy * Math.cos(ang)];
  const [rx, ry] = rot(sx, sy, 65 * Math.PI / 180);
  const draw = (frac, kind) => {
    const px = x + sx * pos, py = y + sy * pos, L = 10 * frac;
    if (kind === "flag") {
      const qx = x + sx * (pos - 4), qy = y + sy * (pos - 4);
      svgEl("polygon", { points: `${px},${py} ${px + rx * 10},${py + ry * 10} ${qx},${qy}` }, g);
      pos -= 5;
    } else { svgEl("line", { x1: px, y1: py, x2: px + rx * L, y2: py + ry * L }, g); pos -= 3.5; }
  };
  while (s >= 50) { draw(1, "flag"); s -= 50; }
  while (s >= 10) { draw(1, "full"); s -= 10; }
  if (s >= 5) { if (pos === len) pos -= 3.5; draw(0.5, "half"); }
}

/* ----------------------------------------------------------------------------------------------- tooltip */
function makeTip(container) {
  let tip = container.querySelector(".tip");
  if (!tip) { tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; container.appendChild(tip); }
  return {
    show(html, ev) {
      tip.innerHTML = html; tip.hidden = false;
      const r = container.getBoundingClientRect();
      let x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 12;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      if (x + w > r.width - 4) x = ev.clientX - r.left - w - 14;
      if (y + h > r.height - 4) y = r.height - h - 4;
      tip.style.left = Math.max(2, x) + "px"; tip.style.top = Math.max(2, y) + "px";
    },
    hide() { tip.hidden = true; },
  };
}

/* ================================================================================================ SKEW-T */
const SK = { W: 520, H: 520, L: 44, T: 12, R: 100, B: 30, pTop: 300, pBot: 1050, tMin: -35, tRange: 62, skew: 0.88 };
SK.sx = SK.W / SK.tRange;
const skY = p => SK.T + SK.H * Math.log(p / SK.pTop) / Math.log(SK.pBot / SK.pTop);
const skX = (t, p) => SK.L + (t - SK.tMin) * SK.sx + SK.skew * (SK.T + SK.H - skY(p));
const skP = y => SK.pTop * Math.exp((y - SK.T) / SK.H * Math.log(SK.pBot / SK.pTop));

function moistLapse(tk, p) {                   // saturated-adiabatic dT/dp (K/hPa)
  const tc = tk - 273.15, es = 6.112 * Math.exp(17.67 * tc / (tc + 243.5)), rs = 0.622 * es / Math.max(p - es, 1);
  const Rd = 287.04, Lv = 2.501e6, cp = 1004;
  return ((Rd * tk + Lv * rs) / p) / (cp + Lv * Lv * rs * 0.622 / (Rd * tk * tk));
}

/* ---- column helpers shared by the hover readout and the side panels */
const M2FT = 3.28084;
function interpZ(prof, key, z) {                       // interpolate a profile field at a height (m MSL), linear in z; null outside the column
  const Z = prof.z, V = prof[key], n = Z.length;
  if (z < Z[0] || z > Z[n - 1]) return null;
  for (let k = 0; k < n - 1; k++) if (Z[k] <= z && Z[k + 1] >= z) { const f = Z[k + 1] > Z[k] ? (z - Z[k]) / (Z[k + 1] - Z[k]) : 0; return V[k] + f * (V[k + 1] - V[k]); }
  return null;
}
function dgzInfo(prof) {                               // where the -12 to -18 C layer sits (heights AGL, pressures) or null
  const z0 = prof.z[0], top = prof.z[prof.z.length - 1] - z0, step = 50;
  let lo = null, hi = null;
  for (let a = 0; a <= top; a += step) {
    const t = interpZ(prof, "t", z0 + a);
    if (t != null && t <= -12 && t >= -18) { if (lo == null) lo = a; hi = a; }
  }
  if (lo == null) return null;
  const pAt = a => { const z = z0 + a; for (let k = 0; k < prof.p.length - 1; k++) if (prof.z[k] <= z && prof.z[k + 1] >= z) { const f = (z - prof.z[k]) / Math.max(1, prof.z[k + 1] - prof.z[k]); return Math.exp(Math.log(prof.p[k]) + f * (Math.log(prof.p[k + 1]) - Math.log(prof.p[k]))); } return null; };
  return { zb: lo, zt: hi, depth: hi - lo + step, pb: pAt(lo), pt: pAt(hi) };
}
function lapseAt(prof, p) {                            // local lapse rate (C/km) from the levels around p; null at the column edges
  const P = prof.p, n = P.length;
  for (let k = 0; k < n - 1; k++) if (P[k] >= p && P[k + 1] <= p) {
    const dz = (prof.z[k + 1] - prof.z[k]) / 1000;
    return dz > 0.01 ? (prof.t[k] - prof.t[k + 1]) / dz : null;
  }
  return null;
}

function dgzStats(prof) {                              // conditions inside the snow growth zone, sampled every 50 m
  const dg = dgzInfo(prof); if (!dg) return null;
  const z0 = prof.z[0]; let n = 0, sT = 0, sRH = 0, sOm = 0, nOm = 0, sat = 0;
  for (let a = dg.zb; a <= dg.zt; a += 50) {
    const t = interpZ(prof, "t", z0 + a), rh = interpZ(prof, "rh", z0 + a), om = interpZ(prof, "om", z0 + a);
    if (t == null || rh == null) continue;
    n++; sT += t; sRH += rh; if (rh >= 90) sat++;
    if (om != null) { sOm += om; nOm++; }
  }
  if (!n) return null;
  return Object.assign(dg, { t: sT / n, rh: sRH / n, sat: Math.round(100 * sat / n), om: nOm ? sOm / nOm : null });
}
function dgzStatus(d) {                                // plain-language read of the zone
  if (!d) return "No snow growth zone: no layer between −12 and −18 °C in this column.";
  const deep = d.depth >= 800, moist = d.sat >= 70, lift = d.om != null && d.om <= -10;
  if (moist && deep && lift) return "Excellent: deep, nearly saturated, with strong rising air. Large dendrites and heavy snow.";
  if (moist && (deep || lift)) return "Good: saturated with " + (lift ? "rising air" : "a deep layer") + ". Efficient snow growth.";
  if (moist) return "Fair: saturated but " + (d.depth < 800 ? "shallow" : "weak lift") + ". Moderate growth.";
  if (d.sat >= 30) return "Marginal: only partly saturated. Crystals grow slowly and may sublimate.";
  return "Poor: mostly dry in the zone. Little snow growth.";
}

/* Frontogenesis profile: bars by level. levels: hPa (high to low pressure); vals: K per 100 km per 3 h (null below ground). Fixed 4:3. */
function drawFronto(container, levels, vals, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const VW = 320, VH = 240, L = 44, R = 12, T = 8, B = 34, W = VW - L - R, H = VH - T - B;
  const svg = svgEl("svg", { viewBox: `0 0 ${VW} ${VH}`, class: "chart fgp", role: "img", "aria-label": "Frontogenesis by pressure level" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid");
  svgEl("rect", { x: 0, y: 0, width: VW, height: VH, fill: cssVar("--plot") }, svg);
  const mx = Math.max(6, ...vals.filter(v => v != null).map(Math.abs)) * 1.1, x = v => L + W * (v + mx) / (2 * mx);
  const yl = p => T + H * (Math.log(p) - Math.log(levels[levels.length - 1] - 25)) / (Math.log(levels[0] + 25) - Math.log(levels[levels.length - 1] - 25));
  const step = mx > 20 ? 10 : mx > 10 ? 5 : 2;
  for (let v = -Math.floor(mx / step) * step; v <= mx; v += step) {
    svgEl("line", { x1: x(v), x2: x(v), y1: T, y2: T + H, stroke: v === 0 ? ink : grid, "stroke-width": v === 0 ? 1.1 : 0.7 }, svg);
    svgEl("text", { x: x(v), y: T + H + 13, class: "ax", "text-anchor": "middle" }, svg, v);
  }
  [[3, "3"], [8, "8"]].forEach(([v]) => { if (v < mx) svgEl("line", { x1: x(v), x2: x(v), y1: T, y2: T + H, stroke: cssVar("--fg"), "stroke-width": 0.8, "stroke-dasharray": "3 3", opacity: 0.6 }, svg); });
  const bh = Math.max(7, H / levels.length * 0.62);
  levels.forEach((p, k) => {
    const v = vals[k], y = yl(p);
    svgEl("text", { x: L - 6, y: y + 4, class: "ax", "text-anchor": "end" }, svg, p);
    if (v == null) { if (k === 0 || vals[k - 1] != null) svgEl("text", { x: x(0) + 6, y: y + 4, class: "ax", style: "opacity:.6" }, svg, "below ground"); return; }
    const a = x(0), b = x(v);
    svgEl("rect", { x: Math.min(a, b), y: y - bh / 2, width: Math.max(1, Math.abs(b - a)), height: bh, rx: 2, fill: v >= 0 ? cssVar("--fg") : cssVar("--mute"), opacity: v >= 0 ? 0.92 : 0.55 }, svg);
    if (Math.abs(v) >= 1) svgEl("text", { x: v >= 0 ? Math.min(b + 4, VW - 22) : Math.max(b - 4, L + 12), y: y + 4, class: "ax", "text-anchor": v >= 0 ? "start" : "end", style: `fill:${ink}` }, svg, (v > 0 ? "+" : "") + Math.round(v));
  });
  if (opts && opts.dgz) {                                           // shade the snow growth zone on the pressure axis
    const y1 = yl(Math.max(levels[0] + 25, opts.dgz.pb)), y2 = yl(Math.min(levels[levels.length - 1] - 25, opts.dgz.pt));
    svgEl("rect", { x: L, y: Math.min(y1, y2), width: W, height: Math.abs(y2 - y1), fill: cssVar("--dgz"), opacity: 0.16 }, svg);
  }
  svgEl("text", { x: L + W / 2, y: VH - 4, class: "ax", "text-anchor": "middle" }, svg, "K per 100 km per 3 h");
}

/* series: [{label, color, prof, dash:{t,td,tw}, widthT}]  mode: "single" uses the classic red/green/blue colours, "compare" the model colours. */
function drawSkewT(container, series, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  // Standard format: a SQUARE plot area. It is as tall as the screen allows below the status bar, so the whole profile is in view without scrolling.
  const ws = container.closest(".ws") || container.parentElement;
  const avail = ws.clientWidth || 900, narrow = avail < 1100;
  const top = container.getBoundingClientRect().top + (window.scrollY || 0);
  SK.L = narrow ? 36 : 44; SK.R = narrow ? 76 : 100;
  const room = (window.innerHeight || 800) - top - SK.T - SK.B - 24;
  const hmax = clamp(room, 380, 760);
  SK.W = SK.H = Math.max(220, narrow ? Math.min(avail - SK.L - SK.R - 20, 640) : Math.min(hmax, avail - 200 - 340 - 40 - SK.L - SK.R));
  SK.tMin = -35; SK.tRange = 62; SK.sx = SK.W / SK.tRange; SK.skew = 0.88;
  const svg = svgEl("svg", { viewBox: `0 0 ${SK.L + SK.W + SK.R} ${SK.T + SK.H + SK.B}`, class: "chart skewt", role: "img",
    "aria-label": "Skew-T log-P sounding" }, container);
  svg.style.width = narrow ? "100%" : (SK.L + SK.W + SK.R) + "px";
  const ink = cssVar("--ink"), grid = cssVar("--grid"), mute = cssVar("--mute");
  const clip = svgEl("clipPath", { id: "skclip" }, svg);
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H }, clip);
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H, fill: cssVar("--plot") }, svg);
  const g = svgEl("g", { "clip-path": "url(#skclip)" }, svg);

  // snow growth zone band (-12 to -18 C)
  svgEl("polygon", { points: [[-18, SK.pBot], [-18, SK.pTop], [-12, SK.pTop], [-12, SK.pBot]].map(([t, p]) => `${skX(t, p)},${skY(p)}`).join(" "),
    fill: cssVar("--dgz"), opacity: 0.16 }, g);
  // isotherms
  for (let t = -120; t <= 70; t += 10) {
    svgEl("line", { x1: skX(t, SK.pBot), y1: skY(SK.pBot), x2: skX(t, SK.pTop), y2: skY(SK.pTop),
      stroke: t === 0 ? cssVar("--freeze") : grid, "stroke-width": t === 0 ? 1.6 : 0.8 }, g);
  }
  // dry adiabats
  for (let th = 240; th <= 480; th += 10) {
    let d = "";
    for (let p = SK.pBot; p >= SK.pTop; p -= 25) {
      const t = th * Math.pow(p / 1000, 0.2854) - 273.15;
      d += (d ? "L" : "M") + skX(t, p).toFixed(1) + "," + skY(p).toFixed(1);
    }
    svgEl("path", { d, fill: "none", stroke: grid, "stroke-width": 0.7, "stroke-dasharray": "2 3" }, g);
  }
  // moist adiabats
  for (let t0 = -20; t0 <= 40; t0 += 10) {
    let tk = t0 + 273.15, d = `M${skX(t0, 1000).toFixed(1)},${skY(1000).toFixed(1)}`;
    for (let p = 1000; p > SK.pTop; p -= 5) {
      tk += moistLapse(tk, p) * -5; if (p % 25 === 0) d += `L${skX(tk - 273.15, p - 5).toFixed(1)},${skY(p - 5).toFixed(1)}`;
    }
    svgEl("path", { d, fill: "none", stroke: cssVar("--moist"), "stroke-width": 0.7, "stroke-dasharray": "5 3", opacity: 0.55 }, g);
  }
  // pressure lines
  [1000, 925, 850, 700, 600, 500, 400, 300].forEach(p => {
    svgEl("line", { x1: SK.L, x2: SK.L + SK.W, y1: skY(p), y2: skY(p), stroke: grid, "stroke-width": 0.9 }, g);
  });
  // layer shading: warm air aloft (above 0 C) on the primary profile
  const prim = series[0];
  if (prim && opts.shadeWarm !== false) {
    const P = prim.prof.p, T = prim.prof.t;
    for (let k = 0; k < P.length - 1; k++) {
      const ta = T[k], tb = T[k + 1], pa = P[k], pb = P[k + 1];
      if (ta < 0 && tb < 0) continue;
      let pts;
      if (ta >= 0 && tb >= 0) pts = [[ta, pa], [tb, pb], [0, pb], [0, pa]];
      else {
        const f = ta / (ta - tb), pc = Math.exp(Math.log(pa) + f * (Math.log(pb) - Math.log(pa)));
        pts = ta >= 0 ? [[ta, pa], [0, pc], [0, pa]] : [[0, pc], [tb, pb], [0, pb]];
      }
      svgEl("polygon", { points: pts.map(([t, p]) => `${skX(t, p)},${skY(p)}`).join(" "), fill: cssVar("--warm"), opacity: 0.22 }, g);
    }
  }
  // wet-bulb zero and freezing levels from the primary profile are marked on the right axis later; draw the profiles
  const compare = opts.mode === "compare";
  for (const s of series) {
    const P = s.prof.p;
    const line = (key, color, w, dash) => {
      let d = "";
      P.forEach((p, k) => { d += (k ? "L" : "M") + skX(s.prof[key][k], p).toFixed(1) + "," + skY(p).toFixed(1); });
      svgEl("path", { d, fill: "none", stroke: color, "stroke-width": w, "stroke-dasharray": dash || null, "stroke-linejoin": "round" }, g);
    };
    if (compare) {
      line("t", s.color, s.w || 2.2); line("td", s.color, 1.6, "6 3");
    } else {
      line("tw", cssVar("--tw"), 1.4, "1.5 3");
      line("td", cssVar("--td"), 2.2); line("t", cssVar("--t"), 2.4);
    }
  }
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H, fill: "none", stroke: ink, "stroke-width": 1 }, svg);

  // axes labels
  [1000, 925, 850, 700, 600, 500, 400, 300].forEach(p => svgEl("text", { x: SK.L - 5, y: skY(p) + 3.5, "text-anchor": "end", class: "ax" }, svg, p));
  for (let t = -50; t <= 50; t += 10) {
    const x = skX(t, SK.pBot);
    if (x > SK.L + 6 && x < SK.L + SK.W - 6) svgEl("text", { x, y: SK.T + SK.H + 13, "text-anchor": "middle", class: "ax" }, svg, t + "°");
  }
  svgEl("text", { x: SK.L + SK.W / 2, y: SK.T + SK.H + 26, "text-anchor": "middle", class: "axt" }, svg, "Temperature (°C), pressure (hPa)");
  const lab = (t, p, txt, color, anchor = "middle") => svgEl("text", { x: skX(t, p), y: skY(p), class: "ax", fill: color, "text-anchor": anchor }, svg, txt);
  lab(0, 306, "0 °C", cssVar("--freeze"));
  // key levels (freezing level, wet-bulb zero): dashed line across the plot with a haloed label on the right edge
  let lastLy = -99;
  (opts.marks || []).forEach(m => {
    if (m.p == null || m.p < SK.pTop || m.p > SK.pBot) return;
    svgEl("line", { x1: SK.L, x2: SK.L + SK.W, y1: skY(m.p), y2: skY(m.p), stroke: m.color, "stroke-width": 1.3, "stroke-dasharray": "7 4" }, svg);
    let ly = skY(m.p) - 4; if (Math.abs(ly - lastLy) < 14) ly = lastLy + 14; lastLy = ly;     // keep neighbouring labels apart
    svgEl("text", { x: SK.L + SK.W - 5, y: ly, "text-anchor": "end", class: "axb", style: `fill:${m.color};stroke:${cssVar("--plot")};stroke-width:3px;paint-order:stroke`, "stroke-linejoin": "round" }, svg, m.label);
  });

  // right side: saturation bar, wind barbs, labelled levels
  const bx = SK.L + SK.W + 10, wx = SK.L + SK.W + SK.R - 38;
  svgEl("text", { x: bx + 4, y: SK.T + 9, class: "ax", "text-anchor": "middle" }, svg, SK.R < 90 ? "" : "Sat");
  if (prim) {
    const P = prim.prof.p, R = prim.prof.rh;
    for (let k = 0; k < P.length - 1; k++) {
      if ((R[k] + R[k + 1]) / 2 >= 90 && P[k] > SK.pTop) svgEl("rect", { x: bx, y: skY(Math.max(P[k + 1], SK.pTop)), width: 8, height: Math.max(1, skY(P[k]) - skY(Math.max(P[k + 1], SK.pTop))), fill: cssVar("--sat") }, svg);
    }
    svgEl("rect", { x: bx, y: SK.T, width: 8, height: SK.H, fill: "none", stroke: grid }, svg);
    const wp = [1000, 950, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350];
    const ps = prim.prof.p[0];
    wp.filter(p => p < ps - 6).forEach(p => {
      const [u, v] = uv2(prim.prof, p); if (u == null) return;
      barb(svg, wx, skY(p), windSpd(u, v), windDir(u, v), ink, 24);
    });
    const su = prim.prof.u[0], sv = prim.prof.v[0];
    barb(svg, wx, skY(ps), windSpd(su, sv), windDir(su, sv), ink, 24);
    svgEl("text", { x: wx, y: SK.T + 9, class: "ax", "text-anchor": "middle" }, svg, SK.R < 90 ? "kt" : "Wind (kt)");
  }

  // hover: crosshair + readout
  const tip = makeTip(container);
  const hl = svgEl("g", { visibility: "hidden" }, svg);
  const hline = svgEl("line", { x1: SK.L, x2: SK.L + SK.W, stroke: ink, "stroke-width": 0.8, "stroke-dasharray": "3 3" }, hl);
  const dots = series.map(() => svgEl("circle", { r: 3.5, fill: ink }, hl));
  const hit = svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H, fill: "transparent", style: "cursor:crosshair" }, svg);
  const move = ev => {
    const r = svg.getBoundingClientRect(), sc = (SK.L + SK.W + SK.R) / r.width;
    const y = (ev.clientY - r.top) * sc, p = skP(clamp(y, SK.T, SK.T + SK.H));
    hl.setAttribute("visibility", "visible"); hline.setAttribute("y1", skY(p)); hline.setAttribute("y2", skY(p));
    const P0 = series[0].prof, zP = interpP(P0, "z", p), aglP = zP == null ? null : zP - P0.z[0];
    let html = `<b>${Math.round(p)} hPa</b>` + (aglP == null ? "" : ` · ${Math.round(aglP * M2FT).toLocaleString("en-US")} ft AGL`);
    series.forEach((s, n) => {
      const t = interpP(s.prof, "t", p), td = interpP(s.prof, "td", p);
      if (t == null) { dots[n].setAttribute("visibility", "hidden"); return; }
      dots[n].setAttribute("visibility", "visible"); dots[n].setAttribute("cx", skX(t, p)); dots[n].setAttribute("cy", skY(p));
      dots[n].setAttribute("fill", compare ? s.color : cssVar("--t"));
      const tw = interpP(s.prof, "tw", p), rh = interpP(s.prof, "rh", p), om = interpP(s.prof, "om", p), [u, v] = uv2(s.prof, p);
      html += `<div class="trow">${compare ? `<span class="sw" style="background:${s.color}"></span><b>${s.label}</b> ` : ""}` +
        `T ${opts.T(t)} · Td ${opts.T(td)} · Tw ${opts.T(tw)}<br>RH ${fmt(rh)}% · ${om == null ? "" : "ω " + fmt(om) + " µb/s (" + (om < -2 ? "rising" : om > 2 ? "sinking" : "steady") + ")"}<br>Wind ${fmt(windDir(u, v))}° at ${fmt(windSpd(u, v))} kt</div>`;
    });
    // what this level means for winter weather, from the primary profile
    const t0 = interpP(P0, "t", p), tw0 = interpP(P0, "tw", p), lr = lapseAt(P0, p), dg = dgzInfo(P0);
    if (t0 != null) {
      const rows = [];
      rows.push(`<span class="k">Layer:</span> ${t0 > 0 ? (tw0 > 0 ? "above freezing, wet bulb above 0 °C (snow melts)" : "air above freezing, wet bulb at or below 0 °C") : "below freezing (ice and snow survive)"}`);
      if (lr != null) rows.push(`<span class="k">Lapse rate:</span> ${lr.toFixed(1)} °C/km ${lr > 9.8 ? "(absolutely unstable)" : lr > 6.5 ? "(steeper than a moist adiabat: conditionally unstable)" : lr < 2 ? "(very stable, possibly inversion)" : "(stable)"}`);
      if (dg && aglP != null) {
        const inside = aglP >= dg.zb - 25 && aglP <= dg.zt + 25;
        rows.push(`<span class="k">Snow growth zone:</span> ${inside ? "you are inside it" : aglP < dg.zb ? Math.round((dg.zb - aglP) * M2FT).toLocaleString("en-US") + " ft below it" : Math.round((aglP - dg.zt) * M2FT).toLocaleString("en-US") + " ft above it"}`);
      }
      html += `<div class="trow detail">${rows.join("<br>")}</div>`;
    }
    const ds = dgzStats(P0);
    html += `<div class="trow detail"><b>Snow growth zone (−12 to −18 °C)</b><br>` + (ds
      ? `${Math.round(ds.zb * M2FT).toLocaleString("en-US")}–${Math.round(ds.zt * M2FT).toLocaleString("en-US")} ft AGL, ${Math.round(ds.depth * M2FT).toLocaleString("en-US")} ft deep<br>` +
        `Mean RH ${Math.round(ds.rh)}% · ${ds.sat}% of the zone at 90%+ · ω ${ds.om == null ? "–" : Math.round(ds.om)} µb/s<br><i>${dgzStatus(ds)}</i>`
      : `<i>${dgzStatus(null)}</i>`) + `</div>`;
    tip.show(html, ev);
  };
  hit.addEventListener("mousemove", move);
  hit.addEventListener("touchmove", e => { move(e.touches[0]); }, { passive: true });
  hit.addEventListener("mouseleave", () => { hl.setAttribute("visibility", "hidden"); tip.hide(); });
}

/* ================================================================================================ HODOGRAPH */
function drawHodograph(container, prof, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const S = 220, c = S / 2, R = 92, vmax = 80, k = R / vmax;
  const svg = svgEl("svg", { viewBox: `0 0 ${S} ${S}`, class: "chart hodo", role: "img", "aria-label": "Hodograph" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid");
  svgEl("rect", { x: 0, y: 0, width: S, height: S, fill: cssVar("--plot") }, svg);
  [20, 40, 60, 80].forEach(v => {
    svgEl("circle", { cx: c, cy: c, r: v * k, fill: "none", stroke: grid, "stroke-width": 0.8 }, svg);
    svgEl("text", { x: c + 2, y: c - v * k + 9, class: "ax" }, svg, v);
  });
  svgEl("line", { x1: 0, x2: S, y1: c, y2: c, stroke: grid }, svg); svgEl("line", { x1: c, x2: c, y1: 0, y2: S, stroke: grid }, svg);
  const bands = [[0, 1000, cssVar("--h1"), "0–1 km"], [1000, 3000, cssVar("--h2"), "1–3 km"], [3000, 6000, cssVar("--h3"), "3–6 km"], [6000, 9500, cssVar("--h4"), "6–9 km"]];
  const z0 = prof.z[0];
  const pt = k2 => [c + prof.u[k2] * k, c - prof.v[k2] * k];
  bands.forEach(([lo, hi, col]) => {
    let d = "";
    for (let i = 0; i < prof.p.length; i++) {
      const a = prof.z[i] - z0;
      if (a >= lo - 1 && a <= hi + 1 || (i > 0 && prof.z[i - 1] - z0 < lo && a > hi)) { const [x, y] = pt(i); d += (d ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1); }
    }
    if (d) svgEl("path", { d, fill: "none", stroke: col, "stroke-width": 2.6, "stroke-linecap": "round", "stroke-linejoin": "round" }, svg);
  });
  bands.forEach(([lo, hi, col, name], i) => {
    svgEl("rect", { x: 6, y: 6 + i * 13, width: 9, height: 9, fill: col, rx: 2 }, svg);
    svgEl("text", { x: 19, y: 14 + i * 13, class: "ax" }, svg, name);
  });
  // storm-relative helpers: 0-6 km mean wind
  let su = 0, sv = 0, n = 0;
  prof.z.forEach((z, i) => { if (z - z0 <= 6000) { su += prof.u[i]; sv += prof.v[i]; n++; } });
  if (n) svgEl("circle", { cx: c + su / n * k, cy: c - sv / n * k, r: 3.5, fill: "none", stroke: ink, "stroke-width": 1.4 }, svg);
  svgEl("text", { x: S - 6, y: S - 6, class: "ax", "text-anchor": "end" }, svg, "kt · ring = 20 kt · ○ 0–6 km mean");
}

/* ================================================================================================ TIME-HEIGHT */
const TH = { L: 48, R: 64, T: 14, B: 48, pTop: 400, pBot: 1020, H: 438 };

function contourSegments(grid, xs, ys, level) {      // marching squares on grid[i][k] (null = missing)
  const segs = [];
  const ni = grid.length, nk = grid[0].length;
  for (let i = 0; i < ni - 1; i++) for (let k = 0; k < nk - 1; k++) {
    const a = grid[i][k], b = grid[i + 1][k], c = grid[i + 1][k + 1], d = grid[i][k + 1];
    if (a == null || b == null || c == null || d == null) continue;
    const pts = [];
    const edge = (v1, v2, x1, y1, x2, y2) => {
      if ((v1 < level) === (v2 < level)) return;
      const f = (level - v1) / (v2 - v1); pts.push([x1 + f * (x2 - x1), y1 + f * (y2 - y1)]);
    };
    edge(a, b, xs[i], ys[k], xs[i + 1], ys[k]);
    edge(b, c, xs[i + 1], ys[k], xs[i + 1], ys[k + 1]);
    edge(d, c, xs[i], ys[k + 1], xs[i + 1], ys[k + 1]);
    edge(a, d, xs[i], ys[k], xs[i], ys[k + 1]);
    if (pts.length === 2) segs.push([pts[0], pts[1]]);
    else if (pts.length === 4) { segs.push([pts[0], pts[3]]); segs.push([pts[1], pts[2]]); }
  }
  return segs;
}

/* profs: array of profile objects (one per time), times: array of Date, sel: selected index. */
function drawTimeHeight(container, profs, times, sel, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const N = profs.length, W = 1000 - TH.L - TH.R;            // fixed 1000 x 500 (2:1) whatever the number of hours
  const VW = TH.L + W + TH.R, VH = TH.T + TH.H + TH.B;
  const svg = svgEl("svg", { viewBox: `0 0 ${VW} ${VH}`, class: "chart th", role: "img", "aria-label": "Time-height cross section" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid");
  const y = p => TH.T + TH.H * Math.log(p / TH.pTop) / Math.log(TH.pBot / TH.pTop);
  const x = i => TH.L + (N === 1 ? W / 2 : (i + 0.5) * W / N);
  const cw = W / N;
  const lv = []; for (let p = 1010; p >= TH.pTop; p -= 12.5) lv.push(p);
  const ys = lv.map(y);
  const clip = svgEl("clipPath", { id: "thclip" }, svg); svgEl("rect", { x: TH.L, y: TH.T, width: W, height: TH.H }, clip);
  svgEl("rect", { x: TH.L, y: TH.T, width: W, height: TH.H, fill: cssVar("--plot") }, svg);
  const g = svgEl("g", { "clip-path": "url(#thclip)" }, svg);

  const GT = [], GR = [], GO = [];
  profs.forEach(pr => {
    GT.push(lv.map(p => interpP(pr, "t", p)));
    GR.push(lv.map(p => interpP(pr, "rh", p)));
    GO.push(lv.map(p => interpP(pr, "om", p)));
  });
  // relative-humidity shading: one rectangle per cell
  const ramp = [cssVar("--rh1"), cssVar("--rh2"), cssVar("--rh3"), cssVar("--rh4"), cssVar("--rh5")];
  for (let i = 0; i < N; i++) for (let k = 0; k < lv.length; k++) {
    const r = GR[i][k]; if (r == null || r < 60) continue;
    const idx = r >= 98 ? 4 : r >= 90 ? 3 : r >= 80 ? 2 : r >= 70 ? 1 : 0;
    const top = k + 1 < lv.length ? (ys[k] + ys[k + 1]) / 2 : ys[k] - 3, bot = k > 0 ? (ys[k - 1] + ys[k]) / 2 : ys[k] + 3;
    svgEl("rect", { x: x(i) - cw / 2 - 0.3, y: top, width: cw + 0.6, height: bot - top + 0.4, fill: ramp[idx], "shape-rendering": "crispEdges" }, g);
  }
  // snow growth zone band between the -12 and -18 C isotherms
  const pAt = (col, level) => {                    // pressure where temperature crosses `level`, highest crossing under the top
    let out = null;
    for (let k = 0; k < lv.length - 1; k++) {
      const a = GT[col][k], b = GT[col][k + 1];
      if (a == null || b == null) continue;
      if ((a >= level) !== (b >= level)) { const f = (level - a) / (b - a); out = Math.exp(Math.log(lv[k]) + f * (Math.log(lv[k + 1]) - Math.log(lv[k]))); }
    }
    return out;
  };
  for (let i = 0; i < N - 1; i++) {
    const a12 = pAt(i, -12), a18 = pAt(i, -18), b12 = pAt(i + 1, -12), b18 = pAt(i + 1, -18);
    if ([a12, a18, b12, b18].some(v => v == null)) continue;
    svgEl("polygon", { points: `${x(i)},${y(a12)} ${x(i + 1)},${y(b12)} ${x(i + 1)},${y(b18)} ${x(i)},${y(a18)}`, fill: cssVar("--dgz"), opacity: 0.30 }, g);
  }
  // ground
  let d = `M${TH.L},${TH.T + TH.H}`;
  profs.forEach((pr, i) => { d += `L${x(i) - cw / 2},${y(Math.min(pr.p[0], TH.pBot))}L${x(i) + cw / 2},${y(Math.min(pr.p[0], TH.pBot))}`; });
  d += `L${TH.L + W},${TH.T + TH.H}Z`;
  svgEl("path", { d, fill: cssVar("--ground") }, g);

  // contours
  const xsA = profs.map((_, i) => x(i));
  const path = (segs, attrs) => { if (!segs.length) return; svgEl("path", Object.assign({ d: segs.map(([a, b]) => `M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}`).join(""), fill: "none", "stroke-linecap": "round" }, attrs), g); };
  [-5, -10, -20, -30, -40].forEach((lev, n) => path(contourSegments(GO, xsA, ys, lev), { stroke: cssVar("--omega"), "stroke-width": 0.9 + n * 0.5, opacity: 0.9 }));
  path(contourSegments(GT, xsA, ys, -12), { stroke: cssVar("--dgzline"), "stroke-width": 1.2 });
  path(contourSegments(GT, xsA, ys, -18), { stroke: cssVar("--dgzline"), "stroke-width": 1.2 });
  path(contourSegments(GT, xsA, ys, 0), { stroke: cssVar("--freeze"), "stroke-width": 2.4 });

  // selected time
  const selLine = svgEl("line", { x1: x(sel), x2: x(sel), y1: TH.T, y2: TH.T + TH.H, stroke: ink, "stroke-width": 1.4, opacity: 0.8 }, g);
  svgEl("rect", { x: TH.L, y: TH.T, width: W, height: TH.H, fill: "none", stroke: ink }, svg);

  // wind barbs along the right side of each time column at a few levels
  const step = Math.max(1, Math.round(N / Math.floor(W / 34)));
  const barbG = svgEl("g", {}, svg);
  [925, 850, 700, 500].forEach(p => {
    for (let i = Math.round(step / 2); i < N; i += step) {
      const [u, v] = uv2(profs[i], p); if (u == null) continue;
      barb(barbG, x(i), y(p), windSpd(u, v), windDir(u, v), ink, 15);
    }
  });
  // axes
  [1000, 925, 850, 700, 600, 500, 400].forEach(p => {
    svgEl("text", { x: TH.L - 5, y: y(p) + 3.5, class: "ax", "text-anchor": "end" }, svg, p);
    svgEl("line", { x1: TH.L - 3, x2: TH.L, y1: y(p), y2: y(p), stroke: ink }, svg);
  });
  const lastDay = { v: null };
  times.forEach((t, i) => {
    const h = t.getHours();
    if (i % Math.max(1, Math.round(N / 12)) === 0) {
      svgEl("line", { x1: x(i), x2: x(i), y1: TH.T + TH.H, y2: TH.T + TH.H + 4, stroke: ink }, svg);
      svgEl("text", { x: x(i), y: TH.T + TH.H + 16, class: "ax", "text-anchor": "middle" }, svg, opts.hour(t));
    }
    const day = t.toDateString();
    if (day !== lastDay.v) {
      lastDay.v = day;
      svgEl("text", { x: x(i) - cw / 2 + 2, y: TH.T + TH.H + 30, class: "axb" }, svg, opts.day(t));
    }
  });
  svgEl("text", { x: TH.L + W / 2, y: VH - 4, class: "axt", "text-anchor": "middle" }, svg, "Valid time · shading = relative humidity · orange = rising air (ω, µb/s) · violet = snow growth zone · heavy line = 0 °C");
  // right-hand legend
  const lx = TH.L + W + 10;
  [["≥ 98%", 4], ["90–98", 3], ["80–90", 2], ["70–80", 1], ["60–70", 0]].forEach(([lab, i], n) => {
    svgEl("rect", { x: lx, y: TH.T + 18 + n * 16, width: 12, height: 12, fill: ramp[i], rx: 2 }, svg);
    svgEl("text", { x: lx + 17, y: TH.T + 28 + n * 16, class: "ax" }, svg, lab);
  });
  svgEl("text", { x: lx, y: TH.T + 10, class: "ax" }, svg, "RH");

  // hover
  const tip = makeTip(container);
  const hit = svgEl("rect", { x: TH.L, y: TH.T, width: W, height: TH.H, fill: "transparent", style: "cursor:pointer" }, svg);
  const pos = ev => {
    const r = svg.getBoundingClientRect(), sc = VW / r.width;
    const mx = (ev.clientX - r.left) * sc, my = (ev.clientY - r.top) * sc;
    const i = clamp(Math.floor((mx - TH.L) / cw), 0, N - 1), p = TH.pTop * Math.exp((my - TH.T) / TH.H * Math.log(TH.pBot / TH.pTop));
    return [i, p];
  };
  hit.addEventListener("mousemove", ev => {
    const [i, p] = pos(ev), pr = profs[i];
    const t = interpP(pr, "t", p), rh = interpP(pr, "rh", p), om = interpP(pr, "om", p), [u, v] = uv2(pr, p);
    tip.show(`<b>${opts.full(times[i])}</b><br>${Math.round(p)} hPa` + (t == null ? " (below ground)" :
      `<br>T ${opts.T(t)} · RH ${fmt(rh)}%<br>ω ${fmt(om)} µb/s<br>Wind ${fmt(windDir(u, v))}° at ${fmt(windSpd(u, v))} kt`), ev);
  });
  hit.addEventListener("mouseleave", () => tip.hide());
  hit.addEventListener("click", ev => { const [i] = pos(ev); opts.onPick(i); });
}

/* ================================================================================================ METEOGRAM */
/* panels: [{title, height, kind, ...}] — each panel draws against a shared time axis. Callbacks give values for the hover readout. */
function drawMeteogram(container, times, panels, sel, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const N = times.length, L = 52, R = 76, W = 1000 - L - R, pad = 26;          // fixed 1000-wide, same as the time-height section
  let H = 6; panels.forEach(p => { H += p.height + pad; }); H += 38;
  const VW = L + W + R;
  const svg = svgEl("svg", { viewBox: `0 0 ${VW} ${H}`, class: "chart mg", role: "img", "aria-label": "Meteogram" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid");
  const cw = W / N, x = i => L + (i + 0.5) * cw;
  let top = 6;
  const layout = [];
  panels.forEach(pn => {
    const t0 = top + pad - 4, h = pn.height;
    layout.push([t0, h]);
    svgEl("rect", { x: L, y: t0, width: W, height: h, fill: cssVar("--plot"), stroke: ink, "stroke-width": 0.8 }, svg);
    svgEl("text", { x: L, y: t0 - 6, class: "axb" }, svg, pn.title);
    // vertical grid at day boundaries
    times.forEach((t, i) => { if (t.getHours() === 0) svgEl("line", { x1: x(i) - cw / 2, x2: x(i) - cw / 2, y1: t0, y2: t0 + h, stroke: grid, "stroke-width": 1 }, svg); });
    const lo = pn.min, hi = pn.max, yv = v => t0 + h - (v - lo) / (hi - lo) * h;
    const g = svgEl("g", {}, svg);
    // y ticks
    const ticks = (pn.ticks || []).filter(tv => pn.ref == null || tv === pn.ref || Math.abs(tv - pn.ref) > 0.07 * (hi - lo));
    ticks.forEach(tv => {
      svgEl("line", { x1: L, x2: L + W, y1: yv(tv), y2: yv(tv), stroke: grid, "stroke-width": tv === pn.ref ? 1.4 : 0.7, "stroke-dasharray": tv === pn.ref ? null : "2 3" }, svg);
      svgEl("text", { x: L - 5, y: yv(tv) + 3.5, class: "ax", "text-anchor": "end" }, svg, pn.tickLabel ? pn.tickLabel(tv) : tv);
    });
    if (pn.unit) svgEl("text", { x: L + W + 6, y: t0 + 10, class: "ax" }, svg, pn.unit);
    pn.draw({ g, svg, x, yv, t0, h, cw, N, L, W, ink, grid });
    if (pn.empty) svgEl("text", { x: L + W / 2, y: t0 + h / 2 + 4, class: "axt", "text-anchor": "middle" }, svg, pn.empty);
    pn.box = [t0, h];
    top += h + pad;
  });
  // time axis
  const ay = top + 4, lastDay = { v: null };
  times.forEach((t, i) => {
    if (i % Math.max(1, Math.round(N / 14)) === 0) {
      svgEl("line", { x1: x(i), x2: x(i), y1: ay - 4, y2: ay, stroke: ink }, svg);
      svgEl("text", { x: x(i), y: ay + 10, class: "ax", "text-anchor": "middle" }, svg, opts.hour(t));
    }
    const day = t.toDateString();
    if (day !== lastDay.v) { lastDay.v = day; svgEl("text", { x: x(i) - cw / 2 + 2, y: ay + 24, class: "axb" }, svg, opts.day(t)); }
  });
  // selected time + hover
  svgEl("rect", { x: x(sel) - cw / 2, y: 6 + pad - 4, width: cw, height: top - 6 - pad + 4 - 26 + 26, fill: ink, opacity: 0.07 }, svg);
  const hv = svgEl("line", { y1: 6, y2: top, stroke: ink, "stroke-width": 0.9, visibility: "hidden" }, svg);
  const tip = makeTip(container);
  const hit = svgEl("rect", { x: L, y: 6, width: W, height: top - 6, fill: "transparent", style: "cursor:pointer" }, svg);
  const idx = ev => { const r = svg.getBoundingClientRect(); return clamp(Math.floor(((ev.clientX - r.left) * VW / r.width - L) / cw), 0, N - 1); };
  hit.addEventListener("mousemove", ev => { const i = idx(ev); hv.setAttribute("visibility", "visible"); hv.setAttribute("x1", x(i)); hv.setAttribute("x2", x(i)); tip.show(opts.tip(i), ev); });
  hit.addEventListener("mouseleave", () => { hv.setAttribute("visibility", "hidden"); tip.hide(); });
  hit.addEventListener("click", ev => opts.onPick(idx(ev)));
}

function polyline(g, pts, color, w, dash) {
  let d = "", pen = false;
  pts.forEach(([x, y]) => { if (y == null || !isFinite(y)) { pen = false; return; } d += (pen ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1); pen = true; });
  if (d) svgEl("path", { d, fill: "none", stroke: color, "stroke-width": w, "stroke-dasharray": dash || null, "stroke-linejoin": "round", "stroke-linecap": "round" }, g);
}
