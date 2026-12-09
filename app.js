/* App logic: loads the JSON the Python build wrote, keeps the UI state, renders the four tabs. */
"use strict";
const WEIGHTS = ["0", "25", "50", "75", "100"];                  // percent HRRR in each stored blend
const S = { grid: "adi", tint: true, pin: null, idx: null, st: null, i: 0, view: "blend", wi: 2, tab: "sounding", units: "F", tz: "local", timer: null, times: [], cache: {} };
const $ = id => document.getElementById(id);
const FT = 3.28084;

/* ----------------------------------------------------------------------------------------------- formatting */
const cF = c => c * 9 / 5 + 32;
function T(c, d = null) {                                           // temperature in the chosen unit, with symbol
  if (c == null || !isFinite(c)) return "–";
  return S.units === "F" ? cF(c).toFixed(d == null ? 0 : d) + "°F" : c.toFixed(d == null ? 1 : d) + "°C";
}
const Tn = c => (c == null ? null : S.units === "F" ? cF(c) : c);
function disp(t) { return S.tz === "UTC" ? new Date(t.getTime() + t.getTimezoneOffset() * 60000) : t; }  // so local getters read UTC fields
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function fHour(d) { return S.tz === "UTC" ? String(d.getHours()).padStart(2, "0") + "Z" : (d.getHours() % 12 || 12) + (d.getHours() < 12 ? "a" : "p"); }
function fDay(d) { return `${DOW[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`; }
function fFull(d) { return `${fDay(d)} ${S.tz === "UTC" ? String(d.getHours()).padStart(2, "0") + "Z" : (d.getHours() % 12 || 12) + ":00 " + (d.getHours() < 12 ? "AM" : "PM")}`; }
const n1 = (x, d = 1) => (x == null || !isFinite(x)) ? "–" : x.toFixed(d);
const PT = { SN: "Snow", PL: "Sleet", ZR: "Freezing Rain", RA: "Rain" };

/* ----------------------------------------------------------------------------------------------- data access */
function wKey() { return S.view === "hrrr" ? "100" : S.view === "rrfs" ? "0" : WEIGHTS[S.wi]; }
function variant(key) { return S.st.variants[key]; }
function cur() { return variant(wKey()); }
function has(i, model) { const m = S.st.models[i]; return model === "hrrr" ? !!(m & 1) : !!(m & 2); }
const wet = (ser, i) => (ser.qpf[i] || 0) >= 0.003 || (ser.refc[i] != null && ser.refc[i] >= 10);
function cumul(ser, key) { let a = 0; return ser[key].map((v, i) => (a += (wet(ser, i) ? v || 0 : 0))); }
function dispTimes() { return S.times.map(disp); }

async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url + ": " + r.status); return r.json(); }

async function loadStation(id) {
  S.st = S.cache[id] || (S.cache[id] = await getJSON(`data/${id}.json`));
  S.times = S.st.times.map(t => new Date(t));
  const h = $("hour"); h.max = S.times.length - 1;
  S.i = Math.min(S.i, S.times.length - 1); h.value = S.i;
  history.replaceState(null, "", `#${id}`);
  renderAll();
}

