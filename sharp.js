/* SHARPpy-style sounding screen: the skew-T block (omega and saturation strips, wind barbs, wind-speed strip, inferred temperature
   advection), the hodograph, and the column calculations that feed the parameter panels. Plain SVG, no libraries.
   Loaded after charts.js (uses its svgEl, cssVar, interpP, interpZ, windDir, windSpd, barb, levelInfo, dgzInfo and moistLapse). */
"use strict";

/* ----------------------------------------------------------------------------------------------- column calculations */
const KT2MS = 0.514444, KM_FT = 3280.84;
function pAtAgl(prof, zAgl) {                                       // pressure at a height above the ground (m), ln p interpolation; null above the top
  const z0 = prof.z[0], P = prof.p, Z = prof.z;
  for (let k = 0; k < P.length - 1; k++) {
    if (Z[k] - z0 <= zAgl && Z[k + 1] - z0 >= zAgl) {
      const f = (zAgl - (Z[k] - z0)) / Math.max(1e-6, Z[k + 1] - Z[k]);
      return Math.exp(Math.log(P[k]) + f * (Math.log(P[k + 1]) - Math.log(P[k])));
    }
  }
  return null;
}
const atAgl = (prof, key, a) => interpZ(prof, key, prof.z[0] + a);
function meanWind(prof, a, b) {                                     // height-weighted mean wind (kt) between two heights AGL; null if the column is too short
  let su = 0, sv = 0, n = 0;
  for (let h = a; h <= b + 1; h += 100) { const u = atAgl(prof, "u", h), v = atAgl(prof, "v", h); if (u == null) return null; su += u; sv += v; n++; }
  return n ? [su / n, sv / n] : null;
}
function shearVec(prof, a, b) {                                     // wind difference (kt) from height a to height b AGL
  const u0 = atAgl(prof, "u", a), v0 = atAgl(prof, "v", a), u1 = atAgl(prof, "u", b), v1 = atAgl(prof, "v", b);
  return u0 == null || u1 == null ? null : [u1 - u0, v1 - v0];
}
function lapseAgl(prof, a, b) {                                     // mean lapse rate (C/km) between two heights AGL
  const t0 = atAgl(prof, "t", a), t1 = atAgl(prof, "t", b);
  return t0 == null || t1 == null ? null : (t0 - t1) / ((b - a) / 1000);
}
function lapseP(prof, p0, p1) {                                     // mean lapse rate (C/km) between two pressure levels
  const t0 = interpP(prof, "t", p0), t1 = interpP(prof, "t", p1), z0 = interpP(prof, "z", p0), z1 = interpP(prof, "z", p1);
  return t0 == null || t1 == null || z0 == null || z1 == null ? null : (t0 - t1) / ((z1 - z0) / 1000);
}
function bunkers(prof) {                                            // mean wind and Bunkers right and left movers (kt), 0-6 km
  const mw = meanWind(prof, 0, 6000), lo = meanWind(prof, 0, 500), hi = meanWind(prof, 5500, 6000);
  if (!mw || !lo || !hi) return null;
  const sx = hi[0] - lo[0], sy = hi[1] - lo[1], m = Math.hypot(sx, sy) || 1, D = 7.5 / KT2MS;      // 7.5 m/s deviation
  return { mw, rm: [mw[0] + D * sy / m, mw[1] - D * sx / m], lm: [mw[0] - D * sy / m, mw[1] + D * sx / m] };
}
/* Inferred temperature advection from the turning of the wind with height (thermal wind): veering = warm advection, backing = cold.
   Tadv = -(f T / g) (u dv/dz - v du/dz), per level, in K per hour. It assumes near-geostrophic flow, so it is a guide only. */
function tempAdv(prof) {
  const n = prof.p.length, f = 1.0e-4, g = 9.80665, out = new Array(n).fill(0);
  for (let k = 1; k < n - 1; k++) {
    const dz = prof.z[k + 1] - prof.z[k - 1]; if (dz <= 0) continue;
    const u = prof.u[k] * KT2MS, v = prof.v[k] * KT2MS;
    const du = (prof.u[k + 1] - prof.u[k - 1]) * KT2MS / dz, dv = (prof.v[k + 1] - prof.v[k - 1]) * KT2MS / dz;
    out[k] = -(f * (prof.t[k] + 273.15) / g) * (u * dv - v * du) * 3600;
  }
  out[0] = out[1]; out[n - 1] = out[n - 2];
  return out.map((_, k) => { let s = 0, c = 0; for (let j = Math.max(0, k - 1); j <= Math.min(n - 1, k + 1); j++) { s += out[j]; c++; } return s / c; });   // 3-point smooth
}
function advAt(prof, p) { const P = prof.p, a = prof._adv || (prof._adv = tempAdv(prof)); if (p > P[0] || p < P[P.length - 1]) return null; for (let k = 0; k < P.length - 1; k++) if (P[k] >= p && P[k + 1] <= p) { const f = Math.log(P[k] / p) / Math.max(1e-6, Math.log(P[k] / P[k + 1])); return a[k] + f * (a[k + 1] - a[k]); } return null; }

