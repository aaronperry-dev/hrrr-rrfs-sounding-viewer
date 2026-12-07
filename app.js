/* App logic: loads the JSON the Python build wrote, keeps the UI state, renders the four tabs. */
"use strict";
const WEIGHTS = ["0", "25", "50", "75", "100"];                  // percent HRRR in each stored blend
const S = { idx: null, st: null, i: 0, view: "blend", wi: 2, tab: "sounding", units: "F", tz: "local", timer: null, times: [], cache: {} };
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
function pAtZ(prof, zAgl) {                                         // pressure at a height above the surface, interpolated in ln p
  const z0 = prof.z[0], P = prof.p, Z = prof.z;
  for (let k = 0; k < P.length - 1; k++) {
    if (Z[k] - z0 <= zAgl && Z[k + 1] - z0 >= zAgl) {
      const f = (zAgl - (Z[k] - z0)) / Math.max(1e-6, Z[k + 1] - Z[k]);
      return Math.exp(Math.log(P[k]) + f * (Math.log(P[k + 1]) - Math.log(P[k])));
    }
  }
  return null;
}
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
  $("strip").innerHTML = `<p class="stripsum">${sum}</p><div class="cells">` +
    s.t2.map((_, k) => `<button class="${wet(s, k) ? s.ptype[k] : ""}${k === S.i ? " cur" : ""}" data-k="${k}" title="${fFull(times[k])}: ${wet(s, k) ? PT[s.ptype[k]] : "dry"}" aria-label="${fFull(times[k])}">${N <= 40 && wet(s, k) ? s.ptype[k] : ""}</button>`).join("") +
    `</div><div class="ticks">${times.map((d, k) => `<span>${k % 3 === 0 ? (d.getHours() === 0 ? DOW[d.getDay()] + " " : "") + fHour(d) : ""}</span>`).join("")}</div>` +
    `<div class="stripleg">${["SN", "PL", "ZR", "RA"].map(k => `<span><span class="sw" style="background:var(--${k.toLowerCase()})"></span>${PT[k]}</span>`).join("")}<span><span class="sw" style="background:#2a2e34"></span>Dry</span></div>`;
  $("strip").querySelectorAll(".cells button").forEach(b => b.onclick = () => { stop(); setHour(+b.dataset.k); });
}

function renderInset(i, prof) {
  const s = cur().series, w = wet(s, i), fr = [["sn", s.f_sn[i]], ["pl", s.f_pl[i]], ["zr", s.f_zr[i]], ["ra", s.f_ra[i]]];
  const r = (a, b, hl) => `<div class="inrow${hl ? " hl" : ""}"><span>${a}</span><b>${b}</b></div>`;
  const fz = freezingLevelAgl(prof), dgSat = s.dgz_depth[i] > 0 ? Math.round(100 * s.dgz_sat[i] / s.dgz_depth[i]) : null;
  $("inset").innerHTML = `<div class="ptitle">Winter precip inset</div>` +
    `<div class="pbar" style="opacity:${w ? 1 : .35}">${fr.map(([k, v]) => v > 0 ? `<i class="${k}" style="width:${v}%">${v >= 14 ? PT[k.toUpperCase()] + " " + v + "%" : ""}</i>` : "").join("")}</div>` +
    `<div class="mono">` +
    r("Sfc T / Td / Tw", `${T(s.t2[i])} / ${T(s.td2[i])} / ${T(s.tw2[i])}`) +
    r("Freezing level", fz == null ? "none above ground" : `${ftk(fz)} ft AGL`) +
    r("Wet-bulb zero", s.wbz[i] == null ? "none (Tw > 0 °C)" : `${ftk(s.wbz[i])} ft AGL`) +
    r("Warm nose", s.nose_t[i] == null ? "none" : `${T(s.nose_t[i], 1)}, ${ftk(s.nose_d[i])} ft deep`) +
    r("Cold layer at sfc", s.cold_depth[i] == null ? "none" : `${ftk(s.cold_depth[i])} ft`) +
    r("Melt / refreeze energy", `${n1((s.me_sfc[i] || 0) + (s.me_elev[i] || 0), 0)} / ${n1(s.re_sfc[i], 0)} J/kg`, true) +
    r("Snow growth zone", s.dgz_depth[i] > 0 ? `${ftk(s.dgz_depth[i])} ft, ${dgSat}% sat` : "none") +
    r("Cloud top", s.cldtop[i] == null ? "–" : T(s.cldtop[i])) +
    r("T 925 / 850 / 700 hPa", [s.t925[i], s.t850[i], s.t700[i]].map(v => v == null ? "–" : T(v)).join(" / ")) +
    r("PWAT / low-level jet", `${n1(s.pwat[i], 2)} in / ${n1(s.llj[i], 0)} kt`) +
    `</div>`;
}