/* ----------------------------------------------------------------------------------------------- run header */
function runHeader() {
  const bits = [];
  for (const m in S.idx.models) {
    const r = S.idx.models[m].runs;
    if (!r.length) continue;
    const d = new Date(r[0].init);
    let t = `${S.idx.models[m].label} ${String(d.getUTCHours()).padStart(2, "0")}Z ${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    if (r[1]) { const e = new Date(r[1].init); t += ` (+${String(e.getUTCHours()).padStart(2, "0")}Z run for later hours)`; }
    bits.push(t);
  }
  const g = new Date(S.idx.generated);
  $("runinfo").textContent = `${bits.join(" · ")} · built ${g.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

/* ----------------------------------------------------------------------------------------------- rendering */
function renderAll() {
  const st = S.st;
  const t = disp(S.times[S.i]);
  $("tmain").textContent = fFull(t);
  const mods = has(S.i, "hrrr") && has(S.i, "rrfs") ? "HRRR + RRFS" : has(S.i, "hrrr") ? "HRRR only" : "RRFS only";
  const runs = ["hrrr", "rrfs"].filter(m => st.run[m] && st.run[m][S.i]).map(m => `${m.toUpperCase()} ${st.run[m][S.i]}`).join(" · ");
  $("tsub").textContent = `${mods} · ${runs}`;
  $("weight").disabled = S.view === "hrrr" || S.view === "rrfs";
  document.querySelector(".blendctl").classList.toggle("off", S.view === "hrrr" || S.view === "rrfs");
  const w = +WEIGHTS[S.wi];
  $("wlabel").textContent = S.view === "hrrr" ? "HRRR only" : S.view === "rrfs" ? "RRFS only" : w === 100 ? "HRRR only" : w === 0 ? "RRFS only" : `${w}% HRRR · ${100 - w}% RRFS`;
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === S.tab));
  document.querySelectorAll(".tabpane").forEach(p => p.hidden = p.id !== "tab-" + S.tab);
  if (S.tab === "sounding") renderSounding();
  else if (S.tab === "timeheight") renderTimeHeight();
  else if (S.tab === "meteogram") renderMeteogram();
  else renderTable();
}

function tcb() { return n => T(n); }

function seriesFor(i) {                                           // profiles to draw on the Skew-T
  const out = [];
  if (S.view === "compare") {
    if (has(i, "hrrr")) out.push({ label: "HRRR", color: cssVar("--hrrr"), prof: variant("100").prof[i], w: 2.2 });
    if (has(i, "rrfs")) out.push({ label: "RRFS", color: cssVar("--rrfs"), prof: variant("0").prof[i], w: 2.2 });
    out.unshift({ label: "Blend", color: cssVar("--blend"), prof: variant(WEIGHTS[S.wi]).prof[i], w: 3 });
  } else out.push({ label: S.view === "blend" ? "Blend" : S.view.toUpperCase(), color: cssVar("--t"), prof: cur().prof[i] });
  return out;
}

/* ---- SHARPPy-style screen: one answer (surface type), the reason, the whole run at a glance, then the sounding itself */
function freezingLevelAgl(prof) {                                   // height of the highest warm-to-cold 0 °C crossing, m AGL; null if none
  const t = prof.t, z = prof.z;
  for (let k = t.length - 2; k >= 0; k--) {
    if (t[k] >= 0 && t[k + 1] < 0) return z[k] - z[0] + (z[k + 1] - z[k]) * t[k] / (t[k] - t[k + 1]);
  }
  return null;
}
const ftk = m => (Math.round(m * FT / 100) * 100).toLocaleString("en-US");

function interpret(s, i, prof) {                                     // headline and up to three short reasons
  const w = wet(s, i), t2 = s.t2[i], tw = s.tw2[i], code = s.ptype[i];
  if (!w) return { head: "No precipitation in this hour", why: ["The model shows no echo or liquid here, so a precipitation type does not apply.", `Surface ${T(t2)}, wet bulb ${T(tw)}.`] };
  const why = [], me = (s.me_sfc[i] || 0) + (s.me_elev[i] || 0), fz = freezingLevelAgl(prof);
  why.push(`Surface ${T(t2)} with wet bulb ${T(tw)}${tw > 0 ? ": above freezing" : tw > -0.3 ? ": right at freezing" : ": below freezing"}.`);
  if (code === "RA") {
    if (s.wbz[i] == null) why.push("Wet bulb stays above 0 °C all the way up, so no snow can survive the fall.");
    else if (t2 > 0) why.push(`Wet bulb is above 0 °C below ${ftk(s.wbz[i])} ft, so snow melts before it lands${me > 25.3 ? ` (melt energy ${n1(me, 0)} J/kg)` : ""}.`);
    else why.push(s.nose_t[i] != null ? `A warm layer aloft (max ${T(s.nose_t[i], 1)}, ${ftk(s.nose_d[i])} ft deep) melts the snow and the surface is too warm to refreeze it.` : "Warm enough aloft to melt everything before it reaches the ground.");
  } else if (code === "SN") {
    if (s.f_sn[i] < 50) why.push(`Close call: snow ${s.f_sn[i]}%, sleet ${s.f_pl[i]}%, freezing rain ${s.f_zr[i]}%. A thin warm layer aloft (max ${T(s.nose_t[i], 1)}) could flip the type.`);
    else why.push(s.nose_t[i] == null ? "No warm layer aloft: the whole column is at or below freezing." : `Only a weak warm layer aloft (max ${T(s.nose_t[i], 1)}), so snow mostly survives.`);
    if (s.dgz_depth[i] > 0) why.push(`Snow growth zone ${ftk(s.dgz_depth[i])} ft deep and ${Math.round(100 * s.dgz_sat[i] / s.dgz_depth[i])}% saturated; about ${n1(s.slr_cobb[i], 0)}:1 snow-to-liquid.`);
  } else if (code === "PL") {
    why.push(`Snow melts in a warm layer aloft (max ${T(s.nose_t[i], 1)}, ${ftk(s.nose_d[i] || 0)} ft deep) then refreezes in the ${s.cold_depth[i] ? ftk(s.cold_depth[i]) + " ft" : "cold"} layer at the surface.`);
  } else if (code === "ZR") {
    why.push(`Snow melts in a warm layer aloft (max ${T(s.nose_t[i], 1)}) and the sub-freezing layer under it is too shallow${s.cold_depth[i] ? ` (${ftk(s.cold_depth[i])} ft)` : ""} to refreeze it.`);
    why.push("Rain freezes on contact: ice on trees, wires and roads.");
  }
  if (why.length < 3 && fz != null && (s.wbz[i] == null || Math.abs(fz - s.wbz[i]) > 100)) why.push(`Freezing level ${ftk(fz)} ft above the ground.`);
  return { head: { SN: "Snow", PL: "Sleet", ZR: "Freezing rain", RA: "Rain" }[code] + (s.f_sn[i] > 10 && code !== "SN" ? `, with ${s.f_sn[i]}% chance of snow` : ""), why: why.slice(0, 3) };
}

function renderBanner(i, prof) {
  const s = cur().series, w = wet(s, i), code = w ? s.ptype[i] : "none", it = interpret(s, i, prof);
  const types = new Set([s.ptype[i], s.rule[i]].concat(s.mptype[i] ? [s.mptype[i]] : []));
  const agree = !w ? "" : types.size === 1 ? `<span class="agree ok">All 3 methods agree</span>` : `<span class="agree warn">Methods disagree: ${[...types].map(k => PT[k]).join(" / ")}</span>`;
  $("banner").innerHTML = `<div class="bigtype ${code}"><div class="lab">Surface precip type</div><div class="val">${w ? PT[code].toUpperCase() : "NONE"}</div></div>` +
    `<div class="why"><div class="head">${it.head}${agree}</div><ul>${it.why.map(x => `<li>${x}</li>`).join("")}</ul></div>`;
}

function sigAttr(s, k) {                                           // dot on the strip for hours with a winter-weather signal
  const g = winterSignals(s, k);
  return g.length ? ` data-sig="${g.some(x => x.level === "alert") ? "alert" : "watch"}"` : "";
}

function renderStrip() {
  const s = cur().series, N = S.times.length, times = dispTimes();
  const runs = [];                                                  // consecutive wet hours with the same type
  for (let k = 0; k < N; k++) {
    if (!wet(s, k)) continue;
    const last = runs[runs.length - 1];
    if (last && last.end === k - 1 && last.code === s.ptype[k]) { last.end = k; last.q += s.qpf[k] || 0; last.sn += s.snow_cobb[k] || 0; }
    else runs.push({ start: k, end: k, code: s.ptype[k], q: s.qpf[k] || 0, sn: s.snow_cobb[k] || 0 });
  }
  const span = r => { const a = times[r.start], b = new Date(times[r.end].getTime() + 3600000); return `${fDay(a)} ${fHour(a)}–${fHour(b)}`; };
  const one = r => `<b>${PT[r.code]}</b> ${span(r)} (${r.code === "SN" ? n1(r.sn, 1) + " in snow" : n1(r.q, 2) + " in liquid"})`;
  const sum = !runs.length ? "No precipitation in this forecast window." : runs.slice(0, 4).map(one).join("  ·  ") + (runs.length > 4 ? "  ·  …" : "");
  $("strip").innerHTML = `<div class="striptop"><p class="stripsum">${sum}</p><div class="stripleg">${["SN", "PL", "ZR", "RA"].map(k => `<span><span class="sw" style="background:var(--${k.toLowerCase()})"></span>${PT[k]}</span>`).join("")}<span><span class="sw" style="background:#2a2e34"></span>Dry</span></div></div><div class="cells">` +
    s.t2.map((_, k) => `<button class="${wet(s, k) ? s.ptype[k] : ""}${k === S.i ? " cur" : ""}" data-k="${k}"${sigAttr(s, k)} title="${fFull(times[k])}: ${wet(s, k) ? PT[s.ptype[k]] : "dry"}" aria-label="${fFull(times[k])}">${N <= 40 && wet(s, k) ? s.ptype[k] : ""}</button>`).join("") +
    `</div><div class="ticks">${times.map((d, k) => `<span>${k % 3 === 0 ? (d.getHours() === 0 ? DOW[d.getDay()] + " " : "") + fHour(d) : ""}</span>`).join("")}</div>`;
  $("strip").querySelectorAll(".cells button").forEach(b => b.onclick = () => { stop(); setHour(+b.dataset.k); });
}

/* ---- winter weather signals: what is favorable right now, each with a tooltip saying what it means, the current numbers and the rule of thumb */
const TIPS = [];
const tipAttr = html => { TIPS.push(html); return `data-tip="${TIPS.length - 1}" tabindex="0"`; };
const tip = (title, what, now, rule) => `<b class="t">${title}</b><p>${what}</p>` + (now ? `<p><span class="k">Now:</span> ${now}</p>` : "") + (rule ? `<p><span class="k">Rule of thumb:</span> ${rule}</p>` : "");
const KT_MPH = 1.15078;

function flashFreeze(s, i) {                                         // wet ground now (or just before), then a fast fall through 0 °C
  const N = s.t2.length; let past = 0;
  for (let k = Math.max(0, i - 6); k <= i; k++) past += s.qpf[k] || 0;
  if (past < 0.03 || s.t2[i] == null || s.t2[i] <= 1) return null;
  for (let k = i + 1; k <= Math.min(N - 1, i + 6); k++) if (s.t2[k] != null && s.t2[k] <= 0 && s.t2[i] - s.t2[k] >= 4) return { hrs: k - i, from: s.t2[i], to: s.t2[k], rain: past };
  return null;
}

function winterSignals(s, i, prof) {
  const out = [], w = wet(s, i), t2 = s.t2[i], tw = s.tw2[i], code = s.ptype[i];
  const add = (id, level, ic, title, val, html) => out.push({ id, level, ic, title, val, html });
  const depth = s.dgz_depth[i] || 0, sat = depth > 0 ? s.dgz_sat[i] / depth : 0, om = s.dgz_om[i];
  const snowy = w && s.f_sn[i] >= 40, qpf = s.qpf[i] || 0, sn = s.snow_cobb[i] || 0, slr = s.slr_cobb[i], g = s.gust[i];
  const cold = t2 != null && t2 <= 3;

  if (s.ssp && s.ssp[i] != null && s.ssp[i] >= 1 && tw != null && tw <= 2)
    add("ssp", s.ssp[i] >= 2 ? "alert" : "watch", "≋", "Snow squall setup", `SNSQ ${n1(s.ssp[i], 1)}`,
      tip("Snow squall setup", "Moist air, an unstable low-level layer and a strong wind line up for a short, intense burst of snow with sudden whiteout visibility, typically along or just ahead of a cold front.",
        `0–2 km mean RH ${n1(s.ssp_rh[i], 0)}%, θe change over 2 km ${n1(s.ssp_dte[i], 1)} K (negative is unstable), mean wind ${n1(s.ssp_wind[i], 1)} m/s, so the Snow Squall Parameter is ${n1(s.ssp[i], 1)}.`,
        "Values near or above 1 are used as the favorable level; no official cutoff is published with the formula (Banacos et al. 2014). It is very sensitive to the lapse rate: 1 K of θe change shifts it by about 25%. Squalls are narrow and brief, so a 3 km model can miss one or put it tens of miles off."));
  if (snowy && depth >= 800 && sat >= 0.7)
    add("dgz", om != null && om <= -10 ? "alert" : "watch", "❄", om != null && om <= -10 ? "Strong lift in snow growth zone" : "Efficient snow growth", `${ftk(depth)} ft deep`,
      tip("Snow growth zone", "The −12 to −18 °C layer is where ice crystals grow fastest into large dendrites. When it is deep, nearly saturated and has rising air, snow falls efficiently and heavily.",
        `${ftk(depth)} ft deep, ${Math.round(sat * 100)}% saturated, mean RH ${n1(s.dgz_rh[i], 0)}%, omega ${n1(om, 0)} µb/s (negative is rising air).`,
        "Deep (about 800 m or more), at least 70% saturated, with omega of −10 µb/s or stronger is the setup for banded, high-ratio snow."));
  if (snowy && sn >= 0.5)
    add("rate", sn >= 1 ? "alert" : "watch", "❄", sn >= 1 ? "Heavy snow rate" : "Moderate snow rate", `${n1(sn, 1)} in/h`,
      tip("Snowfall rate", "Hourly liquid precipitation multiplied by the Cobb snow-to-liquid ratio and the share of precipitation that is snow.",
        `${n1(qpf, 2)} in liquid × ${n1(slr, 0)}:1 ratio × ${s.f_sn[i]}% snow = ${n1(sn, 2)} in this hour.`,
        "1 in/h or more cuts visibility and makes roads hard to keep clear; 0.5 in/h is moderate. Model liquid amounts are the largest uncertainty."));
  if (snowy && slr >= 15 && sn >= 0.05)
    add("fluffy", "watch", "❄", "Light, fluffy snow", `${n1(slr, 0)}:1`,
      tip("High snow-to-liquid ratio", "Cold air and a well-placed snow growth zone give low-density flakes. Snow piles up faster than the liquid suggests, blows and drifts easily, and is light to shovel.",
        `Cobb ratio ${n1(slr, 0)}:1, Kuchera ${n1(s.slr_kuch[i], 0)}:1.`, "Average is about 10:1; 15:1 and up is fluffy."));
  if (snowy && slr != null && slr <= 9 && tw != null && tw >= -1.5 && qpf >= 0.05)
    add("wet", "watch", "❄", "Heavy, wet snow", `${n1(slr, 0)}:1`,
      tip("Heavy, wet snow", "Snow near 0 °C is dense and sticky. It clings to branches and wires, so damage to trees and power lines is more likely than the inches of snow alone suggest.",
        `Wet bulb ${T(tw)}, ratio ${n1(slr, 0)}:1, ${n1(qpf, 2)} in liquid this hour.`, "Ratio under about 9:1 with a surface wet bulb near freezing."));
  if (w && (code === "ZR" || s.f_zr[i] >= 30) && qpf >= 0.01)
    add("zr", "alert", "⚠", "Freezing rain risk", `${n1(qpf, 2)} in/h`,
      tip("Freezing rain", "Rain that freezes on contact with surfaces at or below 0 °C, coating trees, wires, bridges and roads in glaze. Elevated objects start to ice at 0 °C; roads at about −2 °C (NOAA JetStream).",
        `Surface ${T(t2)}, wet bulb ${T(tw)}, ${n1(qpf, 2)} in liquid this hour, freezing-rain share ${s.f_zr[i]}%.`,
        "Ice storm warnings are often issued for 0.25 in or more of ice. A cold layer under 500 m deep below a warm layer favors freezing rain (Haby); deeper favors sleet."));
  if (w && (code === "PL" || s.f_pl[i] >= 30))
    add("pl", "watch", "⚠", "Sleet", `${s.f_pl[i]}%`,
      tip("Sleet (ice pellets)", "Snow that melts in a warm layer aloft then refreezes in a deep enough cold layer near the ground. It bounces, piles up like sand and makes roads slick, with less tree and wire damage than freezing rain.",
        `Sleet share ${s.f_pl[i]}%, cold layer at the surface ${s.cold_depth[i] == null ? "none" : ftk(s.cold_depth[i]) + " ft"}, refreeze energy ${n1(s.re_sfc[i], 0)} J/kg.`, "Cold layer deeper than about 500 m under a warm nose favors sleet (Haby)."));
  if (w && s.f_ra[i] >= 15 && s.f_sn[i] + s.f_pl[i] + s.f_zr[i] >= 15)
    add("mix", "watch", "◐", "Mixed signal: rain and winter precip", `rain ${s.f_ra[i]}% / wintry ${s.f_sn[i] + s.f_pl[i] + s.f_zr[i]}%`,
      tip("Close to the rain–snow line", "The sounding is near the thresholds, so a degree or two of model error, a valley cold pool, or heavy precipitation cooling the column as it melts can flip the type.",
        `Surface ${T(t2)}, wet bulb ${T(tw)}; Bourgouin ${PT[code]}, rule of thumb ${PT[s.rule[i]]}, model flag ${s.mptype[i] ? PT[s.mptype[i]] : "none"}.`, "Treat the type as uncertain when the methods disagree or the surface wet bulb is within about 1 °C of freezing."));
  if (w && cold && s.cape[i] != null && (s.cape[i] >= 50 || (s.thetae_d[i] > 0 && s.lapse75[i] >= 7)))
    add("conv", s.cape[i] >= 100 ? "alert" : "watch", "⚡", s.cape[i] >= 100 ? "Thundersnow possible" : "Elevated instability: snow bursts", `${n1(s.cape[i], 0)} J/kg`,
      tip("Elevated instability", "Unstable air above the cold surface layer can produce embedded convection: heavy bursts of snow, enhanced banding and sometimes thundersnow. In the Banacos snow squall study, the presence of even small CAPE best separated squalls from non-squalls.",
        `Elevated CAPE ${n1(s.cape[i], 0)} J/kg, θe 700 minus 500 hPa ${n1(s.thetae_d[i], 1)} K (positive is unstable), 700–500 hPa lapse rate ${n1(s.lapse75[i], 1)} °C/km.`,
        "CAPE of 50 J/kg or more, or a 700–500 hPa lapse rate of 7 °C/km or more with θe falling with height."));
  const fgr = fgRead(s, i);
  const fgRh = fgr && prof ? interpP(prof, "rh", fgr.p) : null;
  if (w && fgr && fgr.v >= 3 && tw != null && tw <= 2 && fgRh != null && fgRh >= 80)
    add("fg", fgr.v >= 8 ? "alert" : "watch", "≈", fgr.v >= 8 ? "Strong frontogenesis: banded snow" : "Frontogenesis: banding possible", `+${n1(fgr.v, 1)} at ${fgr.p} hPa`,
      tip("Frontogenesis", "The temperature gradient is tightening, which forces rising air on the warm side of the front. That lift can focus a narrow band of heavier snow, often 10–50 miles wide, with lighter snow on either side.",
        `Strongest frontogenesis +${n1(fgr.v, 1)} K per 100 km per 3 h at ${fgr.p} hPa (850 hPa ${n1(s.fg850[i], 1)}, 700 hPa ${n1(s.fg700[i], 1)}), where the air is ${Math.round(fgRh)}% relative humidity.`, "Shown only when the surface wet bulb is 2 °C or colder and the air at that level is at least 80% saturated. " + FG_RULE));
  const ff = flashFreeze(s, i);
  if (ff)
    add("ff", "alert", "⚠", "Flash freeze", `${T(ff.from)} → ${T(ff.to)} in ${ff.hrs} h`,
      tip("Flash freeze", "Temperature drops through 0 °C soon after wet weather, so standing water and wet roads can ice over quickly with little warning.",
        `Surface falls from ${T(ff.from)} to ${T(ff.to)} within ${ff.hrs} h, with ${n1(ff.rain, 2)} in of liquid in the last 6 h.`,
        "Flagged when at least 0.03 in fell in the last 6 h and the surface drops 4 °C (7 °F) or more to 0 °C or below within 6 h."));
  if (snowy && g != null && g >= 25)
    add("blow", g >= 30 ? "alert" : "watch", "≈", "Blowing snow, low visibility", `gust ${n1(g, 0)} kt (${n1(g * KT_MPH, 0)} mph)`,
      tip("Blowing snow", "Strong wind lifts falling and fallen snow, cutting visibility and drifting snow across roads.",
        `Sustained ${n1(s.wspd[i], 0)} kt, gusts ${n1(g, 0)} kt (${n1(g * KT_MPH, 0)} mph).`,
        "Blizzard conditions need sustained wind or frequent gusts of 35 mph (30 kt) or more with visibility under ¼ mile for 3 hours (NWS). Model gusts are a rough guide."));
  return out.sort((a, b) => (b.level === "alert") - (a.level === "alert"));
}

function renderSignals(list) {
  $("signals").innerHTML = list.length
    ? list.map(g => `<button type="button" class="sig ${g.level}" ${tipAttr(g.html)}><span class="ic" aria-hidden="true">${g.ic}</span>${g.title}<span class="sv">${g.val}</span></button>`).join("")
    : `<span class="none">No winter-weather signals this hour. Hover or tap any label below for what it means.</span>`;
}

function wireTips() {
  const box = document.createElement("div");
  box.id = "tip2"; box.hidden = true; box.setAttribute("role", "tooltip"); document.body.appendChild(box);
  let pinned = null;
  const target = e => e.target.closest && e.target.closest("[data-tip]");
  const show = el => {
    box.innerHTML = TIPS[+el.dataset.tip] || ""; box.hidden = false;
    const r = el.getBoundingClientRect(), bw = box.offsetWidth, bh = box.offsetHeight;
    let y = r.bottom + 6; if (y + bh > innerHeight - 8) y = Math.max(8, r.top - bh - 6);
    box.style.left = Math.min(Math.max(8, r.left), innerWidth - bw - 8) + "px"; box.style.top = y + "px";
  };
  document.addEventListener("mouseover", e => { const el = target(e); if (el) show(el); });
  document.addEventListener("mouseout", e => { if (target(e)) { box.hidden = true; pinned = null; } });
  document.addEventListener("focusin", e => { const el = target(e); if (el) show(el); });
  document.addEventListener("focusout", () => { box.hidden = true; });
  document.addEventListener("click", e => {                         // touch: tap to show, tap again to hide
    const el = target(e);
    if (!el) { box.hidden = true; pinned = null; return; }
    if (pinned === el && !box.hidden) { box.hidden = true; pinned = null; } else { show(el); pinned = el; }
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") box.hidden = true; });
}

/* ---- level inspector: the docked readout for the Skew-T cursor (hover or hodograph hover), a pinned level (click, drag, arrow keys) or the surface.
   It has a fixed size so nothing moves while the cursor does. Long explanations sit behind the chips (same tooltip as the signal chips). */
let ITIP = {};
function registerInspectorTips() {                                    // called after TIPS is reset, so the chip tooltip indexes stay valid for the whole render
  ITIP = {
    cold: tipAttr(tip("Below freezing", "Air at this level is at or below 0 °C, so falling snow and ice crystals survive.", null, "Below 0 °C at every level from cloud to ground means snow.")),
    warm: tipAttr(tip("Above freezing", "Air and wet bulb are both above 0 °C at this level, so snow melts here.", null, "A layer like this aloft, over a sub-freezing surface layer, is what makes sleet or freezing rain.")),
    mixed: tipAttr(tip("Above freezing, wet bulb at or below 0 °C", "The air is warmer than 0 °C but the wet bulb is not. Falling snow cools the air toward its wet bulb, so it may survive or melt only partly.", null, "The wet bulb is a better guide to precipitation type than the air temperature.")),
    lapse: tipAttr(tip("Lapse rate", "How fast the temperature falls with height around this level. Steeper than about 6.5 °C/km is steeper than a moist adiabat, so saturated rising air keeps rising.", null, "Over 9.8 °C/km is absolutely unstable; under 2 °C/km is very stable or an inversion.")),
    dgz: tipAttr(tip("Snow growth zone", "The −12 to −18 °C layer where ice crystals grow fastest. This says whether the level is inside the zone, or how far below or above it.", null, "Deep, nearly saturated and with rising air is best.")),
    adv: tipAttr(tip("Inferred temperature advection", "Estimated from how the wind turns with height (thermal wind). Wind that veers (turns clockwise) with height means warm air is being carried in; wind that backs means cold air.", null, "It assumes near-geostrophic flow, so treat it as a guide. The strip beside the Skew-T shows it for every level.")),
  };
}
const LINK = { sk: null, ho: null, info: null, kind: "sfc" };
const hlen = m => S.units === "C" ? (m / 1000).toFixed(1) + " km" : ftk(m) + " ft";   // heights follow the unit choice: feet with °F, km with °C
const fw = uv => !uv ? "–" : `${String(Math.round(windDir(uv[0], uv[1])) % 360).padStart(3, "0")}/${Math.round(windSpd(uv[0], uv[1]))}`;
const kv = (a, b, tp, cls) => `<div class="kv${cls ? " " + cls : ""}"><span ${tp ? tipAttr(tp) : ""}>${a}</span><b>${b}</b></div>`;
const ph = (txt, extra) => `<div class="ph">${txt}${extra ? `<span class="phx">${extra}</span>` : ""}</div>`;

function onLevel(info, kind) {                                         // one level drives every panel: inspector, hodograph marker, level table
  LINK.info = info; LINK.kind = kind;
  renderInspector(info, kind);
  if (LINK.ho) LINK.ho.mark(kind === "sfc" ? null : info.p, kind === "pin");
  const hc = $("hcur");
  if (hc) { const r = info.rows[0]; hc.innerHTML = kind === "sfc" ? `<span>Hover or click the hodograph or Skew-T to read a level</span>` : `<span class="hk">${kind === "pin" ? "Pinned" : "Cursor"}</span> <b>${Math.round(info.p)} hPa</b> · ${info.aglFt == null ? "" : hlen(info.aglFt / FT)} · <b>${r.dir == null ? "–" : String(Math.round(r.dir) % 360).padStart(3, "0") + "/" + Math.round(r.spd)} kt</b>`; }
  document.querySelectorAll("#levels .lv-row").forEach(r => r.classList.toggle("on", kind !== "sfc" && Math.abs(+r.dataset.p - info.p) < 9));
}
function renderInspector(info, kind) {
  const el = $("inspector"); if (!el) return;
  const cmp = S.view === "compare", r0 = info.rows[0];
  const fmtF = (v, d = 0) => v == null || !isFinite(v) ? "–" : v.toFixed(d);
  const lead = { hover: "Cursor", pin: "Pinned", sfc: "Surface" }[kind];
  const hint = { hover: "click to pin · drag to move", pin: "click the line to release · ↑↓ to move", sfc: "hover or click the profile or hodograph" }[kind];
  const rise = om => om == null ? "" : om < -2 ? "rising" : om > 2 ? "sinking" : "steady";
  const wind = r => r.dir == null ? "–" : `${fmtF(r.dir)}° ${fmtF(r.spd)} kt`;
  const cell = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  let body;
  if (cmp) {
    body = info.rows.map(r => `<div class="icr"><span class="sw" style="background:${r.color}"></span><b>${r.label}</b><span>T ${T(r.t, 1)}</span><span>Td ${T(r.td, 1)}</span><span>Tw ${T(r.tw, 1)}</span></div>`).join("") +
      `<div class="ig ig3">${cell("RH", fmtF(r0.rh) + "%")}${cell("ω µb/s", `${fmtF(r0.om)} ${rise(r0.om)}`)}${cell("Wind", wind(r0))}</div>`;
  } else {
    body = `<div class="ig ig3">${cell("T", T(r0.t, 1))}${cell("Td", T(r0.td, 1))}${cell("Tw", T(r0.tw, 1))}</div>` +
      `<div class="ig ig3">${cell("RH", fmtF(r0.rh) + "%")}${cell("ω µb/s", `${fmtF(r0.om)} ${rise(r0.om)}`)}${cell("Wind", wind(r0))}</div>`;
  }
  const chips = [];
  if (r0.t != null) {
    const warm = r0.t > 0, wb = r0.tw != null && r0.tw > 0;
    chips.push(!warm ? ["cold", "Below 0 °C", ITIP.cold] : wb ? ["warm", "Above 0 °C, snow melts", ITIP.warm] : ["mixed", "Above 0 °C, wet bulb ≤ 0 °C", ITIP.mixed]);
  }
  if (info.lapse != null) {
    const lr = info.lapse, cat = lr > 9.8 ? "absolutely unstable" : lr > 6.5 ? "conditionally unstable" : lr < 2 ? "very stable" : "stable";
    chips.push([lr > 6.5 ? "warn" : "", `${lr.toFixed(1)} °C/km, ${cat}`, ITIP.lapse]);
  }
  chips.push(info.dgz === "inside" ? ["good", "Inside snow growth zone", ITIP.dgz]
    : info.dgz === "none" ? ["", "No snow growth zone", ITIP.dgz]
    : ["", `${Math.round(info.dgzFt / 100) * 100 > 0 ? (Math.round(info.dgzFt / 100) * 100).toLocaleString("en-US") : "<100"} ft ${info.dgz} snow growth zone`, ITIP.dgz]);
  if (info.adv != null) {
    const a = info.adv, v = S.units === "F" ? a * 1.8 : a, u = S.units === "F" ? "°F/h" : "°C/h";
    chips.push(Math.abs(a) < 0.2 ? ["", "Little temperature advection", ITIP.adv] : a > 0 ? ["warm", `Warm advection +${v.toFixed(1)} ${u} (veering)`, ITIP.adv] : ["cold", `Cold advection ${v.toFixed(1)} ${u} (backing)`, ITIP.adv]);
  }
  el.className = "sp-box sp-insp" + (cmp ? " cmp" : "") + " k-" + kind;
  el.innerHTML = `<div class="ih"><span class="ik">${lead}</span><b>${Math.round(info.p)} hPa</b><span>${info.aglFt == null ? "" : Math.round(info.aglFt).toLocaleString("en-US") + " ft AGL"}</span><span class="ihint">${hint}</span></div>` +
    body + `<div class="ichips">${chips.map(c => `<span class="ichip ${c[0]}" ${c[2]}>${c[1]}</span>`).join("")}</div>`;
}

/* ---- panels around the Skew-T, in the manner of SHARPpy's screen */
function renderTitle(i) {
  const st = S.st, t = disp(S.times[i]);
  const mod = S.view === "compare" ? "HRRR · RRFS · Blend" : S.view === "blend" ? `Blend (${$("wlabel").textContent})` : S.view.toUpperCase();
  const leg = S.view === "compare"
    ? seriesFor(i).map(s => `<span><i style="border-color:${s.color}"></i>${s.label}</span>`).join("") + `<span><i class="dash" style="border-color:var(--ink)"></i>Dew point</span>`
    : `<span><i style="border-color:var(--t)"></i>T</span><span><i style="border-color:var(--td)"></i>Td</span><span><i style="border-color:var(--tw)"></i>Tw</span><span><span class="sw" style="background:var(--warm);opacity:.5"></span>above 0 °C</span><span><span class="sw" style="background:var(--dgz);opacity:.6"></span>snow growth zone</span><span>ω <span class="sw" style="background:var(--omega)"></span>rising <span class="sw" style="background:var(--sink)"></span>sinking</span>`;
  $("sptitle").innerHTML = `<span class="tt"><b>${mod}</b> · ${st.id} ${st.name} · VALID <b>${fFull(t)}</b> · ${Math.abs(st.lat).toFixed(2)}°${st.lat >= 0 ? "N" : "S"} ${Math.abs(st.lon).toFixed(2)}°${st.lon >= 0 ? "E" : "W"}</span><span class="legend">${leg}</span>`;
}

function renderHodoSide(i, ser, calc) {
  const w = wet(ser, i), code = w ? ser.ptype[i] : "none";
  const types = new Set([ser.ptype[i], ser.rule[i]].concat(ser.mptype[i] ? [ser.mptype[i]] : []));
  const agree = !w ? "no precipitation this hour" : types.size === 1 ? "all 3 methods agree" : "methods disagree: " + [...types].map(k => PT[k]).join(" / ");
  const sh = calc.sh, mw = calc.mw, bk = calc.bunk;
  const row = (lab, col, key) => `<tr><td><i style="background:${col}"></i>${lab}</td><td>${fw(mw[key])}</td><td>${sh[key] ? Math.round(sh[key].mag) : "–"}</td></tr>`;
  $("hodoside").innerHTML =
    `<div class="haz ${code}"><div class="hz-k">Psbl Haz. Type</div><div class="hz-v">${w ? PT[code].toUpperCase() : "NONE"}</div><div class="hz-s">${agree}</div></div>` +
    `<table class="kt"><tr><th>Layer</th><th>Mean wind</th><th>Shear kt</th></tr>${row("0–1 km", HODO_BANDS[0][2], "l01")}${row("0–3 km", HODO_BANDS[1][2], "l03")}${row("0–6 km", HODO_BANDS[2][2], "l06")}</table>` +
    (bk ? kv("0–6 km mean wind", fw(bk.mw) + " kt", tip("Mean wind", "Height-weighted mean wind from the ground to 6 km. Printed as direction the wind blows from / speed in knots.", null, null)) +
      kv("Bunkers right / left", `${fw(bk.rm)} / ${fw(bk.lm)} kt`, tip("Bunkers storm motion", "Estimated motion of a right- or left-moving supercell from the 0–6 km mean wind and shear. It is a convective idea and matters little for snow; it is shown to match the usual hodograph layout.", null, null)) : "") +
    `<div class="hcur" id="hcur"></div>`;
}

function renderLevels(prof) {
  const ps = prof.p[0], z0 = prof.z[0];
  const lv = [{ p: ps, lab: "SFC" }].concat([925, 850, 800, 700, 600, 500, 400, 300].filter(p => p < ps - 6).map(p => ({ p, lab: String(p) })));
  const num = (c, d = 0) => c == null ? "–" : Tn(c).toFixed(d);
  const unit = S.units === "F" ? "°F" : "°C";
  let h = ph("Levels", "click a row to pin") + `<div class="lv-head"><span>LVL</span><span>${S.units === "C" ? "km" : "kft"}</span><span>T</span><span>Td</span><span>Tw</span><span>RH</span><span>ω</span><span>WIND</span></div>`;
  lv.forEach(l => {
    const z = interpP(prof, "z", l.p), [u, v] = uv2(prof, l.p), rh = interpP(prof, "rh", l.p), om = interpP(prof, "om", l.p);
    h += `<button type="button" class="lv-row" data-p="${l.p}"><span>${l.lab}</span><span>${z == null ? "–" : S.units === "C" ? ((z - z0) / 1000).toFixed(2) : ((z - z0) * FT / 1000).toFixed(1)}</span>` +
      `<span class="t">${num(interpP(prof, "t", l.p))}</span><span class="d">${num(interpP(prof, "td", l.p))}</span><span class="w">${num(interpP(prof, "tw", l.p))}</span><span>${rh == null ? "–" : Math.round(rh)}</span><span class="${om != null && om <= -5 ? "up" : ""}">${om == null ? "–" : Math.round(om)}</span><span>${fw(u == null ? null : [u, v])}</span></button>`;
  });
  h += `<div class="lv-note">${unit} · height AGL · ω µb/s (− rising) · wind dir/kt</div>`;
  const box = $("levels"); box.innerHTML = h;
  box.querySelectorAll(".lv-row").forEach(r => {
    const p = +r.dataset.p;
    r.onmouseenter = () => LINK.sk && LINK.sk.hover(p);
    r.onmouseleave = () => LINK.sk && LINK.sk.hover(null);
    r.onclick = () => { if (!LINK.sk) return; const c = LINK.sk.pinned(); LINK.sk.pin(c != null && Math.abs(c - p) < 4 ? null : p); };
  });
}

function renderKin(prof, calc, ser, i) {
  const lr = v => v == null ? "–" : n1(v, 1) + " °C/km";
  const lrTip = (t, w) => tip(t, w, null, "Over 9.8 °C/km is absolutely unstable; about 6.5 °C/km or more is steeper than a moist adiabat. Under 2 °C/km is very stable.");
  const sh = k => calc.sh[k] ? `${Math.round(calc.sh[k].mag)} kt` : "–";
  const shTip = tip("Bulk wind shear", "Length of the wind-difference vector between the ground and the top of the layer.", null, "Strong low-level shear with lift can organize snow bands; 0–6 km values over about 30 kt are strong in winter.");
  $("kin").innerHTML = ph("Lapse rates · winds") +
    kv("SFC–3 km LR", lr(calc.lr.sfc3), lrTip("Surface to 3 km lapse rate", "Temperature drop per km from the ground to 3 km above it.")) +
    kv("3–6 km LR", lr(calc.lr.l36), lrTip("3 to 6 km lapse rate", "Temperature drop per km between 3 and 6 km above the ground.")) +
    kv("850–500 hPa LR", lr(calc.lr.l850_500), lrTip("850 to 500 hPa lapse rate", "Temperature drop per km between 850 and 500 hPa.")) +
    kv("700–500 hPa LR", lr(calc.lr.l700_500), lrTip("700 to 500 hPa lapse rate", "Mid-level lapse rate; 7 °C/km or more is steep for winter and favors convective snow.")) +
    kv("Precipitable water", `${n1(ser.pwat[i], 2)} in`, tip("Precipitable water", "Water in the whole column if it all condensed.", null, null)) +
    kv("0–2 km mean RH", ser.ssp_rh && ser.ssp_rh[i] != null ? `${n1(ser.ssp_rh[i], 0)}%` : "–", tip("0–2 km relative humidity", "Moisture in the lowest 2 km above ground.", null, "Snow squalls like 60–75% or more.")) +
    kv("SFC–1 km shear", sh("l01"), shTip) + kv("SFC–3 km shear", sh("l03"), shTip) + kv("SFC–6 km shear", sh("l06"), shTip) +
    kv("Low-level jet", ser.llj[i] == null ? "–" : `${n1(ser.llj[i], 0)} kt @ ${hlen(ser.llj_agl[i] / FT)}`, tip("Low-level jet", "The strongest wind below 700 hPa. It feeds moisture and warm air into a system.", null, null));
}

function renderPtypePanel(prof, ser, i) {
  const s = ser, w = wet(s, i), fz = freezingLevelAgl(prof);
  const fr = [["sn", s.f_sn[i]], ["pl", s.f_pl[i]], ["zr", s.f_zr[i]], ["ra", s.f_ra[i]]];
  const chip = code => `<span class="chip ${w && code ? code : "none"}">${w && code ? PT[code] : "Dry"}</span>`;
  const me = (s.me_sfc[i] || 0) + (s.me_elev[i] || 0);
  $("ptype").innerHTML = ph("Precip type · snow") +
    `<div class="pbar" style="opacity:${w ? 1 : .35}">${fr.map(([k, v]) => v > 0 ? `<i class="${k}" style="width:${v}%">${v >= 14 ? PT[k.toUpperCase()] + " " + v + "%" : ""}</i>` : "").join("")}</div>` +
    `<div class="verdict"><span ${tipAttr(tip("Three type methods", "Bourgouin: revised energy method on the wet-bulb profile (Birk et al. 2021). Rule: Haby cold-layer depth rules. Model: the model's own categorical precipitation type.", null, "When all three agree, confidence is higher."))}>Bourgouin</span>${chip(s.ptype[i])} Rule ${chip(s.rule[i])} Model ${chip(s.mptype[i])}</div>` +
    kv("Sfc T / Td / Tw", `${T(s.t2[i])} / ${T(s.td2[i])} / ${T(s.tw2[i])}`, tip("Surface temperature, dew point, wet bulb", "The wet bulb is the temperature falling precipitation cools toward as it evaporates. It is the better guide to type than air temperature.", null, "A surface wet bulb at or below 0 °C favors snow even with air a degree or two above freezing; freezing rain needs sub-freezing surfaces.")) +
    kv("Liquid / refl.", `${n1(s.qpf[i], 2)} in/h · ${s.refc[i] == null ? "–" : s.refc[i] + " dBZ"}`, tip("Precipitation this hour", "Model liquid-equivalent precipitation for the hour and composite radar reflectivity.", null, "Reflectivity under about 10 dBZ and no liquid is treated as dry.")) +
    kv("Freezing level", fz == null ? "none" : hlen(fz), tip("Freezing level", "Height above ground where the air temperature crosses 0 °C.", null, null)) +
    kv("Wet-bulb zero", s.wbz[i] == null ? "none (Tw > 0)" : hlen(s.wbz[i]), tip("Wet-bulb zero height", "Height above ground where the wet bulb falls to 0 °C.", null, "None means the wet bulb is above freezing everywhere, so snow cannot survive.")) +
    kv("Warm nose", s.nose_t[i] == null ? "none" : `${T(s.nose_t[i], 1)}, ${hlen(s.nose_d[i])}`, tip("Warm nose", "A layer above 0 °C aloft with sub-freezing air below it. It melts snow that falls through it.", null, "The warmer and deeper it is, the more completely snow melts."), s.nose_t[i] != null && w && s.nose_t[i] > 0 ? "watch" : "") +
    kv("Cold sfc layer", s.cold_depth[i] == null ? "whole column" : hlen(s.cold_depth[i]), tip("Cold layer at the surface", "Depth of sub-freezing air at the ground beneath a warm nose.", null, "Under about 500 m (1,640 ft): freezing rain. Deeper: sleet (Haby)."), s.cold_depth[i] > 0 && s.cold_depth[i] < 500 && s.nose_t[i] != null && w ? "alert" : "") +
    kv("Melt / refreeze E", `${n1(me, 0)} / ${n1(s.re_sfc[i], 0)} J/kg`, tip("Melt and refreeze energy", "Energy in the profile that melts snow (warm nose) or refreezes it near the ground (Birk et al. 2021).", null, "Snow usually survives with melt energy under 9.4 J/kg and almost never above 25.3 J/kg.")) +
    kv("Snow ratio", s.f_sn[i] < 5 ? "not snow" : `${n1(s.slr_cobb[i], 0)}:1 Cobb`, tip("Snow-to-liquid ratio", "Inches of snow per inch of liquid by the Cobb layer method. Kuchera and Wakefield ratios are under All winter parameters.", null, "About 10:1 is average; 15:1 and up is fluffy; under 9:1 is wet snow.")) +
    kv("Snow hr / total", `${n1(s.snow_cobb[i], 2)} / ${n1(cumul(s, "snow_cobb")[i], 1)} in`, tip("Snow this hour and so far", "Cobb-ratio snowfall for the hour, and the running total from the start of this forecast window.", null, null));
}

function blockLines(bl, label) {                                       // warm and cold layers of a profile as short text lines
  if (!bl.some(b => b.warm)) return [`No layer above 0 °C`];
  const rng = b => `${Math.round(b.pb)}–${Math.round(b.pt)} hPa`, out = [];
  const el = bl.map((b, k) => Object.assign({ k }, b)).filter(b => b.warm && b.k > 0).sort((a, b) => b.depth - a.depth)[0];
  if (el) {
    out.push(`${label === "T" ? "Melt lyr" : "Warm lyr"} ${rng(el)} · ${hlen(el.depth)}`);
    const below = bl[el.k - 1]; if (below) out.push(`${label === "T" ? "Frz lyr" : "Cold lyr"} ${rng(below)} · ${hlen(below.depth)}`);
  } else out.push(`Warm sfc lyr ${rng(bl[0])} · ${hlen(bl[0].depth)}`);
  return out;
}
function renderWinter(prof, calc, ser, i) {
  const w = wet(ser, i), code = w ? ser.ptype[i] : "none", ds = dgzStats(prof), z0 = prof.z[0];
  const word = dgzStatus(ds).split(":")[0];
  const q = { Excellent: "good", Good: "good", Fair: "watch", Marginal: "watch", Poor: "alert" }[word] || "alert";
  const ct = ser.cldtop[i], phase = !w ? "No precipitation layers found" : ct == null ? "Unknown" : ct >= -4 ? "Liquid (warm cloud top)" : ct >= -12 ? "Mixed or uncertain" : "Ice (snow crystals)";
  const cell = (a, b, tp) => `<div class="kv"><span ${tp ? tipAttr(tp) : ""}>${a}</span><b>${b}</b></div>`;
  const dgz = ds
    ? cell("Layer depth", `${hlen(ds.depth)} <small>(${Math.round((z0 + ds.zb) * FT).toLocaleString("en-US")}–${Math.round((z0 + ds.zt + 50) * FT).toLocaleString("en-US")} ft MSL)</small>`, tip("Snow growth zone depth", "Thickness of the −12 to −18 °C layer, with its height above sea level.", null, "Deep (about 800 m or more), nearly saturated and with rising air is best.")) +
      `<div class="kv2">${cell("Mean RH", `${n1(ds.rh, 0)}%`)}${cell("Saturated", `${ds.sat}%`, tip("Share of the zone that is saturated", "Fraction of the zone with relative humidity of 90% or more.", null, "70% or more is good for efficient growth."))}</div>` +
      `<div class="kv2">${cell("Mean ω", ds.om == null ? "–" : `${n1(ds.om, 1)} µb/s`, tip("Lift in the zone", "Negative is rising air, which makes snow.", null, "−10 µb/s or stronger means strong lift."))}${cell("Mean T", T(ds.t, 1))}</div>`
    : `<div class="kv"><span>No layer between −12 and −18 °C</span><b></b></div>`;
  $("winter").innerHTML =
    `<div class="w-dgz ${q}" ${tipAttr(tip("Snow growth zone", "The −12 to −18 °C layer where ice crystals grow fastest. The rating combines depth, saturation and lift.", dgzStatus(ds), "Deep, nearly saturated and with rising air is best."))}>*** SNOW GROWTH ZONE (−12 to −18 °C) *** <b>${ds ? word.toUpperCase() : "NONE"}</b></div>` + dgz +
    cell("Initial phase", phase, tip("Initial phase", "A guess at the phase where precipitation starts, from the cloud-top temperature (Stewart and King).", ct == null ? null : `Cloud top ${T(ct)}`, "Warmer than about −4 °C almost never has ice; most clouds colder than −12 °C do.")) +
    `<div class="w-cols"><div>${ph("Temperature profile")}${blockLines(calc.tBlocks, "T").map(x => `<div class="kv"><span>${x}</span></div>`).join("")}${cell("P / N energy", `${n1((ser.me_sfc[i] || 0) + (ser.me_elev[i] || 0), 1)} / ${n1(ser.re_sfc[i], 1)} J/kg`, tip("Melt and refreeze energy", "Positive area (melting) and negative area (refreezing) of the wet-bulb profile, in J/kg (Birk et al. 2021).", null, "Snow usually survives with melt energy under 9.4 J/kg."))}</div>` +
    `<div>${ph("Wet-bulb profile")}${blockLines(calc.twBlocks, "Tw").map(x => `<div class="kv"><span>${x}</span></div>`).join("")}${cell("Warm-layer mean Tw", ser.warm_tw[i] == null ? "–" : T(ser.warm_tw[i], 1), tip("Stewart and King warm-layer wet bulb", "The mean wet bulb of the warm layer sets how far snow melts.", null, "Under 1 °C: partial melt and refreeze; 1–3 °C: partial melting, usually sleet; over 3–4 °C: melts completely."))}</div></div>` +
    `<div class="w-best ${code}">*** BEST GUESS PRECIP TYPE *** <b>${w ? PT[code].toUpperCase() : "NONE"}</b></div>`;
}

/* ---- scale the fixed-size screen to the window: it fits the width and, where there is room, the height; narrow windows stack the panels instead */
const SHARP_W = 1560, SHARP_H = 844;
function fitSharp() {
  const wrap = $("sharpwrap"), el = $("sharp"); if (!wrap || !el || wrap.closest(".tabpane").hidden) return;
  const avail = wrap.parentElement.clientWidth;
  if (avail < 1000) { wrap.classList.add("stack"); wrap.style.cssText = ""; el.style.transform = ""; return; }
  wrap.classList.remove("stack");
  const docTop = wrap.getBoundingClientRect().top + (window.scrollY || 0), kw = avail / SHARP_W, kh = (window.innerHeight - docTop - 10) / SHARP_H;
  const k = Math.min(1.6, Math.max(Math.min(kw, kh), Math.min(kw, 0.8)));
  el.style.transform = `scale(${k})`; wrap.style.width = Math.floor(SHARP_W * k) + "px"; wrap.style.height = Math.ceil(SHARP_H * k) + "px";
}

function renderSounding() {
  const i = S.i, series = seriesFor(i), compare = S.view === "compare";
  const prof0 = series[0].prof, ser = cur().series, marks = [], calc = sharpCalc(prof0);
  const fzl = freezingLevelAgl(prof0);
  if (fzl != null) marks.push({ p: pAtAgl(prof0, fzl), label: `FRZ ${hlen(fzl)}`, color: cssVar("--freeze"), line: true });
  if (ser.wbz[i] != null && wet(ser, i)) marks.push({ p: pAtAgl(prof0, ser.wbz[i]), label: `WBZ ${hlen(ser.wbz[i])}`, color: cssVar("--tw"), line: true });
  const dg = dgzInfo(prof0);
  if (dg) { marks.push({ p: dg.pt, label: `DGZ ${hlen(dg.zt + 50)}`, color: cssVar("--dgzline") }); marks.push({ p: dg.pb, label: `DGZ ${hlen(dg.zb)}`, color: cssVar("--dgzline") }); }
  TIPS.length = 0; registerInspectorTips();
  const sigs = winterSignals(ser, i, prof0);
  renderBanner(i, prof0); renderSignals(sigs); renderStrip(); renderTitle(i);
  renderWDiag(i, prof0); renderSide(i, prof0, ser);
  renderHodoSide(i, ser, calc); renderLevels(prof0); renderKin(prof0, calc, ser, i); renderPtypePanel(prof0, ser, i); renderWinter(prof0, calc, ser, i);
  LINK.ho = drawHodograph($("hodo"), prof0, { onHover: p => LINK.sk && LINK.sk.hover(p), onPick: p => LINK.sk && LINK.sk.pin(p) });
  LINK.sk = drawSkewT($("skewt"), series, { mode: compare ? "compare" : "single", T: c => T(c, 1), hunit: S.units === "C" ? "km" : "ft", marks, grid: S.grid, tint: S.tint, pin: S.pin, onPin: p => { S.pin = p; }, onLevel });
  fitSharp();
  renderDiag(i);
  renderChecklist(i);
}


/* ---- the winter diagnostics board under the Skew-T */
function renderWDiag(i, prof) {
  const s = cur().series, w = wet(s, i), fz = freezingLevelAgl(prof);
  const fr = [["sn", s.f_sn[i]], ["pl", s.f_pl[i]], ["zr", s.f_zr[i]], ["ra", s.f_ra[i]]];
  const row = (label, value, tipHtml, flag) => `<div class="wrow${flag ? " f-" + flag : ""}"><span ${tipHtml ? tipAttr(tipHtml) : ""}>${label}</span><b>${value}${flag ? `<i class="dot ${flag}" aria-label="favorable for winter weather"></i>` : ""}</b></div>`;
  const chip = code => `<span class="chip ${w && code ? code : "none"}">${w && code ? PT[code] : "Dry"}</span>`;
  const me = (s.me_sfc[i] || 0) + (s.me_elev[i] || 0), dgSat = s.dgz_depth[i] > 0 ? Math.round(100 * s.dgz_sat[i] / s.dgz_depth[i]) : null;
  const hasSsp = s.ssp && s.ssp[i] != null, sspCold = hasSsp && s.tw2[i] != null && s.tw2[i] <= 2;

  const sec1 = `<div class="wsec"><h3>Surface and Precip Type</h3>` +
    `<div class="pbar" style="opacity:${w ? 1 : .35}">${fr.map(([k, v]) => v > 0 ? `<i class="${k}" style="width:${v}%">${v >= 14 ? PT[k.toUpperCase()] + " " + v + "%" : ""}</i>` : "").join("")}</div>` +
    `<div class="verdict"><span ${tipAttr(tip("Three type methods", "Bourgouin: revised energy method on the wet-bulb profile (Birk et al. 2021). Rule of thumb: Haby cold-layer depth rules. Model flag: the model's own categorical precipitation type.", null, "When all three agree, confidence is higher."))}>Bourgouin</span>${chip(s.ptype[i])} Rule ${chip(s.rule[i])} Model ${chip(s.mptype[i])}</div>` +
    row("Surface T / Td / Tw", `${T(s.t2[i])} / ${T(s.td2[i])} / ${T(s.tw2[i])}`, tip("Surface temperature, dew point, wet bulb", "The wet bulb is the temperature falling precipitation cools toward as it evaporates. It is the better guide to type than air temperature.", null, "A surface wet bulb at or below 0 °C favors snow even with air a degree or two above freezing; freezing rain needs sub-freezing surfaces.")) +
    row("Wind / gust", `${n1(s.wspd[i], 0)} / ${s.gust[i] == null ? "–" : n1(s.gust[i], 0)} kt`, null) +
    row("Liquid / reflectivity", `${n1(s.qpf[i], 2)} in/h · ${s.refc[i] == null ? "–" : s.refc[i] + " dBZ"}`, tip("Precipitation this hour", "Model liquid-equivalent precipitation for the hour and composite radar reflectivity. Type and snow numbers are only meaningful when precipitation is falling.", null, "Reflectivity under about 10 dBZ and no liquid is treated as dry.")) + `</div>`;

  const sec2 = `<div class="wsec"><h3>Melting and Freezing</h3>` +
    row("Freezing level", fz == null ? "none above ground" : `${ftk(fz)} ft AGL`, tip("Freezing level", "Height above ground where the air temperature crosses 0 °C. Snow falling through air above 0 °C begins to melt.", null, null)) +
    row("Wet-bulb zero", s.wbz[i] == null ? "none (Tw > 0 °C)" : `${ftk(s.wbz[i])} ft AGL${s.wbz_hi[i] != null && Math.abs(s.wbz_hi[i] - s.wbz[i]) > 30 ? ` / ${ftk(s.wbz_hi[i])}` : ""}`, tip("Wet-bulb zero height", "Height above ground where the wet bulb falls to 0 °C (lowest, then highest if different). Birk et al. use the highest one.", null, "None means the wet bulb is above freezing everywhere, so snow cannot survive.")) +
    row("Warm nose", s.nose_t[i] == null ? "none" : `${T(s.nose_t[i], 1)}, ${ftk(s.nose_d[i])} ft deep`, tip("Warm nose", "A layer above 0 °C aloft with sub-freezing air below it. It melts snow that falls through it.", null, "The warmer and deeper it is, the more completely snow melts."), s.nose_t[i] != null && w && s.nose_t[i] > 0 ? "watch" : "") +
    row("Warm-layer mean wet bulb", stewartKing(s.warm_tw[i]), tip("Stewart and King warm-layer wet bulb", "The mean wet bulb of the warm layer sets how far snow melts.", null, "Under 1 °C: partial melt and refreeze; 1–3 °C: partial melting, usually sleet; over 3–4 °C: melts completely.")) +
    row("Cold layer at surface", s.cold_depth[i] == null ? "whole column" : `${ftk(s.cold_depth[i])} ft`, tip("Cold layer at the surface", "Depth of sub-freezing air at the ground beneath a warm nose.", null, "Under about 500 m (1,640 ft): freezing rain. Deeper: sleet (Haby)."), s.cold_depth[i] > 0 && s.cold_depth[i] < 500 && s.nose_t[i] != null && w ? "alert" : "") +
    row("Melt energy / refreeze energy", `${n1(me, 0)} / ${n1(s.re_sfc[i], 0)} J/kg`, tip("Melt and refreeze energy", "Energy in the profile that melts snow (warm nose) or refreezes it near the ground (Birk et al. 2021).", null, "Snow usually survives with melt energy under 9.4 J/kg and almost never above 25.3 J/kg.")) + `</div>`;

  const sec3 = `<div class="wsec"><h3>Snow Growth and Ratio</h3>` +
    row("Snow growth zone", s.dgz_depth[i] > 0 ? `${ftk(s.dgz_depth[i])} ft, ${dgSat}% sat` : "none", tip("Snow growth zone", "The −12 to −18 °C layer where crystals grow fastest.", null, "Deep and nearly saturated is best."), s.dgz_depth[i] >= 800 && dgSat >= 70 && s.f_sn[i] >= 40 ? "watch" : "") +
    row("Zone mean RH / omega", s.dgz_depth[i] > 0 ? `${n1(s.dgz_rh[i], 0)}% / ${n1(s.dgz_om[i], 0)} µb/s` : "–", tip("Lift in the snow growth zone", "Omega is vertical motion; negative is rising air, which makes snow.", null, "−10 µb/s or stronger means strong lift."), s.dgz_om[i] != null && s.dgz_om[i] <= -10 && s.f_sn[i] >= 40 ? "alert" : "") +
    row("Cloud top", s.cldtop[i] == null ? "–" : `${T(s.cldtop[i])}`, tip("Cloud-top temperature", "Whether the cloud is cold enough to hold ice.", null, "Warmer than about −4 °C almost never has ice without seeding; about 75% hold some ice at −14 °C; nearly all by −18 °C (Stewart and King)."))  +
    row("Ratio Cobb / Kuchera / Wakefield", s.f_sn[i] < 5 ? "not snow" : `${n1(s.slr_cobb[i], 0)} / ${n1(s.slr_kuch[i], 0)} / ${n1(s.slr_kakq[i], 0)} : 1`, tip("Snow-to-liquid ratio", "Inches of snow per inch of liquid by three methods: Cobb (layer by layer), Kuchera (warmest layer below 500 hPa) and Wakefield 850–700 hPa thickness.", null, "About 10:1 is average; 15:1 and up is fluffy; under 9:1 is wet snow."), s.f_sn[i] >= 40 && s.slr_cobb[i] >= 15 ? "watch" : "") +
    row("Snow this hour (Cobb)", `${n1(s.snow_cobb[i], 2)} in`, null) +
    row("Snow so far (Cobb)", `${n1(cumul(s, "snow_cobb")[i], 1)} in`, tip("Snow so far", "Running total of Cobb-ratio snowfall from the start of this forecast window to the selected hour.", null, null)) +
    `<div class="wnote">${dgzStatus(dgzStats(prof))}</div></div>`;

  const sec4 = `<div class="wsec"><h3>Snow Squall and Instability</h3>` +
    row("Snow Squall Parameter", hasSsp ? `<span class="big">${n1(s.ssp[i], 1)}</span>${sspCold ? "" : " (too warm for snow)"}` : "–", tip("Snow Squall Parameter (SNSQ)", "Combines 0–2 km relative humidity, 0–2 km potential instability (θe falling with height) and 0–2 km mean wind: ((RH − 60%) / 15%) × ((4 − 2 km Δθe) / 4) × (wind / 9 m/s). Banacos et al. 2014; used by SPC and NWS.", hasSsp ? `${n1(s.ssp[i], 2)}` : null, "Near or above 1 is favorable for snow squalls. Here the RH and instability terms are floored at zero."), sspCold && s.ssp[i] >= 2 ? "alert" : sspCold && s.ssp[i] >= 1 ? "watch" : "") +
    row("0–2 km mean RH", hasSsp ? `${n1(s.ssp_rh[i], 0)}%` : "–", tip("0–2 km relative humidity", "Moisture in the lowest 2 km above ground.", null, "The RH term is zero at 60% and reaches 1 at 75%.")) +
    row("θe change over 2 km", hasSsp ? `${n1(s.ssp_dte[i], 1)} K` : "–", tip("Low-level potential instability", "Equivalent potential temperature at 2 km minus at the ground. Negative means θe falls with height: potentially unstable.", null, "The term is 1 at 0 K, 2 at −4 K, and zero at +4 K or more."), hasSsp && s.ssp_dte[i] < 0 ? "watch" : "") +
    row("0–2 km mean wind", hasSsp ? `${n1(s.ssp_wind[i], 1)} m/s (${n1(s.ssp_wind[i] / 0.514444, 0)} kt)` : "–", tip("Low-level wind", "Mean wind speed in the lowest 2 km. Squalls need strong wind to organize into lines.", null, "The term is 1 at 9 m/s (17.5 kt).")) +
    row("Elevated CAPE", `${n1(s.cape[i], 0)} J/kg`, tip("Elevated CAPE", "Instability for a parcel lifted from the top of the surface cold layer.", null, "50 J/kg or more can support convective snow bursts; 100 J/kg or more, thundersnow."), s.cape[i] >= 100 ? "alert" : s.cape[i] >= 50 ? "watch" : "") +
    row("θe 700 − 500 hPa", s.thetae_d[i] == null ? "–" : `${n1(s.thetae_d[i], 1)} K`, tip("Mid-level potential instability", "Positive means θe falls with height between 700 and 500 hPa: conditionally unstable, which favors banding and convective snow.", null, null), s.thetae_d[i] > 0 ? "watch" : "") +
    row("700–500 hPa lapse rate", s.lapse75[i] == null ? "–" : `${n1(s.lapse75[i], 1)} °C/km`, tip("Mid-level lapse rate", "Temperature drop with height between 700 and 500 hPa.", null, "7 °C/km or more is steep for winter."), s.lapse75[i] >= 7 ? "watch" : "") + `</div>`;

  const sec5 = `<div class="wsec"><h3>Moisture and Dynamics</h3>` +
    row("Precipitable water / IVT", `${n1(s.pwat[i], 2)} in / ${n1(s.ivt[i], 0)} kg/m/s`, tip("Moisture supply", "Precipitable water is the water in the column; IVT is the moisture transported by wind (integrated vapor transport).", null, "IVT of 250 kg/m/s or more is atmospheric-river-like transport."), s.ivt[i] >= 250 ? "watch" : "") +
    row("Low-level jet", `${n1(s.llj[i], 0)} kt at ${ftk(s.llj_agl[i])} ft`, tip("Low-level jet", "The strongest wind below 700 hPa. It feeds moisture and warm air into a system.", null, null)) +
    row("Surface–850 hPa shear", `${n1(s.shear_sfc_850[i], 0)} kt`, null) +
    row("T 925 / 850 / 700 hPa", [s.t925[i], s.t850[i], s.t700[i]].map(v => v == null ? "–" : T(v)).join(" / "), tip("Standard-level temperatures", "Air temperature at about 2,500, 5,000 and 10,000 ft.", null, "850 hPa at −10 °C or colder is typical of the fluffy-snow regime; above 0 °C means rain or melting.")) +
    row("Thickness 1000–850 / 850–700", `${n1(s.thk_1000_850[i], 0)} / ${n1(s.thk_850_700[i] == null ? null : s.thk_850_700[i] / 10, 0)} dm`, tip("Layer thickness", "Depth of the layer between two pressure levels; it grows with the mean temperature of the layer.", null, "Low values mean a cold layer; the Wakefield snow ratio uses 850–700 hPa thickness.")) + `</div>`;

  const fgr = fgRead(s, i), dgs = dgzStats(prof), om = p => { const v = interpP(prof, "om", p); return v == null ? "–" : Math.round(v) + " µb/s"; };
  const sec6 = `<div class="wsec"><h3>Frontogenesis and Banding</h3>` +
    row("Strongest frontogenesis", fgr ? `+${n1(Math.max(fgr.v, 0), 1)} at ${fgr.p} hPa${fgr.v >= 3 ? "" : ""}` : "–", tip("Frontogenesis", "How fast the horizontal temperature gradient is tightening (Petterssen two-dimensional kinematic form on potential temperature). Positive means frontogenesis; the rising air that results can focus bands of heavy snow.", null, FG_RULE), fgr && fgr.v >= 3 ? "watch" : "") +
    row("Frontogenesis 850 / 700 hPa", `${s.fg850[i] == null ? "–" : n1(s.fg850[i], 1)} / ${s.fg700[i] == null ? "–" : n1(s.fg700[i], 1)}`, tip("Standard-level frontogenesis", "850 hPa is about 5,000 ft and 700 hPa about 10,000 ft, the two levels forecasters check most often for banded snow.", null, "K per 100 km per 3 h. Negative is frontolysis: the gradient is weakening.")) +
    row("Omega 850 / 700 hPa", `${om(850)} / ${om(700)}`, tip("Lift at the front", "Frontogenesis helps most when the rising air is also present in the model. Negative omega is rising air.", null, "−10 µb/s or stronger with frontogenesis supports banding.")) +
    row("Forcing vs snow growth zone", !fgr ? "–" : !dgs ? "no snow growth zone" : (fgr.p >= dgs.pt - 25 && fgr.p <= dgs.pb + 25 ? "inside the zone" : fgr.p > dgs.pb ? "below the zone" : "above the zone"), tip("Where the lift is", "Lift inside or just below the −12 to −18 °C layer feeds the fastest crystal growth, so heavy snow bands usually sit there.", null, null)) +
    `<div class="wnote">${fgText(fgr, dgs)}</div></div>`;
  $("wdiag").innerHTML = sec1 + sec2 + sec3 + sec6 + sec4 + sec5;
}


/* ---- frontogenesis helpers */
function fgRead(s, i) {                                              // strongest frontogenesis in the column this hour
  const v = s.fg_max && s.fg_max[i];
  return v == null ? null : { v, p: s.fg_p[i], lvl: v >= 8 ? "strong" : v >= 3 ? "moderate" : v >= 1 ? "weak" : "none" };
}
function fgText(r, dg) {
  if (!r) return "Not available for this hour.";
  const where = dg && r.p >= dg.pt - 25 && r.p <= dg.pb + 25 ? " The strongest forcing sits inside the snow growth zone, the best place for it to make heavy snow." :
    dg ? (r.p > dg.pb ? " The strongest forcing is below the snow growth zone." : " The strongest forcing is above the snow growth zone.") : "";
  if (r.lvl === "none") return "No meaningful frontogenesis: the temperature gradient is not tightening in this column.";
  if (r.lvl === "weak") return `Weak frontogenesis (+${n1(r.v, 1)} at ${r.p} hPa). Little banding is expected.${where}`;
  if (r.lvl === "moderate") return `Moderate frontogenesis (+${n1(r.v, 1)} at ${r.p} hPa). A tightening temperature gradient forces rising air that can enhance snowfall rates if the layer is saturated.${where}`;
  return `Strong frontogenesis (+${n1(r.v, 1)} at ${r.p} hPa). A narrow band of heavy snow is likely if the air is saturated and cold enough, often with a drier slot on either side.${where}`;
}
const FG_RULE = "These cutoffs are my rules of thumb, not official values: +3 or more is moderate, +8 or more strong. Units are K per 100 km per 3 h. The wind and temperature differences are taken over about 60 km on a 3 km model grid, so narrow bands can be smoothed out.";

function renderSide(i, prof0, s) {
  const ds = dgzStats(prof0);
  const lv = S.idx.fg_levels, vals = (s.fg && s.fg[i]) || lv.map(() => null), r = fgRead(s, i);
  drawFronto($("fgchart"), lv, vals, { dgz: ds });
  $("fgtitle").innerHTML = `Frontogenesis by level <span class="hint" ${tipAttr(tip("Frontogenesis", "How fast the horizontal temperature gradient is tightening. Rising air on the warm side of a front, plus the air that sinks nearby, makes narrow bands of heavier snow.", `Bars show each level; the shaded band is the snow growth zone and dashed lines mark +3 and +8.`, FG_RULE))}>(what is this?)</span>`;
}


/* ---- diagnostics panel */
function row(a, b) { return `<div class="drow"><span>${a}</span><b>${b}</b></div>`; }
function stewartKing(wtw) {
  if (wtw == null) return "No warm layer aloft";
  if (wtw >= 3.5) return `${n1(wtw)}°C: snow melts completely`;
  if (wtw >= 1) return `${n1(wtw)}°C: partial melt, usually sleet`;
  return `${n1(wtw)}°C: partial melt, refreezes`;
}
function iceNote(c) {
  if (c == null) return "No saturated layer";
  if (c >= -4) return "Ice almost never forms unaided";
  if (c >= -9) return "Mostly supercooled water";
  if (c >= -14) return "Some ice, about 3 in 4 clouds by −14 °C";
  if (c >= -18) return "Ice common";
  return "Ice nearly certain";
}
function renderDiag(i) {
  const s = cur().series, ptKeys = ["SN", "PL", "ZR", "RA"], wetNow = wet(s, i);
  const fr = { SN: s.f_sn[i], PL: s.f_pl[i], ZR: s.f_zr[i], RA: s.f_ra[i] };
  const mlabel = s.mptype[i] ? PT[s.mptype[i]] : "none flagged";
  const chip = (code) => `<span class="chip ${wetNow && code ? code : "none"}">${wetNow && code ? PT[code] : "Dry"}</span>`;
  let h = `<div class="cardhead"><h2>Detailed Diagnostics</h2><span class="hint">${S.view === "compare" ? "Blend shown" : ""}</span></div>`;
  h += `<div class="dsec"><h3>Precipitation Type</h3>` +
    ptKeys.map(k => `<div class="ptbar"><span>${PT[k]}</span><div class="bar"><i style="width:${fr[k] || 0}%;background:var(--${k.toLowerCase()});opacity:${wetNow ? 1 : .35}"></i></div><b>${fr[k] == null ? "–" : fr[k] + "%"}</b></div>`).join("") +
    `<div class="verdict"><span class="lab">Bourgouin</span>${chip(s.ptype[i])}<span class="lab">Rule of Thumb</span>${chip(s.rule[i])}<span class="lab">Model Flag</span>${chip(s.mptype[i])}</div>` +
    `<div class="note">${wetNow ? `Liquid ${n1(s.qpf[i], 2)} in/h · reflectivity ${s.refc[i] == null ? "–" : s.refc[i] + " dBZ"}` : "No precipitation in this hour, so the type is not meaningful."} Percentages assume precipitation is falling.</div></div>`;
  h += `<div class="dsec"><h3>Melt Layer and Wet Bulb</h3>` +
    row("Surface / Wet Bulb", `${T(s.t2[i])} / ${T(s.tw2[i])}`) +
    row("Surface Melt Energy", `${n1(s.me_sfc[i])} J/kg`) + row("Elevated Melt Energy", `${n1(s.me_elev[i])} J/kg`) + row("Surface Refreeze Energy", `${n1(s.re_sfc[i])} J/kg`) +
    row("Warm Nose Max / Depth", s.nose_t[i] == null ? "None" : `${T(s.nose_t[i])} / ${Math.round(s.nose_d[i] * FT)} ft`) +
    row("Warm Layer Mean Wet Bulb", stewartKing(s.warm_tw[i])) +
    row("Cold Layer at Surface", s.cold_depth[i] == null ? "Whole column" : `${Math.round(s.cold_depth[i] * FT)} ft`) +
    row("Wet-Bulb Zero (lowest / highest)", s.wbz[i] == null ? "None: wet bulb above 0 °C throughout" : `${Math.round(s.wbz[i] * FT)} / ${s.wbz_hi[i] == null ? "–" : Math.round(s.wbz_hi[i] * FT)} ft AGL`) + `</div>`;
  const dgSat = s.dgz_depth[i] > 0 ? Math.round(100 * s.dgz_sat[i] / s.dgz_depth[i]) : null;
  h += `<div class="dsec"><h3>Snow Growth and Ratio</h3>` +
    row("Snow Growth Zone Depth", s.dgz_depth[i] > 0 ? `${Math.round(s.dgz_depth[i] * FT)} ft (${dgSat}% saturated)` : "None") +
    row("Zone Mean RH / Omega", s.dgz_depth[i] > 0 ? `${s.dgz_rh[i]}% / ${n1(s.dgz_om[i], 0)} µb/s` : "–") +
    row("Cloud Top", s.cldtop[i] == null ? "–" : `${T(s.cldtop[i])} · ${iceNote(s.cldtop[i])}`) +
    row("Ratio: Cobb / Kuchera / Wakefield", s.f_sn[i] < 5 ? "Not snow" : `${n1(s.slr_cobb[i], 0)} / ${n1(s.slr_kuch[i], 0)} / ${n1(s.slr_kakq[i], 0)} : 1`) +
    row("Snow This Hour: Cobb / Kuchera / 10:1", `${n1(s.snow_cobb[i], 2)} / ${n1(s.snow_kuch[i], 2)} / ${n1(s.snow_10[i], 2)} in`) + `</div>`;
  h += `<div class="dsec"><h3>Column</h3>` +
    row("Temp 925 / 850 / 700 hPa", [s.t925[i], s.t850[i], s.t700[i]].map(v => v == null ? "–" : T(v)).join(" / ")) +
    row("1000–850 / 850–700 hPa Thickness", `${n1(s.thk_1000_850[i], 0)} dm / ${n1(s.thk_850_700[i] == null ? null : s.thk_850_700[i] / 10, 0)} dm`) +
    row("Precipitable Water / IVT", `${n1(s.pwat[i], 2)} in / ${n1(s.ivt[i], 0)} kg/m/s`) +
    row("Low-Level Jet", `${n1(s.llj[i], 0)} kt at ${Math.round(s.llj_agl[i] * FT)} ft`) +
    row("Surface–850 hPa Shear", `${n1(s.shear_sfc_850[i], 0)} kt`) +
    row("θe 700 minus 500 hPa", s.thetae_d[i] == null ? "–" : `${n1(s.thetae_d[i], 1)} K${s.thetae_d[i] > 0 ? " (unstable)" : ""}`) +
    row("Elevated CAPE", `${n1(s.cape[i], 0)} J/kg`) +
    row("Wind / Gust", `${s.wdir[i]}° at ${s.wspd[i]} kt / ${s.gust[i] == null ? "–" : s.gust[i]} kt`) + `</div>`;
  const el = S.st.elev;
  h += `<div class="note">Nearest model cell ${S.st.grid_lat.toFixed(2)}°N ${Math.abs(S.st.grid_lon).toFixed(2)}°W · terrain HRRR ${el.hrrr == null ? "–" : Math.round(el.hrrr * FT) + " ft"}, RRFS ${el.rrfs == null ? "–" : Math.round(el.rrfs * FT) + " ft"}.</div>`;
  $("diag").innerHTML = h;
}

/* ---- checklist: the rules of thumb from Haby, weather.us, NOAA JetStream, Stewart and King, Birk et al. */
function checklist(s, i) {
  const out = [], add = (ic, title, text) => out.push({ ic, title, text });
  const w = wet(s, i), t2 = s.t2[i], depth = s.dgz_depth[i], sat = depth > 0 ? s.dgz_sat[i] / depth : null;
  if (!w) add("info", "Dry Hour", "No model precipitation or echo this hour; precipitation-type output is not meaningful.");
  if (depth <= 0) add("info", "Snow Growth Zone", "No −12 to −18 °C layer in this column.");
  else if (sat >= 0.6) add("ok", "Snow Growth Zone Saturated", `${Math.round(sat * 100)}% of ${Math.round(depth * FT)} ft is near saturation, so dendrites can form.`);
  else add(w && t2 <= 2 ? "warn" : "info", "Snow Growth Zone Mostly Dry", `Only ${Math.round(sat * 100)}% saturated. Ice may be scarce, so snow is less likely than the temperatures suggest.`);
  if (w && s.tmax_1km[i] != null && s.tmax_1km[i] <= 0 && t2 <= 0 && depth > 0 && sat < 0.3 && s.rh2[i] >= 90)
    add("bad", "Freezing Drizzle or Rain Risk", "Whole column is below freezing but the snow growth zone is dry while the low levels are saturated: precipitation can fall as liquid and freeze on contact.");
  if (s.nose_t[i] == null) add("ok", "No Elevated Melting Layer", "No warm layer aloft over sub-freezing air.");
  else {
    const ft = s.nose_d[i] * FT, mt = s.nose_t[i];
    const m = Math.max(Math.min(Math.max((ft - 1500) / 3000, 0), 1), Math.min(Math.max((mt - 2) / 2, 0), 1));
    const kind = m > 0.67 ? "total" : m < 0.34 ? "partial" : "mixed";
    const txt = `${Math.round(ft)} ft deep, max ${T(mt, 1)}. `;
    if (kind === "partial") add(t2 <= 0 ? "warn" : "info", "Partial Melt", txt + (t2 <= 0 ? "Snow partly melts then refreezes in the cold surface layer: sleet likely." : "Snow likely survives to near the surface; check the wet-bulb zero."));
    else if (kind === "total") add("bad", "Total Melt", txt + (t2 <= 0 ? "Snow melts completely: freezing rain over a sub-freezing surface." : "Snow melts completely: rain."));
    else add("warn", "Melt Layer Borderline", txt + "Between partial and total melt: sleet and freezing rain are both possible.");
  }
  if (s.cold_depth[i] != null && s.cold_depth[i] > 0 && s.nose_t[i] != null && t2 <= 0)
    add(s.cold_depth[i] < 500 ? "bad" : "warn", s.cold_depth[i] < 500 ? "Shallow Cold Layer" : "Deep Cold Layer",
      `Sub-freezing air only ${Math.round(s.cold_depth[i] * FT)} ft deep. ` + (s.cold_depth[i] < 500 ? "A layer this thin under a warm nose favours freezing rain." : "A deeper cold layer under a warm nose favours sleet."));
  if (t2 > 0 && w && s.wbz[i] == null) add("info", "Warm Column", "Wet bulb stays above 0 °C at every level: precipitation falls as rain.");
  else if (t2 > 0 && w) {
    const wz = s.wbz[i] * FT;
    if (s.wbz[i] <= 305) add("warn", "Wet Snow Possible", `Surface is above freezing but the wet-bulb zero is only ${Math.round(wz)} ft up, so wet snow can still reach the ground.`);
    else add("info", "Warm Surface", `Wet-bulb zero at ${Math.round(wz)} ft AGL: snow melts before reaching the ground.`);
  }
  if (s.warm_tw[i] != null) add(s.warm_tw[i] >= 3.5 ? "bad" : s.warm_tw[i] >= 1 ? "warn" : "info", "Warm Layer Wet Bulb", stewartKing(s.warm_tw[i]) + ".");
  const me = (s.me_sfc[i] || 0) + (s.me_elev[i] || 0);
  if (w && me > 0) add(me < 9.4 ? "ok" : me < 25.3 ? "warn" : "bad", "Melt Energy", `${n1(me)} J/kg: ` + (me < 9.4 ? "snow usually still reaches the ground." : me < 25.3 ? "chance of snow is falling quickly." : "snow is very unlikely."));
  if (s.cldtop[i] != null && s.cldtop[i] > -10 && w) add("warn", "Warm Cloud Top", `Cloud top ${T(s.cldtop[i])}: ${iceNote(s.cldtop[i]).toLowerCase()}. Freezing drizzle is possible if the low cloud is shallow.`);
  if ((s.thetae_d[i] != null && s.thetae_d[i] > 0) || s.cape[i] > 0) add("warn", "Elevated Instability", `Convective snow bands or thundersnow are possible (CAPE ${n1(s.cape[i], 0)} J/kg, θe 700−500 hPa ${n1(s.thetae_d[i], 1)} K).`);
  if (w && (s.ptype[i] === "ZR" || s.mptype[i] === "ZR")) add("info", "Icing Thresholds", "Elevated objects start to ice at 0 °C; road surfaces usually start at about −2 °C.");
  const types = new Set([s.ptype[i], s.rule[i]].concat(s.mptype[i] ? [s.mptype[i]] : []));
  if (w) add(types.size === 1 ? "ok" : "warn", types.size === 1 ? "Methods Agree" : "Methods Disagree", types.size === 1 ? `Bourgouin, rule of thumb and the model flag all say ${PT[[...types][0]].toLowerCase()}.` : `Bourgouin ${PT[s.ptype[i]]}, rule of thumb ${PT[s.rule[i]]}, model flag ${s.mptype[i] ? PT[s.mptype[i]] : "none"}. Treat the type as uncertain.`);
  return out;
}
function renderChecklist(i) {
  const ic = { ok: "✓", warn: "!", bad: "✕", info: "i" };
  $("checklist").innerHTML = `<div class="cardhead"><h2>Winter Checklist</h2><span class="hint">Sounding rules of thumb for ${fFull(disp(S.times[i]))}</span></div><ul class="checks">` +
    checklist(cur().series, i).map(c => `<li><span class="ic ${c.ic}" aria-label="${c.ic}">${ic[c.ic]}</span><div><b>${c.title}.</b> <span class="t">${c.text}</span></div></li>`).join("") + `</ul>`;
}

/* ---- time-height */
function renderTimeHeight() {
  const v = cur();
  drawTimeHeight($("th"), v.prof, dispTimes(), S.i, { hour: fHour, day: fDay, full: fFull, T: c => T(c, 1), onPick: i => { S.i = i; $("hour").value = i; S.tab = "sounding"; renderAll(); } });
}

/* ---- meteogram */
function niceTicks(lo, hi, n = 5) {
  const raw = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
function renderMeteogram() {
  const times = dispTimes(), N = times.length, compare = S.view === "compare";
  const bl = variant(WEIGHTS[S.wi]).series, base = compare ? bl : cur().series;
  const models = compare ? [["Blend", bl, cssVar("--blend"), 2.6], ["HRRR", variant("100").series, cssVar("--hrrr"), 1.8], ["RRFS", variant("0").series, cssVar("--rrfs"), 1.8]] : null;
  const rng = (arrs, pad = 0.08) => { let lo = Infinity, hi = -Infinity; arrs.forEach(a => a.forEach(v => { if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } })); if (!isFinite(lo)) { lo = 0; hi = 1; } const p = (hi - lo || 1) * pad; return [lo - p, hi + p]; };
  const lineLabel = (c, x, y, txt, col) => { if (y != null && isFinite(y)) svgEl("text", { x: x + 6, y: y + 3.5, class: "ax", fill: col, "font-weight": 650 }, c.svg, txt); };
  const lastIdx = a => { for (let k = a.length - 1; k >= 0; k--) if (a[k] != null) return k; return -1; };
  const panels = [];

  // temperatures
  const tSets = compare ? models.map(([n, s, col, w]) => ({ n, a: s.t2, col, w })) : [{ n: "Temp", a: base.t2, col: cssVar("--t"), w: 2.4 }, { n: "Wet Bulb", a: base.tw2, col: cssVar("--tw"), w: 1.6, dash: "1.5 3" }, { n: "Dew Pt", a: base.td2, col: cssVar("--td"), w: 2 }];
  { const vals = tSets.flatMap(s => s.a.map(Tn)); let [lo, hi] = rng([vals].concat([[Tn(0)]]));
    panels.push({ title: compare ? `2 m Temperature (${S.units === "F" ? "°F" : "°C"})` : `2 m Temperature, Wet Bulb and Dew Point (${S.units === "F" ? "°F" : "°C"})`, height: 110, min: lo, max: hi, ref: Tn(0), ticks: niceTicks(lo, hi).concat([Tn(0)]).filter((v, k, a) => a.indexOf(v) === k),
      draw: c => { tSets.forEach(s => { polyline(c.g, s.a.map((v, i) => [c.x(i), v == null ? null : c.yv(Tn(v))]), s.col, s.w, s.dash); const k = lastIdx(s.a); if (k >= 0) lineLabel(c, c.x(k), c.yv(Tn(s.a[k])), s.n, s.col); }); } }); }

  // precipitation type strip + liquid precipitation bars
  { const mq = Math.max(0.05, ...base.qpf.map(v => v || 0)) * 1.25;
    panels.push({ title: "Precipitation Type (Strip) and Liquid Precipitation (in/h)", height: 96, min: 0, max: mq, ticks: niceTicks(0, mq, 3), unit: "",
      draw: c => { base.qpf.forEach((q, i) => { const isW = wet(base, i), code = base.ptype[i];
          if (isW) { svgEl("rect", { x: c.x(i) - c.cw / 2 + 1, y: c.t0 + 2, width: Math.max(1, c.cw - 2), height: 14, fill: `var(--${code.toLowerCase()})`, rx: 2 }, c.g);
            if (c.cw >= 20) svgEl("text", { x: c.x(i), y: c.t0 + 12.5, "text-anchor": "middle", class: "ax", style: `fill:${code === "PL" ? "#191919" : "#fff"}`, "font-weight": 700, "font-size": 9 }, c.g, code); }
          const hgt = (q || 0) / mq * (c.h - 20);
          if (q > 0) svgEl("rect", { x: c.x(i) - c.cw / 2 + 1, y: c.t0 + c.h - hgt, width: Math.max(1, c.cw - 2), height: hgt, fill: isW ? `var(--${code.toLowerCase()})` : "var(--mute)", opacity: 0.85, rx: 1 }, c.g); }); } }); }

  // hourly snowfall
  { const mx = Math.max(0.1, ...base.snow_cobb.map(v => v || 0), ...base.snow_kuch.map(v => v || 0)) * 1.2;
    panels.push({ title: "Hourly Snowfall (in): Bars = Cobb, Tick = Kuchera", height: 90, empty: base.snow_cobb.every(v => !(v > 0.004)) ? "No snowfall in this forecast" : null, min: 0, max: mx, ticks: niceTicks(0, mx, 3),
      draw: c => { base.snow_cobb.forEach((v, i) => { if (!(v > 0)) return; const hh = v / mx * c.h; svgEl("rect", { x: c.x(i) - c.cw / 2 + 1, y: c.t0 + c.h - hh, width: Math.max(1, c.cw - 2), height: hh, fill: "var(--sn)", opacity: 0.85, rx: 1 }, c.g); });
        base.snow_kuch.forEach((v, i) => { if (!(v > 0)) return; const yy = c.t0 + c.h - v / mx * c.h; svgEl("line", { x1: c.x(i) - c.cw / 2 + 1, x2: c.x(i) + c.cw / 2 - 1, y1: yy, y2: yy, stroke: "var(--ink)", "stroke-width": 2 }, c.g); }); } }); }

  // cumulative snowfall
  { const sets = compare ? models.map(([n, s, col, w]) => ({ n, a: cumul(s, "snow_cobb"), col, w })) :
      [{ n: "Cobb", a: cumul(base, "snow_cobb"), col: cssVar("--sn"), w: 2.6 }, { n: "Kuchera", a: cumul(base, "snow_kuch"), col: cssVar("--ink"), w: 1.8, dash: "6 3" }, { n: "10:1", a: cumul(base, "snow_10"), col: cssVar("--mute"), w: 1.6, dash: "2 3" }];
    const mx = Math.max(0.5, ...sets.flatMap(s => s.a)) * 1.15;
    panels.push({ title: compare ? "Cumulative Snowfall, Cobb Method (in)" : "Cumulative Snowfall (in) from the Start of the Run", height: 100, empty: sets.every(s => s.a[N - 1] < 0.05) ? "No snowfall in this forecast" : null, min: 0, max: mx, ticks: niceTicks(0, mx, 4),
      draw: c => sets.forEach(s => { polyline(c.g, s.a.map((v, i) => [c.x(i), c.yv(v)]), s.col, s.w, s.dash); svgEl("text", { x: c.x(N - 1) + 6, y: c.yv(s.a[N - 1]) + 3.5, class: "ax", fill: s.col, "font-weight": 650 }, c.svg, `${s.n} ${s.a[N - 1].toFixed(1)}`); }) }); }

  // wind and gust
  { const sets = compare ? models.map(([n, s, col, w]) => ({ n, a: s.wspd, col, w })) : [{ n: "Wind", a: base.wspd, col: cssVar("--ink"), w: 2.2 }];
    const [lo, hi] = rng([sets.flatMap(s => s.a), base.gust], 0.1);
    panels.push({ title: "10 m Wind (Line) and Gust (Dots), kt", height: 80, min: Math.max(0, lo), max: hi, ticks: niceTicks(Math.max(0, lo), hi, 3),
      draw: c => { sets.forEach(s => polyline(c.g, s.a.map((v, i) => [c.x(i), v == null ? null : c.yv(v)]), s.col, s.w)); base.gust.forEach((v, i) => { if (v != null) svgEl("circle", { cx: c.x(i), cy: c.yv(v), r: 1.8, fill: "var(--mute)" }, c.g); }); } }); }

  // upper-air temperatures
  { const sets = compare ? models.map(([n, s, col, w]) => ({ n: n + " 850", a: s.t850, col, w })) :
      [{ n: "925", a: base.t925, col: cssVar("--h1"), w: 2.2 }, { n: "850", a: base.t850, col: cssVar("--h2"), w: 2.2 }, { n: "700", a: base.t700, col: cssVar("--h4"), w: 2.2 }];
    const vals = sets.flatMap(s => s.a.map(Tn)); const [lo, hi] = rng([vals, [Tn(0)]]);
    panels.push({ title: compare ? `850 hPa Temperature (${S.units === "F" ? "°F" : "°C"})` : `925, 850 and 700 hPa Temperature (${S.units === "F" ? "°F" : "°C"})`, height: 100, min: lo, max: hi, ref: Tn(0), ticks: niceTicks(lo, hi).concat([Tn(0)]).filter((v, k, a) => a.indexOf(v) === k),
      draw: c => sets.forEach(s => { polyline(c.g, s.a.map((v, i) => [c.x(i), v == null ? null : c.yv(Tn(v))]), s.col, s.w); const k = lastIdx(s.a); if (k >= 0) lineLabel(c, c.x(k), c.yv(Tn(s.a[k])), s.n, s.col); }) }); }

  // frontogenesis
  { const sets = [{ n: "850", a: base.fg850, col: cssVar("--h2"), w: 2.2 }, { n: "700", a: base.fg700, col: cssVar("--fg"), w: 2.2 }];
    const vals = sets.flatMap(s => s.a.filter(v => v != null)); const [lo, hi] = rng([vals, [0, 4]]);
    panels.push({ title: "Frontogenesis at 850 and 700 hPa (K per 100 km per 3 h), Positive = Banding Potential", height: 90, min: lo, max: hi, ref: 0, ticks: niceTicks(lo, hi, 4).concat([0]).filter((v, k, a) => a.indexOf(v) === k),
      draw: c => sets.forEach(s => { polyline(c.g, s.a.map((v, i) => [c.x(i), v == null ? null : c.yv(v)]), s.col, s.w); const k = lastIdx(s.a); if (k >= 0) lineLabel(c, c.x(k), c.yv(s.a[k]), s.n, s.col); }) }); }

  // snow growth zone
  { const mx = Math.max(300, ...base.dgz_depth.map(v => v || 0)) * 1.1;
    panels.push({ title: "Snow Growth Zone Depth (ft): Light = Total, Dark = Saturated", height: 80, min: 0, max: mx, ticks: niceTicks(0, mx * 3.28, 3).map(v => v / 3.28), tickLabel: v => Math.round(v * FT / 100) * 100,
      draw: c => base.dgz_depth.forEach((d, i) => { if (!(d > 0)) return; const h1 = d / mx * c.h, h2 = (base.dgz_sat[i] || 0) / mx * c.h;
        svgEl("rect", { x: c.x(i) - c.cw / 2 + 1, y: c.t0 + c.h - h1, width: Math.max(1, c.cw - 2), height: h1, fill: "var(--dgz)", opacity: 0.28, rx: 1 }, c.g);
        svgEl("rect", { x: c.x(i) - c.cw / 2 + 1, y: c.t0 + c.h - h2, width: Math.max(1, c.cw - 2), height: h2, fill: "var(--dgz)", opacity: 0.95, rx: 1 }, c.g); }) }); }

  const tipRows = i => {
    const f = (s, k, fn) => fn(s[k][i]);
    let h = `<b>${fFull(times[i])}</b>`;
    if (compare) models.forEach(([n, s, col]) => { h += `<div class="trow"><span class="sw" style="background:${col}"></span><b>${n}</b> ${T(s.t2[i])} · ${s.wspd[i]} kt · snow ${n1(cumul(s, "snow_cobb")[i], 1)} in</div>`; });
    else h += `<div class="trow">T ${T(base.t2[i])} · Tw ${T(base.tw2[i])} · Td ${T(base.td2[i])}<br>Wind ${base.wdir[i]}° at ${base.wspd[i]} kt, gust ${base.gust[i] == null ? "–" : base.gust[i]}</div>`;
    h += `<div class="trow">${wet(base, i) ? PT[base.ptype[i]] : "Dry"} · ${n1(base.qpf[i], 2)} in/h<br>Snow ${n1(base.snow_cobb[i], 2)} in/h (Cobb ${n1(base.slr_cobb[i], 0)}:1)<br>850 hPa ${T(base.t850[i])} · DGZ ${Math.round((base.dgz_depth[i] || 0) * FT)} ft<br>Frontogenesis 850/700: ${base.fg850[i] == null ? "–" : n1(base.fg850[i], 1)} / ${base.fg700[i] == null ? "–" : n1(base.fg700[i], 1)}</div>`;
    return h;
  };
  drawMeteogram($("mg"), times, panels, S.i, { hour: fHour, day: fDay, tip: tipRows, onPick: i => { S.i = i; $("hour").value = i; S.tab = "sounding"; renderAll(); } });
  $("mgleg").innerHTML = compare ? models.map(([n, , col]) => `<span><i style="border-color:${col}"></i>${n}</span>`).join("") + `<span class="hint">Precipitation and snow panels show the blend.</span>`
    : ["SN", "PL", "ZR", "RA"].map(k => `<span><span class="sw" style="background:var(--${k.toLowerCase()})"></span>${PT[k]}</span>`).join("");
}

/* ---- table */
const COLS = [
  ["Valid", (s, i) => fFull(disp(S.times[i])), "Valid time"], ["Models", (s, i) => (has(i, "hrrr") ? "H" : "") + (has(i, "rrfs") ? "R" : ""), "H = HRRR, R = RRFS"],
  ["Temp", (s, i) => T(s.t2[i]), "2 m temperature"], ["Wet Bulb", (s, i) => T(s.tw2[i]), "2 m wet bulb"], ["Dew Pt", (s, i) => T(s.td2[i]), ""],
  ["Wind", (s, i) => `${s.wdir[i]}°/${s.wspd[i]}`, "kt"], ["Gust", (s, i) => s.gust[i] == null ? "–" : s.gust[i], "kt"],
  ["QPF", (s, i) => n1(s.qpf[i], 2), "in/h"], ["Type", (s, i) => wet(s, i) ? s.ptype[i] : "–", "Bourgouin"], ["Rule", (s, i) => wet(s, i) ? s.rule[i] : "–", "Rule of thumb"],
  ["Snow %", (s, i) => wet(s, i) ? s.f_sn[i] : "–", ""], ["SLR Cobb", (s, i) => n1(s.slr_cobb[i], 0), ""], ["Snow Cobb", (s, i) => n1(s.snow_cobb[i], 2), "in/h"],
  ["Cum Cobb", (s, i, c) => n1(c.cobb[i], 1), "in"], ["Cum Kuchera", (s, i, c) => n1(c.kuch[i], 1), "in"], ["DGZ ft", (s, i) => Math.round((s.dgz_depth[i] || 0) * FT), ""], ["DGZ RH", (s, i) => s.dgz_depth[i] > 0 ? s.dgz_rh[i] : "–", "%"],
  ["Nose", (s, i) => s.nose_t[i] == null ? "–" : T(s.nose_t[i], 1), "max temp"], ["WBZ ft", (s, i) => s.wbz[i] == null ? "–" : Math.round(s.wbz[i] * FT), "AGL"], ["850 hPa", (s, i) => T(s.t850[i]), ""], ["PWAT", (s, i) => n1(s.pwat[i], 2), "in"],
];
function renderTable() {
  const s = cur().series, c = { cobb: cumul(s, "snow_cobb"), kuch: cumul(s, "snow_kuch") };
  let h = `<table class="data"><thead><tr>${COLS.map(([n, , tt]) => `<th title="${tt}">${n}</th>`).join("")}</tr></thead><tbody>`;
  S.times.forEach((_, i) => { h += `<tr data-i="${i}" class="${i === S.i ? "sel" : ""}">${COLS.map(([, fn], k) => `<td class="${k > 1 && !wet(s, i) && k >= 8 && k <= 14 ? "dim" : ""}">${fn(s, i, c)}</td>`).join("")}</tr>`; });
  $("tbl").innerHTML = h + "</tbody></table>";
  $("tbl").querySelectorAll("tr[data-i]").forEach(r => r.addEventListener("click", () => { S.i = +r.dataset.i; $("hour").value = S.i; S.tab = "sounding"; renderAll(); }));
}
function downloadCSV() {
  const s = cur().series, keys = Object.keys(s);
  const lines = [["valid_utc", "models"].concat(keys).join(",")];
  S.st.times.forEach((t, i) => lines.push([t, S.st.models[i]].concat(keys.map(k => s[k][i] == null ? "" : s[k][i])).join(",")));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `${S.st.id}_${S.view}_${wKey()}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

/* ----------------------------------------------------------------------------------------------- wiring */
function getTheme() { try { return localStorage.getItem("theme") || "dark"; } catch (e) { return "dark"; } }
function applyTheme(t) { document.documentElement.dataset.theme = t; const b = $("theme"); if (b) b.textContent = t === "dark" ? "Switch to light mode" : "Switch to dark mode"; }
function setHour(i) { S.i = Math.max(0, Math.min(S.times.length - 1, i)); $("hour").value = S.i; renderAll(); }
function stop() { clearInterval(S.timer); S.timer = null; $("play").textContent = "▶ Play"; }
async function init() {
  try { S.idx = await getJSON("data/index.json"); } catch (e) { document.querySelector("main").innerHTML = `<div class="card err">The forecast data has not been built yet. Run the “Update soundings” workflow once (Actions tab), then reload this page.</div>`; $("runinfo").textContent = "No data yet"; return; }
  runHeader();
  const sel = $("station");
  sel.innerHTML = S.idx.stations.map(s => `<option value="${s.id}">${s.id} · ${s.name}</option>`).join("");
  const want = (location.hash || "").replace("#", "").toUpperCase();
  const id = S.idx.stations.some(s => s.id === want) ? want : S.idx.default;
  sel.value = id;
  sel.onchange = () => loadStation(sel.value);
  $("view").onchange = e => { S.view = e.target.value; renderAll(); };
  $("weight").oninput = e => { S.wi = +e.target.value; renderAll(); };
  $("units").onchange = e => { S.units = e.target.value; renderAll(); };
  $("tz").onchange = e => { S.tz = e.target.value; renderAll(); };
  $("hour").oninput = e => setHour(+e.target.value);
  $("prev").onclick = () => { stop(); setHour(S.i - 1); };
  $("next").onclick = () => { stop(); setHour(S.i + 1); };
  $("play").onclick = () => {
    if (S.timer) return stop();
    $("play").textContent = "❚❚ Pause";
    S.timer = setInterval(() => { if (S.i >= S.times.length - 1) { setHour(0); } else setHour(S.i + 1); }, 700);
  };
  $("csv").onclick = downloadCSV;
  applyTheme(getTheme());
  try { S.grid = localStorage.getItem("grid") || "adi"; S.tint = localStorage.getItem("tint") !== "0"; } catch (e) { /* storage unavailable */ }
  $("grid").value = S.grid; $("tintOpt").checked = S.tint;
  $("grid").onchange = e => { S.grid = e.target.value; try { localStorage.setItem("grid", S.grid); } catch (err) { /* storage unavailable */ } renderAll(); };
  $("tintOpt").onchange = e => { S.tint = e.target.checked; try { localStorage.setItem("tint", S.tint ? "1" : "0"); } catch (err) { /* storage unavailable */ } renderAll(); };
  wireTips();
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (S.st && S.tab === "sounding") fitSharp(); }, 100); });
  $("theme").onclick = () => { const t = getTheme() === "dark" ? "light" : "dark"; try { localStorage.setItem("theme", t); } catch (e) { /* storage unavailable */ } applyTheme(t); renderAll(); };
  document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; renderAll(); });
  document.addEventListener("keydown", e => { if (e.target.tagName === "SELECT") return; if (e.key === "ArrowRight") setHour(S.i + 1); if (e.key === "ArrowLeft") setHour(S.i - 1); });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => S.st && renderAll());
  await loadStation(id);
}
init();