function layerBlocks(prof, key) {                                   // alternating warm (>0) and cold layers of a profile, bottom to top, with pressure bounds
  const P = prof.p, V = prof[key], out = [];
  let cur = { warm: V[0] > 0, pb: P[0] };
  for (let k = 0; k < P.length - 1; k++) {
    if ((V[k] > 0) !== (V[k + 1] > 0)) {
      const f = V[k] / (V[k] - V[k + 1]), pc = Math.exp(Math.log(P[k]) + f * (Math.log(P[k + 1]) - Math.log(P[k])));
      cur.pt = pc; out.push(cur); cur = { warm: V[k + 1] > 0, pb: pc };
    }
  }
  cur.pt = P[P.length - 1]; out.push(cur);
  out.forEach(b => { b.depth = ((interpP(prof, "z", b.pt) || 0) - (interpP(prof, "z", b.pb) || 0)); });
  return out;
}
function sharpCalc(prof) {
  const bk = bunkers(prof), sv = (a, b) => { const s = shearVec(prof, a, b); return s ? { v: s, mag: Math.hypot(s[0], s[1]) } : null; };
  return {
    lr: { sfc3: lapseAgl(prof, 0, 3000), l36: lapseAgl(prof, 3000, 6000), l850_500: lapseP(prof, 850, 500), l700_500: lapseP(prof, 700, 500) },
    mw: { l01: meanWind(prof, 0, 1000), l03: meanWind(prof, 0, 3000), l06: meanWind(prof, 0, 6000) },
    sh: { l01: sv(0, 1000), l03: sv(0, 3000), l06: sv(0, 6000) },
    bunk: bk, tBlocks: layerBlocks(prof, "t"), twBlocks: layerBlocks(prof, "tw"),
  };
}

/* ================================================================================================ SKEW-T */
const SK = { DW: 780, DH: 574, L: 44, T: 20, W: 520, H: 520, pTop: 300, pBot: 1050, tMin: -40, tRange: 72, skew: 0.7 };
SK.sx = SK.W / SK.tRange;
const skY = p => SK.T + SK.H * Math.log(p / SK.pTop) / Math.log(SK.pBot / SK.pTop);
const skX = (t, p) => SK.L + (t - SK.tMin) * SK.sx + SK.skew * (SK.T + SK.H - skY(p));
const skP = y => SK.pTop * Math.exp((y - SK.T) / SK.H * Math.log(SK.pBot / SK.pTop));
const WIND_CLASSES = [[10, "#7c8a99"], [20, "#41b6c4"], [35, "#a1dab4"], [50, "#ffeda0"], [65, "#feb24c"], [1e9, "#f03b20"]];   // ColorBrewer-style speed classes (kt)
const windColor = s => WIND_CLASSES.find(c => s < c[0])[1];

/* series: [{label, color, prof, w}]  opts: {mode, T(c, d), hunit: "ft"|"km", marks: [{p, label, color, line}], grid: "iso"|"adi"|"mix", tint, pin, onPin(p), onLevel(info, kind)}
   Returns {hover(p|null), pin(p|null), pinned()} so other panels can drive the same cursor. */
