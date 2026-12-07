"""Extra sounding diagnostics: rule-of-thumb precipitation type, melt/refreeze energies, elevated CAPE, integrated vapor transport.

Sources of the rules implemented here:
  * Haby, "Forecasting precipitation type from soundings" (theweatherprediction.com/habyhints/167): snow when every level from about 1 km AGL
    upward is below freezing (or the wet bulb is <= 0 degC at every level); a sub-freezing surface layer shallower than about 500 m under a warm
    nose favours freezing rain, a deeper one favours sleet; winter precipitation is elevated lifting, so parcels start at the top of the inversion.
  * Birk et al. (2021), as summarised by the Wasatch Weather Weenies post on skew-T precipitation-type diagnostics: surface melt, elevated melt and
    surface refreeze energies (J/kg); snow usually still reaches the ground with surface melt energy under 9.4 J/kg and almost never above 25.3 J/kg;
    the wet-bulb zero level is the highest level with a wet bulb of 0 degC; IVT >= 250 kg/m/s marks atmospheric-river-like moisture transport.
  * Stewart and King (1987), as summarised in W. Junker's WPC winter-weather slides: the mean wet bulb of the warm layer sets how far snow melts
    (under 1 degC it only partly melts and refreezes, 1-3 degC partial melting and usually sleet, over 3-4 degC it melts completely), and the
    cloud-top temperature says whether ice is present (warmer than -4 degC almost never without seeding, over half of clouds are all water at -9,
    about 75 % hold some ice at -14, nearly all by -18).
  * NOAA JetStream sample soundings: elevated objects start to ice at 0 degC and roads at about -2 degC.

All arrays are padded profiles of shape (L, 1, nst) with the surface at index 0 (see thermo.py).
"""
from __future__ import annotations

import numpy as np

import thermo as th

MELT_SNOW_OK = 9.4        # J/kg: below this snow usually reaches the ground
MELT_SNOW_GONE = 25.3     # J/kg: above this the chance of snow is under 1 %
COLD_LAYER_ZR_M = 500.0   # sub-freezing surface layer shallower than this under a warm nose: freezing rain
SNOW_ABOVE_M = 1000.0     # snow likely when everything from here (AGL) upward is below freezing


def cold_layer_depth(t, z, zsfc):
    """Depth (m) of the sub-freezing layer at the surface, up to the first level above 0 degC.

    0 where the surface is above freezing. NaN where no level of the profile is above freezing (the cold layer fills the whole column).
    """
    L = t.shape[0]
    shape = t.shape[1:]
    depth = np.full(shape, np.nan, np.float32)
    done = t[0] > 0
    depth = np.where(done, 0.0, depth)
    for i in range(1, L):
        a, b = t[i - 1], t[i]
        cross = (~done) & (a <= 0) & (b > 0)
        zc = z[i - 1] + (z[i] - z[i - 1]) * (0.0 - a) / np.where(cross, b - a, 1.0)
        depth = np.where(cross, zc - zsfc, depth)
        done |= cross
    return depth.astype(np.float32)


def tmax_above_agl(t, z, zsfc, agl=SNOW_ABOVE_M):
    """Warmest temperature (degC) at the levels at least `agl` metres above the ground (NaN if the column has none that high)."""
    mask = (z - zsfc) >= agl
    out = np.max(np.where(mask, t, -np.inf), axis=0)
    return np.where(np.isfinite(out), out, np.nan).astype(np.float32)


def wetbulb_zero_agl(tw, z, zsfc):
    """Height (m AGL) of the lowest wet-bulb 0 degC crossing above a warm surface; 0 where the surface wet bulb is already <= 0; NaN where the wet bulb
    stays above 0 degC through the whole profile."""
    found = tw[0] <= 0
    h = np.where(found, 0.0, np.nan).astype(np.float32)
    for i in range(1, tw.shape[0]):
        a, b = tw[i - 1], tw[i]
        cross = (~found) & (a > 0) & (b <= 0)
        zc = z[i - 1] + (z[i] - z[i - 1]) * a / np.where(cross, a - b, 1.0)
        h = np.where(cross, zc - zsfc, h)
        found |= cross
    return h.astype(np.float32)