function renderSounding() {
  const i = S.i, series = seriesFor(i);
  const compare = S.view === "compare";
  const prof0 = series[0].prof, ser = cur().series, marks = [];
  const fzl = freezingLevelAgl(prof0);
  if (fzl != null) marks.push({ p: pAtZ(prof0, fzl), label: `0 °C  ${ftk(fzl)} ft`, color: cssVar("--freeze") });
  if (ser.wbz[i] != null && wet(ser, i)) marks.push({ p: pAtZ(prof0, ser.wbz[i]), label: `Wet-bulb 0 °C  ${ftk(ser.wbz[i])} ft`, color: cssVar("--tw") });
  renderBanner(i, prof0); renderStrip(); renderInset(i, prof0);
  drawSkewT($("skewt"), series, { mode: compare ? "compare" : "single", T: c => T(c, 1), marks });
  $("skleg").innerHTML = compare
    ? series.map(s => `<span><i style="border-color:${s.color}"></i>${s.label}</span>`).join("") + `<span><i class="dash" style="border-color:var(--ink)"></i>Dew point</span><span><span class="sw" style="background:var(--dgz);opacity:.4"></span>Snow growth zone</span>`
    : `<span><i style="border-color:var(--t)"></i>Temperature</span><span><i style="border-color:var(--td)"></i>Dew point</span><span><i class="dot" style="border-color:var(--tw)"></i>Wet bulb</span><span><span class="sw" style="background:var(--warm);opacity:.4"></span>Above 0 °C</span><span><span class="sw" style="background:var(--dgz);opacity:.4"></span>Snow growth zone (−12 to −18 °C)</span>`;
  drawHodograph($("hodo"), series[0].prof, {});
  renderDiag(i);
  renderChecklist(i);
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
  let h = `<div class="cardhead"><h2>Winter Diagnostics</h2><span class="hint">${S.view === "compare" ? "Blend shown" : ""}</span></div>`;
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
            if (c.cw >= 20) svgEl("text", { x: c.x(i), y: c.t0 + 12.5, "text-anchor": "middle", class: "ax", fill: code === "PL" ? "#191919" : "#fff", "font-weight": 700, "font-size": 9 }, c.g, code); }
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
    h += `<div class="trow">${wet(base, i) ? PT[base.ptype[i]] : "Dry"} · ${n1(base.qpf[i], 2)} in/h<br>Snow ${n1(base.snow_cobb[i], 2)} in/h (Cobb ${n1(base.slr_cobb[i], 0)}:1)<br>850 hPa ${T(base.t850[i])} · DGZ ${Math.round((base.dgz_depth[i] || 0) * FT)} ft</div>`;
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
  $("theme").onclick = () => { const t = getTheme() === "dark" ? "light" : "dark"; try { localStorage.setItem("theme", t); } catch (e) { /* storage unavailable */ } applyTheme(t); renderAll(); };
  document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; renderAll(); });
  document.addEventListener("keydown", e => { if (e.target.tagName === "SELECT") return; if (e.key === "ArrowRight") setHour(S.i + 1); if (e.key === "ArrowLeft") setHour(S.i - 1); });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => S.st && renderAll());
  await loadStation(id);
}
init();