function drawSkewT(container, series, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const svg = svgEl("svg", { viewBox: `0 0 ${SK.DW} ${SK.DH}`, class: "chart skewt", role: "img", "aria-label": "Skew-T log-P sounding" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid"), mute = cssVar("--mute"), plot = cssVar("--plot"), fid = cssVar("--fid"), accent = cssVar("--accent"), isob = cssVar("--isobar"), hlab = cssVar("--hlab");
  const gridMode = opts.grid || "adi", prim = series[0], P0 = prim.prof, ps = P0.p[0], z0 = P0.z[0], compare = opts.mode === "compare";
  const halo = `stroke:${plot};stroke-width:3px;paint-order:stroke;stroke-linejoin:round`;
  const yB = SK.T + SK.H, xR = SK.L + SK.W;
  const fmtH = m => opts.hunit === "km" ? (m / 1000).toFixed(1) + " km" : (m * M2FT / 1000).toFixed(1) + "k ft";
  const clip = svgEl("clipPath", { id: "skclip" }, svg);
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H }, clip);
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H, fill: plot }, svg);
  const g = svgEl("g", { "clip-path": "url(#skclip)" }, svg);
  const BIG = 4000;

  if (opts.tint !== false) {                                                   // cool and warm halves either side of the 0 C isotherm
    const x0b = skX(0, SK.pBot), x0t = skX(0, SK.pTop), yb = yB + 2, yt = SK.T - 2;
    svgEl("polygon", { points: `${SK.L - BIG},${yb} ${x0b},${yb} ${x0t},${yt} ${SK.L - BIG},${yt}`, fill: cssVar("--freeze"), opacity: 0.07 }, g);
    svgEl("polygon", { points: `${x0b},${yb} ${xR + BIG},${yb} ${xR + BIG},${yt} ${x0t},${yt}`, fill: cssVar("--warm"), opacity: 0.07 }, g);
  }
  svgEl("polygon", { points: [[-18, SK.pBot], [-18, SK.pTop], [-12, SK.pTop], [-12, SK.pBot]].map(([t, p]) => `${skX(t, p)},${skY(p)}`).join(" "), fill: cssVar("--dgz"), opacity: 0.16 }, g);
  for (let t = -120; t <= 70; t += 10) svgEl("line", { x1: skX(t, SK.pBot), y1: skY(SK.pBot), x2: skX(t, SK.pTop), y2: skY(SK.pTop), stroke: t === 0 ? cssVar("--freeze") : grid, "stroke-width": t === 0 ? 2 : 0.8 }, g);
  if (gridMode !== "iso") {
    for (let th = 240; th <= 480; th += 10) {                                  // dry adiabats: fine dots
      let d = ""; for (let p = SK.pBot; p >= SK.pTop; p -= 25) { const t = th * Math.pow(p / 1000, 0.2854) - 273.15; d += (d ? "L" : "M") + skX(t, p).toFixed(1) + "," + skY(p).toFixed(1); }
      svgEl("path", { d, fill: "none", stroke: fid, "stroke-width": 0.8, "stroke-dasharray": "1.5 3", opacity: 0.85 }, g);
    }
    for (let t0 = -30; t0 <= 40; t0 += 10) {                                   // moist adiabats: long dashes
      let tk = t0 + 273.15, d = `M${skX(t0, 1000).toFixed(1)},${skY(1000).toFixed(1)}`;
      for (let p = 1000; p > SK.pTop; p -= 5) { tk += moistLapse(tk, p) * -5; if (p % 25 === 0) d += `L${skX(tk - 273.15, p - 5).toFixed(1)},${skY(p - 5).toFixed(1)}`; }
      svgEl("path", { d, fill: "none", stroke: fid, "stroke-width": 0.9, "stroke-dasharray": "7 4", opacity: 0.85 }, g);
    }
  }
  if (gridMode === "mix") {                                                    // mixing ratio lines (g/kg), 1050 to 600 hPa
    [0.5, 1, 2, 3, 5, 8, 12, 16, 20].forEach(w => {
      let d = ""; for (let p = SK.pBot; p >= 600; p -= 50) { const td = dewFromE(w * p / (622 + w)); d += (d ? "L" : "M") + skX(td, p).toFixed(1) + "," + skY(p).toFixed(1); }
      svgEl("path", { d, fill: "none", stroke: fid, "stroke-width": 0.9, "stroke-dasharray": "1 3", "stroke-linecap": "round" }, g);
      const lx = skX(dewFromE(w * 600 / (622 + w)), 600);
      if (lx > SK.L + 30 && lx < xR - 8) svgEl("text", { x: lx, y: skY(600) - 4, class: "ax", "text-anchor": "middle", style: `fill:${fid};${halo}` }, g, w);
    });
  }
  [[1000, 1.3], [925, 0.7], [850, 1.3], [700, 1.3], [600, 0.7], [500, 1.3], [400, 0.7], [300, 1.3]].forEach(([p, w]) => svgEl("line", { x1: SK.L, x2: xR, y1: skY(p), y2: skY(p), stroke: isob, "stroke-width": w, opacity: w > 1 ? 0.75 : 0.45 }, g));
  {                                                                            // warm air aloft (above 0 C) on the primary profile
    const P = P0.p, T = P0.t;
    for (let k = 0; k < P.length - 1; k++) {
      const ta = T[k], tb = T[k + 1], pa = P[k], pb = P[k + 1];
      if (ta < 0 && tb < 0) continue;
      let pts;
      if (ta >= 0 && tb >= 0) pts = [[ta, pa], [tb, pb], [0, pb], [0, pa]];
      else { const f = ta / (ta - tb), pc = Math.exp(Math.log(pa) + f * (Math.log(pb) - Math.log(pa))); pts = ta >= 0 ? [[ta, pa], [0, pc], [0, pa]] : [[0, pc], [tb, pb], [0, pb]]; }
      svgEl("polygon", { points: pts.map(([t, p]) => `${skX(t, p)},${skY(p)}`).join(" "), fill: cssVar("--warm"), opacity: 0.26 }, g);
    }
  }
  if (ps < SK.pBot - 1) {                                                      // ground
    const yg = skY(ps);
    svgEl("rect", { x: SK.L, y: yg, width: SK.W, height: yB - yg + 1, fill: cssVar("--ground"), opacity: 0.94 }, g);
    svgEl("line", { x1: SK.L, x2: xR, y1: yg, y2: yg, stroke: ink, "stroke-width": 1, opacity: 0.55 }, g);
    if (yB - yg >= 16) svgEl("text", { x: SK.L + 24, y: yg + 12, class: "ax", style: `fill:${ink};opacity:.8` }, g, `Ground · ${Math.round(ps)} hPa · ${Math.round(z0 * M2FT).toLocaleString("en-US")} ft`);
  }
  for (const s of series) {                                                    // profiles: wet bulb under dew point under temperature
    const line = (key, color, w, dash) => {
      let d = ""; s.prof.p.forEach((p, k) => { d += (k ? "L" : "M") + skX(s.prof[key][k], p).toFixed(1) + "," + skY(p).toFixed(1); });
      svgEl("path", { d, fill: "none", stroke: color, "stroke-width": w, "stroke-dasharray": dash || null, "stroke-linejoin": "round" }, g);
    };
    if (compare) { line("t", s.color, s.w || 2.2); line("td", s.color, 1.6, "6 3"); }
    else { line("tw", cssVar("--tw"), 1.8); line("td", cssVar("--td"), 3); line("t", cssVar("--t"), 3.2); }
  }
  svgEl("rect", { x: SK.L, y: SK.T, width: SK.W, height: SK.H, fill: "none", stroke: ink, "stroke-width": 1 }, svg);

  // ---- ω and saturation strips on the left edge of the plot (as in SHARPpy), height labels in red
  svgEl("text", { x: SK.L + 1, y: SK.T - 5, class: "axt", style: "fill:" + cssVar("--sat") }, svg, "Sat");
  svgEl("text", { x: SK.L + 22, y: SK.T - 5, class: "axt", style: "fill:" + cssVar("--omega") }, svg, "ω");
  {
    const P = P0.p, R = P0.rh, OM = P0.om;
    for (let k = 0; k < P.length - 1; k++) {
      const ya = skY(Math.max(P[k + 1], SK.pTop)), yb = skY(P[k]), h = Math.max(1, yb - ya);
      if ((R[k] + R[k + 1]) / 2 >= 90) svgEl("rect", { x: SK.L + 2, y: ya, width: 7, height: h, fill: cssVar("--sat") }, svg);
      const om = (OM[k] + OM[k + 1]) / 2;
      if (Math.abs(om) >= 2) svgEl("rect", { x: SK.L + 12, y: ya, width: 7, height: h, fill: om < 0 ? cssVar("--omega") : cssVar("--sink"), opacity: clamp(Math.abs(om) / 15, 0.3, 1) }, svg);
    }
    const hs = opts.hunit === "km" ? [[1000, "1 km"], [2000, "2 km"], [3000, "3 km"], [4000, "4 km"], [6000, "6 km"], [8000, "8 km"]] : [[304.8, "1k ft"], [609.6, "2k ft"], [914.4, "3k ft"], [1524, "5k ft"], [3048, "10k ft"], [4572, "15k ft"], [6096, "20k ft"], [7620, "25k ft"]];
    hs.forEach(([m, lab]) => { const p = pAtAgl(P0, m); if (p == null || p >= ps - 8 || p <= SK.pTop + 6) return;
      svgEl("line", { x1: SK.L, x2: SK.L + 22, y1: skY(p), y2: skY(p), stroke: hlab, "stroke-width": 1, opacity: 0.8 }, svg);
      svgEl("text", { x: SK.L + 25, y: skY(p) + 3.5, class: "axb", style: `fill:${hlab};${halo};font-size:10.5px` }, svg, lab); });
  }

  // ---- axes: hPa on the left, degrees C and F along the bottom
  [1000, 925, 850, 700, 600, 500, 400, 300].forEach(p => svgEl("text", { x: SK.L - 4, y: skY(p) + 3.5, "text-anchor": "end", class: "ax" }, svg, p));
  svgEl("text", { x: SK.L - 4, y: yB + 13, "text-anchor": "end", class: "axt" }, svg, "hPa");
  for (let t = -60; t <= 50; t += 10) {
    const x = skX(t, SK.pBot);
    if (x > SK.L + 8 && x < xR - 8) svgEl("text", { x, y: yB + 13, "text-anchor": "middle", class: t === 0 ? "axb" : "ax", style: t === 0 ? `fill:${cssVar("--freeze")}` : null }, svg, t);
  }
  for (let f = -60; f <= 120; f += 20) {
    const x = skX((f - 32) * 5 / 9, SK.pBot);
    if (x > SK.L + 8 && x < xR - 8) { svgEl("line", { x1: x, x2: x, y1: yB, y2: yB + 3, stroke: mute }, svg); svgEl("text", { x, y: yB + 26, "text-anchor": "middle", class: "ax", style: "opacity:.8" }, svg, f); }
  }
  svgEl("text", { x: xR + 4, y: yB + 13, class: "axt" }, svg, "°C"); svgEl("text", { x: xR + 4, y: yB + 26, class: "axt", style: "opacity:.8" }, svg, "°F");

  // ---- key levels: ticks and labels on the right edge (freezing level, wet-bulb zero, snow growth zone), stacked so they never overlap
  const placed = [];
  {
    const edge = (opts.marks || []).filter(m => m.p != null && m.p >= SK.pTop && m.p <= SK.pBot).map(m => Object.assign({ y: skY(m.p) }, m)).sort((a, b) => a.y - b.y);
    let last = -99;
    edge.forEach(m => {
      if (m.line) svgEl("line", { x1: SK.L, x2: xR, y1: m.y, y2: m.y, stroke: m.color, "stroke-width": 1.2, "stroke-dasharray": "7 4", opacity: 0.6 }, svg);
      svgEl("line", { x1: xR - 30, x2: xR, y1: m.y, y2: m.y, stroke: m.color, "stroke-width": 2.4 }, svg);
      let ly = m.y - 4; if (ly - last < 13) ly = last + 13; last = ly;
      svgEl("text", { x: xR - 34, y: ly, "text-anchor": "end", class: "axb", style: `fill:${m.color};${halo}` }, svg, m.label);
      placed.push([xR - 34 - m.label.length * 6.4, xR - 34, ly - 12, ly + 3]);
    });
  }
  const tx = (key, p) => { const v = interpP(P0, key, p); return v == null ? null : skX(v, p); };
  const clear = (x0, x1, y0, y1) => {
    if (x0 < SK.L + 62 || x1 > xR - 3 || y0 < SK.T + 2 || y1 > skY(ps) - 2) return false;
    if (placed.some(b => x0 < b[1] + 3 && x1 > b[0] - 3 && y0 < b[3] + 2 && y1 > b[2] - 2)) return false;
    for (let y = y0; y <= y1; y += 3) { const p = skP(y); for (const key of ["t", "td", "tw"]) { const x = tx(key, p); if (x != null && x > x0 - 5 && x < x1 + 5) return false; } }
    return true;
  };
  const dg = dgzInfo(P0);
  if (dg && dg.pb && dg.pt) {                                                  // label for the snow growth zone, beside the -12 C isotherm
    const pm = Math.exp((Math.log(dg.pb) + Math.log(dg.pt)) / 2), wTxt = 112; let best = null;
    for (let p = Math.min(900, ps - 15); p >= 330; p -= 10) {
      const x0 = skX(-12, p) + 7, y = skY(p);
      if (!clear(x0, x0 + wTxt, y - 11, y + 16)) continue;
      const d = Math.abs(Math.log(p / pm)); if (!best || d < best.d) best = { d, x0, y };
    }
    if (best) {
      svgEl("text", { x: best.x0, y: best.y, class: "axb", style: `fill:${cssVar("--dgzline")};${halo}` }, svg, "Snow growth zone");
      svgEl("text", { x: best.x0, y: best.y + 13, class: "ax", style: `fill:${cssVar("--dgzline")};${halo}` }, svg, `${ftR(dg.depth * M2FT)} ft deep`);
      placed.push([best.x0, best.x0 + wTxt, best.y - 11, best.y + 16]);
    }
  }
  {                                                                             // warm nose: a warm layer above a sub-freezing layer
    const P = P0.p, T = P0.t, Z = P0.z; let cold = false, run = null, bestRun = null;
    for (let k = 0; k < P.length; k++) {
      if (T[k] < 0) { cold = true; if (run) { if (!bestRun || run.zt - run.zb > bestRun.zt - bestRun.zb) bestRun = run; run = null; } }
      else if (cold) { if (!run) run = { zb: Z[k], zt: Z[k], tmax: T[k], pm: P[k] }; run.zt = Z[k]; if (T[k] > run.tmax) { run.tmax = T[k]; run.pm = P[k]; } }
    }
    if (run && (!bestRun || run.zt - run.zb > bestRun.zt - bestRun.zb)) bestRun = run;
    if (bestRun) {
      const txt = `Warm nose ${opts.T(bestRun.tmax, 1)} · ${ftR((bestRun.zt - bestRun.zb) * M2FT)} ft`, wTxt = txt.length * 6.1;
      const xr = skX(bestRun.tmax, bestRun.pm) + 10, xe = xR - 6; let done = false;
      for (const [x0, anchor] of [[xr, "start"], [xe - wTxt, "end"]]) {
        for (const dy of [4, 20, 36, 52, -10, -24, -40]) {
          const y = skY(bestRun.pm) + dy;
          if (!clear(x0, x0 + wTxt, y - 11, y + 4)) continue;
          svgEl("text", { x: anchor === "start" ? x0 : x0 + wTxt, y, "text-anchor": anchor, class: "axb", style: `fill:${cssVar("--warm")};${halo}` }, svg, txt);
          placed.push([x0, x0 + wTxt, y - 11, y + 4]); done = true; break;
        }
        if (done) break;
      }
    }
  }

  // ---- right of the plot: wind barbs every 50 hPa, then the wind-speed strip and the inferred temperature advection strip
  const bxc = xR + 22, wx0 = xR + 46, wW = 96, ax0 = wx0 + wW + 8, aW = SK.DW - ax0 - 2, axc = ax0 + aW / 2;
  svgEl("text", { x: bxc, y: SK.T - 6, class: "axt", "text-anchor": "middle" }, svg, "kt");
  svgEl("text", { x: wx0 + wW / 2, y: SK.T - 6, class: "axt", "text-anchor": "middle" }, svg, "Wind speed (kt)");
  svgEl("text", { x: axc, y: SK.T - 6, class: "axt", "text-anchor": "middle" }, svg, "Inf. T adv");
  svgEl("rect", { x: wx0, y: SK.T, width: wW, height: SK.H, fill: plot, stroke: grid }, svg);
  svgEl("rect", { x: ax0, y: SK.T, width: aW, height: SK.H, fill: plot, stroke: grid }, svg);
  [20, 40, 60, 80].forEach(v => { const x = wx0 + v / 80 * wW; svgEl("line", { x1: x, x2: x, y1: SK.T, y2: yB, stroke: grid, "stroke-dasharray": "3 4" }, svg); svgEl("text", { x, y: yB + 11, class: "axt", "text-anchor": "middle" }, svg, v); });
  svgEl("line", { x1: axc, x2: axc, y1: SK.T, y2: yB, stroke: grid, "stroke-dasharray": "3 4" }, svg);
  svgEl("text", { x: ax0 + 3, y: yB + 11, class: "axt", style: `fill:${cssVar("--freeze")}` }, svg, "cold");
  svgEl("text", { x: ax0 + aW - 3, y: yB + 11, class: "axt", "text-anchor": "end", style: `fill:${cssVar("--warm")}` }, svg, "warm");
  {
    const P = P0.p, U = P0.u, V = P0.v, adv = P0._adv || (P0._adv = tempAdv(P0));
    for (let k = 0; k < P.length - 1; k++) {
      const ya = skY(Math.max(P[k + 1], SK.pTop)), yb = skY(P[k]), h = Math.max(1, yb - ya - 0.6);
      const sp = (windSpd(U[k], V[k]) + windSpd(U[k + 1], V[k + 1])) / 2;
      svgEl("rect", { x: wx0, y: ya + h * 0.14, width: Math.max(1, Math.min(sp, 80) / 80 * wW), height: h * 0.72, fill: windColor(sp) }, svg);
      const a = (adv[k] + adv[k + 1]) / 2, w = Math.min(Math.abs(a) / 2, 1) * (aW / 2 - 2);
      if (Math.abs(a) >= 0.05) svgEl("rect", { x: a > 0 ? axc : axc - w, y: ya, width: Math.max(1, w), height: h, fill: a > 0 ? cssVar("--warm") : cssVar("--freeze"), opacity: 0.9 }, svg);
    }
    for (let p = 1000; p >= 350; p -= 50) { if (p >= ps - 6) continue; const [u, v] = uv2(P0, p); if (u != null) barb(svg, bxc, skY(p), windSpd(u, v), windDir(u, v), ink, 25); }
    barb(svg, bxc, skY(ps), windSpd(U[0], V[0]), windDir(U[0], V[0]), ink, 25);
  }

  // ---- cursor: a line across the plot and strips, T and Td dots, a small pressure/height tag on the left axis
  let pinned = opts.pin != null ? Math.min(opts.pin, ps) : null;
  const mkCursor = solid => {
    const cg = svgEl("g", { visibility: "hidden", "pointer-events": "none" }, svg);
    const line = svgEl("line", { x1: SK.L, x2: SK.DW - 2, stroke: solid ? accent : ink, "stroke-width": solid ? 1.5 : 0.9, "stroke-dasharray": solid ? null : "3 3" }, cg);
    const dots = series.map(() => [svgEl("circle", { r: 3.8, stroke: plot, "stroke-width": 1 }, cg), svgEl("circle", { r: 3.2, stroke: plot, "stroke-width": 1 }, cg)]);
    const tag = svgEl("rect", { x: 0, width: SK.L - 2, height: 25, rx: 3, fill: solid ? accent : ink }, cg);
    const t1 = svgEl("text", { x: (SK.L - 2) / 2, "text-anchor": "middle", class: "axb", style: `fill:${plot};font-size:11px` }, cg);
    const t2 = svgEl("text", { x: (SK.L - 2) / 2, "text-anchor": "middle", class: "ax", style: `fill:${plot};font-size:9.5px` }, cg);
    return {
      set(p) {
        const y = skY(p), ty = clamp(y - 12, SK.T, yB - 25), z = interpP(P0, "z", p);
        line.setAttribute("y1", y); line.setAttribute("y2", y); tag.setAttribute("y", ty); t1.setAttribute("y", ty + 11); t2.setAttribute("y", ty + 21);
        t1.textContent = Math.round(p); t2.textContent = z == null ? "" : opts.hunit === "km" ? ((z - z0) / 1000).toFixed(1) + "km" : ((z - z0) * M2FT / 1000).toFixed(1) + "k";
        series.forEach((s, n) => [["t", "--t"], ["td", "--td"]].forEach(([key, v], j) => {
          const val = interpP(s.prof, key, p), d = dots[n][j];
          if (val == null) { d.setAttribute("visibility", "hidden"); return; }
          d.setAttribute("visibility", "visible"); d.setAttribute("cx", skX(val, p)); d.setAttribute("cy", skY(p)); d.setAttribute("fill", compare ? s.color : cssVar(v));
        }));
        cg.setAttribute("visibility", "visible");
      },
      hide() { cg.setAttribute("visibility", "hidden"); },
    };
  };
  const hov = mkCursor(false), pin = mkCursor(true);
  let hoverP = null;
  const emit = () => { const p = hoverP != null ? hoverP : pinned != null ? pinned : ps; if (opts.onLevel) opts.onLevel(levelInfo(series, p), hoverP != null ? "hover" : pinned != null ? "pin" : "sfc"); };
  const setHover = p => { hoverP = p == null ? null : Math.min(p, ps); if (hoverP == null) hov.hide(); else hov.set(hoverP); emit(); };
  const setPin = p => { pinned = p == null ? null : clamp(p, SK.pTop, ps); if (opts.onPin) opts.onPin(pinned); if (pinned == null) pin.hide(); else pin.set(pinned); emit(); };
  const hit = svgEl("rect", { x: SK.L, y: SK.T, width: SK.DW - SK.L, height: SK.H, fill: "transparent", class: "skhit", tabindex: 0,
    "aria-label": "Sounding profile. Move the pointer, or use the up and down arrow keys, to read a level. Click to pin it, drag to move it.", style: "cursor:crosshair;touch-action:pan-y" }, svg);
  const levelAt = ev => { const r = svg.getBoundingClientRect(), sc = SK.DH / r.height; return Math.min(skP(clamp((ev.clientY - r.top) * sc, SK.T, yB)), ps); };
  let down = null;
  hit.addEventListener("pointerdown", ev => { if (ev.button) return; down = { y: ev.clientY, moved: false, touch: ev.pointerType === "touch" }; if (!down.touch) hit.setPointerCapture(ev.pointerId); });
  hit.addEventListener("pointermove", ev => {
    if (down && !down.touch && (down.moved || Math.abs(ev.clientY - down.y) > 4)) { down.moved = true; setHover(null); setPin(levelAt(ev)); return; }   // dragging moves the pin
    if (ev.pointerType !== "touch") setHover(levelAt(ev));
  });
  hit.addEventListener("pointerup", ev => {
    const d = down; down = null; if (!d || d.moved) return;
    const p = levelAt(ev);
    if (pinned != null && Math.abs(skY(p) - skY(pinned)) < 6) setPin(null); else setPin(p);
    if (d.touch) setHover(null);
  });
  hit.addEventListener("pointercancel", () => { down = null; });
  hit.addEventListener("pointerleave", () => { if (!down) setHover(null); });
  hit.addEventListener("keydown", ev => {
    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") { ev.preventDefault(); const c = pinned != null ? pinned : ps, st = ev.shiftKey ? 50 : 25; setPin(c + (ev.key === "ArrowUp" ? -st : st)); }
    else if (ev.key === "Escape") setPin(null);
  });
  if (pinned != null) pin.set(pinned);
  emit();
  return { hover: setHover, pin: setPin, pinned: () => pinned, ps };
}