def highest_wetbulb_zero_agl(tw, z, zsfc):
    """Height (m AGL) of the highest level where the wet bulb falls through 0 degC with height (Birk et al.'s wet-bulb zero); NaN when there is none."""
    h = np.full(tw.shape[1:], np.nan, np.float32)
    for i in range(1, tw.shape[0]):
        a, b = tw[i - 1], tw[i]
        cross = (a > 0) & (b <= 0)
        zc = z[i - 1] + (z[i] - z[i - 1]) * a / np.where(cross, a - b, 1.0)
        h = np.where(cross, zc - zsfc, h)
    return h


def melt_energies(prof):
    """Surface melt, elevated melt and surface refreeze energies (J/kg) from the wet-bulb profile (Birk et al. 2021 terms)."""
    en = th.melt_refreeze(prof["tw"], prof["dz"])
    return dict(me_sfc=en["surfw"] * th.ENERGY, me_elev=en["pe"] * th.ENERGY, re_sfc=en["ne_hw"] * th.ENERGY)


def rule_ptype(t_sfc, tw_max, cold_depth, tmax_1km):
    """Haby-style rule of thumb. Returns 0 snow, 1 sleet, 2 freezing rain, 3 rain (same order as analysis.PTYPES).

    snow:  nothing above freezing from 1 km AGL up (or the wet bulb is <= 0 everywhere), and the surface is not above freezing
    rain:  surface above freezing, and not an all-snow column
    sleet / freezing rain: sub-freezing surface under a warm layer; shallow (< 500 m) cold layer -> freezing rain, deeper -> sleet
    """
    all_snow = ((tmax_1km <= 0.0) | (tw_max <= 0.0)) & (t_sfc <= 1.0)
    warm_aloft = np.isfinite(cold_depth) & (cold_depth > 0)
    out = np.full(t_sfc.shape, 3, np.int8)
    cold_sfc = t_sfc <= 0.0
    out = np.where(cold_sfc & warm_aloft & (cold_depth < COLD_LAYER_ZR_M), 2, out)
    out = np.where(cold_sfc & warm_aloft & (cold_depth >= COLD_LAYER_ZR_M), 1, out)
    out = np.where(cold_sfc & ~warm_aloft, 0, out)
    out = np.where(all_snow, 0, out)
    return out


def elevated_warm_tw(tw, dz):
    """Depth-weighted mean wet-bulb temperature (degC) of the warm layer(s) above the first sub-freezing wet-bulb layer (Stewart and King's warm-layer
    wet bulb). NaN where there is no warm layer aloft."""
    shape = tw.shape[1:]
    cold_seen = tw[0] <= 0
    num = np.zeros(shape, np.float32)
    den = np.zeros(shape, np.float32)
    for i in range(1, tw.shape[0]):
        cold_seen = cold_seen | (tw[i - 1] <= 0)
        m = 0.5 * (tw[i - 1] + tw[i])
        w = cold_seen & (m > 0) & (dz[i] > 1.0)
        num += np.where(w, m * dz[i], 0.0)
        den += np.where(w, dz[i], 0.0)
    return np.where(den > 0, num / np.where(den > 0, den, 1.0), np.nan).astype(np.float32)


def ivt(p, t, rh, u, v):
    """Integrated vapor transport (kg/m/s) from the surface to the top of the profile; u, v in m/s (padded profile)."""
    e = np.clip(rh, 0.5, 100.0) / 100.0 * th.es_water(t)
    q = 0.622 * e / (p - e)
    dp = (p[:-1] - p[1:]) * 100.0
    qu = np.sum(0.25 * (q[:-1] + q[1:]) * (u[:-1] + u[1:]) * dp / th.G, axis=0)
    qv = np.sum(0.25 * (q[:-1] + q[1:]) * (v[:-1] + v[1:]) * dp / th.G, axis=0)
    return np.hypot(qu, qv).astype(np.float32)


# ----------------------------------------------------------------------------------------------------- elevated CAPE
CP, LV, EPS = 1004.0, 2.501e6, 0.622


def _moist_dtdp(t_k, p):
    """Saturated-adiabatic dT/dp (K/hPa)."""
    es = 6.112 * np.exp(17.67 * (t_k - th.T0) / (t_k - th.T0 + 243.5))
    rs = EPS * es / np.maximum(p - es, 1.0)
    num = (th.RD * t_k + LV * rs) / p
    den = CP + LV * LV * rs * EPS / (th.RD * t_k * t_k)
    return num / den


def elevated_cape(prof, depth_hpa=250.0):
    """CAPE (J/kg) of the most unstable parcel (highest theta-e) in the lowest `depth_hpa` above ground, lifted from where it sits.

    In a warm-nose or warm-advection sounding that is the top of the inversion, which is where winter precipitation is lifted from (Haby).
    Approximate: dry ascent to the LCL, then a saturated adiabat; no virtual-temperature or ice effects. For guidance on thundersnow and
    convective banding, not for severe-weather work.
    """
    p, t, rh, z, valid = prof["p"], prof["t"], prof["rh"], prof["z"], prof["valid"]
    L = p.shape[0]
    shape = p.shape[1:]
    lev_ok = np.concatenate([np.ones_like(valid[:1]), valid])
    cand = lev_ok & (p >= p[0] - depth_hpa)
    the = np.where(cand, th.theta_e(t, rh, p), -np.inf)
    k0 = np.argmax(the, axis=0)
    take = lambda a: np.take_along_axis(a, k0[None], 0)[0]
    tp = (take(t) + th.T0).astype(np.float64)                  # parcel temperature (K)
    pp = take(p).astype(np.float64)                            # parcel pressure (hPa)
    td = th.dewpoint_from_rh(take(t), np.clip(take(rh), 1.0, 100.0)) + th.T0
    tlcl = 1.0 / (1.0 / (td - 56.0) + np.log(tp / td) / 800.0) + 56.0
    plcl = pp * (tlcl / tp) ** (1.0 / 0.2854)
    cape = np.zeros(shape, np.float32)
    lfc = np.zeros(shape, bool)
    b_prev = np.zeros(shape, np.float64)
    steps = 8
    for i in range(1, L):
        active = (k0 < i) & lev_ok[i]
        dp = (p[i].astype(np.float64) - pp) / steps
        for _ in range(steps):
            pn = pp + dp
            dry_all = pn >= plcl
            dry_part = (pp > plcl) & (pn < plcl)
            t_dry = tp * (pn / pp) ** 0.2854
            t_at_lcl = tp * (plcl / pp) ** 0.2854
            t_part = t_at_lcl + _moist_dtdp(t_at_lcl, plcl) * (pn - plcl)
            t_wet = tp + _moist_dtdp(tp, pp) * (pn - pp)
            tn = np.where(dry_all, t_dry, np.where(dry_part, t_part, t_wet))
            tp = np.where(active, tn, tp)
            pp = np.where(active, pn, pp)
        env = t[i].astype(np.float64) + th.T0
        b = th.G * (tp - env) / env
        lfc |= active & (b > 0)
        dzl = (z[i] - z[i - 1]).astype(np.float64)
        area = np.maximum(0.5 * (b + b_prev), 0.0) * dzl
        cape += np.where(active & lfc, area, 0.0).astype(np.float32)
        b_prev = np.where(active, b, 0.0)
    return cape


# ----------------------------------------------------------------------------------------------------- snow squall parameter
SSP_LAYER_M = 2000.0