/* ================================================================================================ HODOGRAPH */
const HODO_BANDS = [[0, 1000, "#e41a1c", "0–1 km"], [1000, 3000, "#4daf4a", "1–3 km"], [3000, 6000, "#ffd92f", "3–6 km"], [6000, 12000, "#17c3ff", "6 km +"]];
/* Heights are m above ground. opts: {onHover(p|null), onPick(p)}. Returns {mark(p|null, pinned)} which draws the linked-level marker. */
function drawHodograph(container, prof, opts) {
  container.querySelectorAll("svg").forEach(s => s.remove());
  const Sz = 316, c = Sz / 2, R = 148, z0 = prof.z[0], top = prof.z[prof.z.length - 1] - z0;
  const samples = [];
  for (let a = 0; a <= top; a += 100) { const u = atAgl(prof, "u", a), v = atAgl(prof, "v", a); if (u != null) samples.push({ a, u, v, p: pAtAgl(prof, a) }); }
  const vmax = Math.max(40, Math.ceil((Math.max(...samples.filter(s => s.a <= 6000).map(s => windSpd(s.u, s.v))) + 4) / 20) * 20), k = R / vmax;   // scale to the lowest 6 km; the rest is clipped at the outer ring
  const svg = svgEl("svg", { viewBox: `0 0 ${Sz} ${Sz}`, class: "chart hodo", role: "img", "aria-label": "Hodograph" }, container);
  const ink = cssVar("--ink"), grid = cssVar("--grid"), plot = cssVar("--plot"), halo = `stroke:${plot};stroke-width:3px;paint-order:stroke;stroke-linejoin:round`;
  svgEl("rect", { x: 0, y: 0, width: Sz, height: Sz, fill: plot }, svg);
  for (let v = 10; v <= vmax; v += 10) svgEl("circle", { cx: c, cy: c, r: v * k, fill: "none", stroke: grid, "stroke-width": v % 20 === 0 ? 1 : 0.6, "stroke-dasharray": v % 20 === 0 ? null : "2 3" }, svg);
  svgEl("line", { x1: c - R - 6, x2: c + R + 6, y1: c, y2: c, stroke: ink, "stroke-width": 0.8, opacity: 0.7 }, svg);
  svgEl("line", { x1: c, x2: c, y1: c - R - 6, y2: c + R + 6, stroke: ink, "stroke-width": 0.8, opacity: 0.7 }, svg);
  for (let v = 20; v <= vmax; v += 20) {
    svgEl("text", { x: c + v * k + 2, y: c + 10, class: "axt", style: halo }, svg, v);
    svgEl("text", { x: c - v * k + 2, y: c + 10, class: "axt", style: halo }, svg, v);
    svgEl("text", { x: c + 3, y: c - v * k + 10, class: "axt", style: halo }, svg, v);
    svgEl("text", { x: c + 3, y: c + v * k - 2, class: "axt", style: halo }, svg, v);
  }
  const X = u => c + u * k, Y = v => c - v * k;
  svgEl("circle", { cx: c, cy: c, r: R, fill: "none", stroke: ink, "stroke-width": 1, opacity: 0.8 }, svg);
  const hclip = svgEl("clipPath", { id: "hodoclip" }, svg); svgEl("circle", { cx: c, cy: c, r: R + 1 }, hclip);
  const tr = svgEl("g", { "clip-path": "url(#hodoclip)" }, svg);
  HODO_BANDS.forEach(([lo, hi, col]) => {
    let d = ""; samples.forEach((s, i) => { if (s.a >= lo - 1 && s.a <= hi + 1) d += (d ? "L" : "M") + X(s.u).toFixed(1) + "," + Y(s.v).toFixed(1); });
    if (d) svgEl("path", { d, fill: "none", stroke: col, "stroke-width": 3.4, "stroke-linecap": "round", "stroke-linejoin": "round" }, tr);
  });
  [1000, 3000, 6000, 9000].forEach(a => { const u = atAgl(prof, "u", a), v = atAgl(prof, "v", a); if (u == null || windSpd(u, v) > vmax) return;
    svgEl("circle", { cx: X(u), cy: Y(v), r: 3, fill: plot, stroke: ink, "stroke-width": 1 }, svg);
    svgEl("text", { x: X(u) + 5, y: Y(v) - 4, class: "axt", style: `${halo};fill:${ink}` }, svg, a / 1000); });
  const bk = bunkers(prof);
  if (bk) [["MW", bk.mw], ["RM", bk.rm], ["LM", bk.lm]].forEach(([lab, [u, v]]) => {
    svgEl("circle", { cx: X(u), cy: Y(v), r: 4, fill: "none", stroke: ink, "stroke-width": 1.4 }, svg);
    svgEl("text", { x: X(u) + (lab === "LM" ? -7 : 7), y: Y(v) + 3.5, "text-anchor": lab === "LM" ? "end" : "start", class: "axb", style: `${halo};font-size:10px` }, svg, `${lab} ${Math.round(windDir(u, v))}/${Math.round(windSpd(u, v))}`);
  });
  svgEl("text", { x: Sz - 5, y: Sz - 6, class: "axt", "text-anchor": "end", style: halo }, svg, "kt · numbers on the trace are km AGL");
  const mk = svgEl("g", { visibility: "hidden", "pointer-events": "none" }, svg);
  const ring = svgEl("circle", { r: 6, fill: "none", "stroke-width": 2 }, mk), dot = svgEl("circle", { r: 2.4 }, mk);
  const hit = svgEl("rect", { x: 0, y: 0, width: Sz, height: Sz, fill: "transparent", style: "cursor:crosshair" }, svg);
  const near = ev => {
    const r = svg.getBoundingClientRect(), sc = Sz / r.width, x = (ev.clientX - r.left) * sc, y = (ev.clientY - r.top) * sc;
    let best = null; samples.forEach(s => { const d = Math.hypot(X(s.u) - x, Y(s.v) - y); if (s.p != null && (!best || d < best.d)) best = { d, p: s.p }; });
    return best && best.d < 26 ? best.p : null;
  };
  hit.addEventListener("pointermove", ev => { if (ev.pointerType !== "touch" && opts.onHover) opts.onHover(near(ev)); });
  hit.addEventListener("pointerleave", () => { if (opts.onHover) opts.onHover(null); });
  hit.addEventListener("click", ev => { const p = near(ev); if (p != null && opts.onPick) opts.onPick(p); });
  return {
    mark(p, pinned) {
      const u = p == null ? null : interpP(prof, "u", p), v = p == null ? null : interpP(prof, "v", p);
      if (u == null) { mk.setAttribute("visibility", "hidden"); return; }
      ring.setAttribute("cx", X(u)); ring.setAttribute("cy", Y(v)); dot.setAttribute("cx", X(u)); dot.setAttribute("cy", Y(v));
      ring.setAttribute("stroke", pinned ? cssVar("--accent") : ink); dot.setAttribute("fill", pinned ? cssVar("--accent") : ink);
      mk.setAttribute("visibility", "visible");
    },
  };
}