def snow_squall(prof, u, v, valid_full):
    """Snow Squall Parameter (SNSQ; Banacos et al. 2014, as used by SPC and NWS):

        SNSQ = ((0-2 km mean RH - 60 %) / 15 %) * ((4 - 2 km d(theta-e)) / 4) * (0-2 km mean wind speed / 9 m/s)

    RH and wind speed are averaged over the lowest 2 km above ground; d(theta-e) is theta-e at 2 km AGL minus theta-e at the ground (K, so a
    negative value is potential instability). The published sources give no limits on the terms. Here the RH and theta-e terms are floored at
    zero (otherwise two negative terms multiply into a false positive) and the wind term is floored at zero. u, v are in m/s.
    Arrays are (levels, 1, stations) with the surface first; returns dict of (stations,) float arrays: ssp, ssp_rh, ssp_dte, ssp_wind.
    """
    z, p, t, rh = prof["z"][:, 0, :], prof["p"][:, 0, :], prof["t"][:, 0, :], prof["rh"][:, 0, :]
    nst = z.shape[1]
    zg = np.linspace(0.0, SSP_LAYER_M, 41)
    out = {k: np.full(nst, np.nan, np.float32) for k in ("ssp", "ssp_rh", "ssp_dte", "ssp_wind")}
    for s in range(nst):
        ok = valid_full[:, 0, s] & np.isfinite(z[:, s]) & np.isfinite(t[:, s]) & np.isfinite(rh[:, s])
        if ok.sum() < 3:
            continue
        za = z[ok, s] - z[0, s]
        if za[-1] < SSP_LAYER_M:                                         # column does not reach 2 km above the ground
            continue
        o = np.argsort(za)
        za = za[o]
        at = lambda a: np.interp(zg, za, a[ok, s][o])
        pg = np.exp(np.interp(zg, za, np.log(p[ok, s][o])))
        tg, rg = at(t), np.clip(at(rh), 0.0, 100.0)
        the = th.theta_e(tg, rg, pg)
        dte = float(the[-1] - the[0])
        spd = np.hypot(at(u[:, 0, :]), at(v[:, 0, :]))
        rh_m, w_m = float(rg.mean()), float(spd.mean())
        out["ssp_rh"][s], out["ssp_dte"][s], out["ssp_wind"][s] = rh_m, dte, w_m
        out["ssp"][s] = max((rh_m - 60.0) / 15.0, 0.0) * max((4.0 - dte) / 4.0, 0.0) * max(w_m / 9.0, 0.0)
    return out


# ----------------------------------------------------------------------------------------------------- frontogenesis
FG_MIN_GRADIENT = 0.5e-5      # K/m (0.5 K per 100 km): weaker temperature gradients give meaningless frontogenesis


def frontogenesis(fg, p_levels, ps, baseline_m):
    """Petterssen two-dimensional kinematic frontogenesis of potential temperature, in K per 100 km per 3 h.

        F = -(1/|grad theta|) * [ theta_x^2 u_x + theta_x theta_y (v_x + u_y) + theta_y^2 v_y ]

    fg: dict of T (K), U, V (m/s, grid-relative), each (levels, 4, stations) at the west, east, south, north points; derivatives are centred
    differences over baseline_m. Positive is frontogenesis (a tightening temperature gradient), the forcing behind narrow bands of heavier snow.
    Levels below the ground are NaN. ps: surface pressure (hPa) per station.
    """
    p = np.asarray(p_levels, np.float64)[:, None]
    T, U, V = (np.asarray(fg[k], np.float64) for k in ("T", "U", "V"))
    theta = T * (1000.0 / p[:, :, None]) ** 0.2854
    d = lambda a, lo, hi: (a[:, hi] - a[:, lo]) / baseline_m              # west=0, east=1, south=2, north=3
    thx, thy = d(theta, 0, 1), d(theta, 2, 3)
    ux, vx, uy, vy = d(U, 0, 1), d(V, 0, 1), d(U, 2, 3), d(V, 2, 3)
    mag = np.hypot(thx, thy)
    with np.errstate(invalid="ignore", divide="ignore"):
        f = -(thx * (ux * thx + vx * thy) + thy * (uy * thx + vy * thy)) / mag
    f = np.where(mag < FG_MIN_GRADIENT, 0.0, f)
    f = f * 1.0e5 * 10800.0                                                # K/m/s -> K / 100 km / 3 h
    return np.where(p < np.asarray(ps, np.float64)[None, :] - 1.0, f, np.nan).astype(np.float32)
