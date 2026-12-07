"""Blend HRRR and RRFS columns and compute BUFKIT-style winter diagnostics for each station.

`blend_frames` mixes two model frames (weight = HRRR share). `analyze` turns one frame into, per station, a sounding (for the Skew-T and the
time-height section) and a set of scalar winter diagnostics (precipitation type, snow growth, snow-to-liquid ratio, warm nose, wet-bulb zero,
low-level jet, elevated instability ...). Everything is numpy; thermodynamics come from thermo.py.
"""
from __future__ import annotations

import numpy as np

import diag
import thermo as th
from fetch import FG_K, FG_LEVELS, LEVELS, MS_TO_KT
from grid import Lambert

PTYPES = ("SN", "PL", "ZR", "RA")                 # snow, sleet (ice pellets), freezing rain, rain
BLEND_WEIGHTS = (0, 25, 50, 75, 100)              # percent HRRR in each stored blend; 0 = RRFS alone, 100 = HRRR alone


# ----------------------------------------------------------------------------------------------------- blending
def blend_frames(hrrr, rrfs, w_hrrr: float):
    """Weighted mean of two frames (w_hrrr in 0..1). A model that is missing at this time gives way entirely to the other one."""
    if hrrr is None and rrfs is None:
        return None
    if hrrr is None:
        return rrfs
    if rrfs is None or w_hrrr >= 1.0:
        return hrrr
    if w_hrrr <= 0.0:
        return rrfs
    w = np.float32(w_hrrr)

    def mix(a, b):
        out = w * a + (1.0 - w) * b
        return np.where(np.isnan(a), b, np.where(np.isnan(b), a, out)).astype(np.float32)   # a field only one model has is kept as is

    fr = {k: mix(hrrr[k], rrfs[k]) for k in ("T", "RH", "U", "V", "OM")}
    fr["sfc"] = {k: mix(hrrr["sfc"][k], rrfs["sfc"][k]) for k in hrrr["sfc"]}
    fr["fg"] = {k: mix(hrrr["fg"][k], rrfs["fg"][k]) for k in hrrr["fg"]}
    return fr


# ----------------------------------------------------------------------------------------------------- helpers
def _rh_from_t_td(t, td):
    return np.clip(100.0 * th.es_water(td) / th.es_water(t), 0.5, 100.0)


def _level_index(p):
    """Index in the padded profile (surface = 0) of pressure level p."""
    return LEVELS.index(p) + 1


def precipitable_water_in(prof):
    """Precipitable water (in) of the whole column from the surface to the top level."""
    p, t, rh = prof["p"], prof["t"], prof["rh"]
    e = np.clip(rh, 0.5, 100.0) / 100.0 * th.es_water(t)
    q = 0.622 * e / (p - e)
    dp = p[:-1] - p[1:]                                  # hPa, zero for collapsed levels
    mm = np.sum(0.5 * (q[:-1] + q[1:]) * dp * 100.0 / th.G, axis=0)
    return (mm / 25.4).astype(np.float32)


def _interp_level(prof, key, p_target, ps):
    """Value of a profile field at a pressure level; NaN where that level is below ground."""
    a = prof[key][_level_index(p_target)]
    return np.where(ps - 1.0 > p_target, a, np.nan)


# ----------------------------------------------------------------------------------------------------- one frame
def analyze(frame: dict, qpf_in=None):
    """Sounding and diagnostics for every station of a frame.

    Returns (profiles, scalars): profiles is a list (one per station) of dict(p, z, t, td, tw, rh, u, v, om) lists, surface first, only levels above
    ground; scalars is a dict key -> float array (nst).
    """
    sfc = frame["sfc"]
    nst = sfc["t2"].shape[0]
    t2, d2, ps, zs = sfc["t2"][None], sfc["d2"][None], sfc["ps"][None], sfc["zs"][None]
    d2 = np.minimum(d2, t2)
    rh2 = _rh_from_t_td(t2, d2)
    p_lev = np.asarray(LEVELS, np.float32)
    col = lambda a: a[:, None, :]
    prof = th.build_profile(p_lev, col(frame["T"]), col(frame["RH"]), col(np.nan_to_num(frame["OM"], nan=0.0)), ps, zs, t2, rh2)
    p, t, rh, tw, z, dz, valid = prof["p"], prof["t"], prof["rh"], prof["tw"], prof["z"], prof["dz"], prof["valid"]
    u = np.concatenate([sfc["u10"][None, None, :], col(frame["U"])]).astype(np.float32)
    v = np.concatenate([sfc["v10"][None, None, :], col(frame["V"])]).astype(np.float32)
    u = np.where(np.concatenate([np.ones_like(valid[:1]), valid]), u, sfc["u10"][None, None, :])
    v = np.where(np.concatenate([np.ones_like(valid[:1]), valid]), v, sfc["v10"][None, None, :])
    zsfc = zs
    ps1 = ps

    # ---- precipitation type (revised Bourgouin on the wet-bulb profile)
    bo = th.bourgouin(prof)
    raw = np.stack([bo["rb_sn"], bo["rb_pl"], bo["rb_zr"], bo["rb_ra"]])          # (4, 1, nst)
    frac = 100.0 * raw / np.maximum(raw.sum(axis=0, keepdims=True), 1e-3)
    ptype_i = np.argmax(frac, axis=0)

    # ---- moisture, snow growth and snow-to-liquid ratio
    pw = precipitable_water_in(prof)
    dg = th.dgz_stats(t, rh, prof["om"], dz, pw)
    slr_cobb = th.cobb_slr(t, rh, prof["om"], dz)
    t_low = np.where(p >= 499.0, t, -80.0)                                      # Kuchera uses the warmest layer between the surface and 500 hPa
    slr_kuch = th.kuchera_slr(t_low)
    i850, i700, i500 = _level_index(850), _level_index(700), _level_index(500)
    thk = np.where((ps1 - 1.0 > 850.0), z[i700] - z[i850], np.nan)
    slr_kakq = np.where(np.isfinite(thk), th.kakq_slr(np.where(np.isfinite(thk), thk, 1500.0)), np.nan)
    snowfrac = frac[0] / 100.0
    qpf = np.zeros((1, nst), np.float32) if qpf_in is None else qpf_in[None]
    snow_cobb = qpf * slr_cobb * snowfrac
    snow_kuch = qpf * slr_kuch * snowfrac
    snow_10 = qpf * 10.0 * snowfrac

    # ---- thermal structure
    nose_t, nose_d = th.warm_nose(t, dz)
    wbz = diag.wetbulb_zero_agl(tw, z, zsfc)
    mlt = th.melting_level(t, z)
    ctt = th.cloud_top_temp(t, rh, dz)
    cold_d = diag.cold_layer_depth(t, z, zsfc)
    tmax_1km = diag.tmax_above_agl(t, z, zsfc)
    tw_max = np.max(tw, axis=0)
    rule_i = diag.rule_ptype(t[0], tw_max, cold_d, tmax_1km)
    wbz_hi = diag.highest_wetbulb_zero_agl(tw, z, zsfc)
    me = diag.melt_energies(prof)
    cape = diag.elevated_cape(prof)
    warm_tw = diag.elevated_warm_tw(tw, dz)
    thk_1000_850 = np.where(ps1 - 1.0 > 1000.0, (z[i850] - z[_level_index(1000)]) / 10.0, np.nan)        # dm

    # ---- stability, jet
    the7, the5 = th.theta_e(t[i700], rh[i700], p[i700]), th.theta_e(t[i500], rh[i500], p[i500])
    ok7, ok5 = ps1[0] - 1.0 > 700.0, ps1[0] - 1.0 > 500.0
    thetae_d = np.where(ok7 & ok5, the7 - the5, np.nan)                         # > 0: conditionally unstable between 700 and 500 hPa (banding, convective snow)
    lapse75 = np.where(ok7 & ok5, th.lapse_rate(t[i700], t[i500], z[i700], z[i500]), np.nan)
    spd = np.hypot(u, v) * MS_TO_KT
    low = (p >= 700.0) & np.concatenate([np.ones_like(valid[:1]), valid])
    spd_low = np.where(low, spd, -1.0)
    k = np.argmax(spd_low, axis=0)
    llj = np.take_along_axis(spd_low, k[None], 0)[0]
    llj_agl = np.take_along_axis(z, k[None], 0)[0] - zsfc[0]
    u850 = np.where(ps1[0] - 1.0 > 850.0, u[i850, 0] - u[0, 0], np.nan)
    v850 = np.where(ps1[0] - 1.0 > 850.0, v[i850, 0] - v[0, 0], np.nan)
    shear_sfc_850 = np.hypot(u850, v850) * MS_TO_KT

    ivt = diag.ivt(p, t, rh, u, v)
    fgen = diag.frontogenesis(frame["fg"], FG_LEVELS, ps[0], 2.0 * FG_K * Lambert.DX)              # (levels, stations)
    top = np.array([p <= 850 for p in FG_LEVELS])[:, None]                # headline value: 850 hPa and up, clear of boundary-layer and terrain effects
    fgm = np.where(np.isfinite(fgen) & top, fgen, -1e9)
    fg_ok = (fgm > -1e8).any(axis=0)
    fg_idx = np.argmax(fgm, axis=0)
    fg_max = np.where(fg_ok, fgen[fg_idx, np.arange(nst)], np.nan)
    fg_p = np.where(fg_ok, np.asarray(FG_LEVELS, np.float32)[fg_idx], np.nan)
    ssq = diag.snow_squall(prof, u, v, np.concatenate([np.ones_like(valid[:1]), valid]))

    wspd = np.hypot(sfc["u10"], sfc["v10"]) * MS_TO_KT
    wdir = (270.0 - np.degrees(np.arctan2(sfc["v10"], sfc["u10"]))) % 360.0

    def f(a):
        return np.asarray(a, np.float32).reshape(-1)[:nst] if np.ndim(a) < 2 else np.asarray(a[0], np.float32)

    sc = dict(
        t2=f(t2), td2=f(d2), tw2=f(tw[0]), rh2=f(rh2), wspd=f(wspd), wdir=f(wdir), gust=f(sfc["gust"] * MS_TO_KT),
        mslp=f(sfc["mslp"]), ps=f(ps), refc=f(sfc["refc"]), qpf=f(qpf), zs=f(zs),
        f_sn=f(frac[0]), f_pl=f(frac[1]), f_zr=f(frac[2]), f_ra=f(frac[3]), ptype=ptype_i[0],
        metw=f(bo["metw"]), retw=f(bo["retw"]), ice=f(bo["ice"]),
        wbz=f(wbz), mlt=f(mlt - zsfc), nose_t=f(nose_t), nose_d=f(nose_d), cldtop=f(ctt),
        dgz_depth=f(dg["dgz_depth"]), dgz_sat=f(dg["dgz_sat"]), dgz_rh=f(dg["dgz_rh"]), dgz_om=f(dg["dgz_omega"]), dgz_oprh=f(dg["dgz_oprh"]),
        slr_cobb=f(slr_cobb), slr_kuch=f(slr_kuch), slr_kakq=f(slr_kakq),
        snow_cobb=f(snow_cobb), snow_kuch=f(snow_kuch), snow_10=f(snow_10),
        pwat=f(pw), thk_850_700=f(thk),
        t925=f(_interp_level(prof, "t", 925, ps1[0])), t850=f(_interp_level(prof, "t", 850, ps1[0])),
        t700=f(_interp_level(prof, "t", 700, ps1[0])), t500=f(_interp_level(prof, "t", 500, ps1[0])),
        cold_depth=f(cold_d), tmax_1km=f(tmax_1km), tw_max=f(tw_max), rule=rule_i[0], wbz_hi=f(wbz_hi),
        me_sfc=f(me["me_sfc"]), me_elev=f(me["me_elev"]), re_sfc=f(me["re_sfc"]), cape=f(cape), ivt=f(ivt), warm_tw=f(warm_tw), thk_1000_850=f(thk_1000_850),
        thetae_d=f(thetae_d), lapse75=f(lapse75), llj=f(llj), llj_agl=f(llj_agl), shear_sfc_850=f(shear_sfc_850),
        fg850=f(fgen[FG_LEVELS.index(850)]), fg700=f(fgen[FG_LEVELS.index(700)]), fg_max=f(fg_max), fg_p=f(fg_p), fg=fgen,
        ssp=f(ssq["ssp"]), ssp_rh=f(ssq["ssp_rh"]), ssp_dte=f(ssq["ssp_dte"]), ssp_wind=f(ssq["ssp_wind"]),
    )

    # model categorical precipitation flags (blended flags are fractions) -> label
    flags = np.stack([sfc["csnow"], sfc["cicep"], sfc["cfrzr"], sfc["crain"]])
    flags = np.nan_to_num(flags, nan=0.0)
    mp = np.where(flags.max(axis=0) >= 0.5, np.argmax(flags, axis=0), -1)
    sc["mptype"] = mp

    # ---- soundings for the Skew-T / time-height display
    td = th.dewpoint_from_rh(t, rh)
    full_valid = np.concatenate([np.ones_like(valid[:1]), valid])
    profiles = []
    for s in range(nst):
        idx = np.nonzero(full_valid[:, 0, s])[0]
        profiles.append(dict(
            p=p[idx, 0, s], z=z[idx, 0, s], t=t[idx, 0, s], td=np.minimum(td[idx, 0, s], t[idx, 0, s]), tw=tw[idx, 0, s],
            rh=rh[idx, 0, s], u=u[idx, 0, s] * MS_TO_KT, v=v[idx, 0, s] * MS_TO_KT, om=prof["om"][idx, 0, s],
        ))
    return profiles, sc


def hourly_qpf_in(frame: dict):
    """Hourly liquid-equivalent precipitation (in) from a frame's last-hour accumulation (kg/m2 = mm)."""
    a = frame["sfc"]["apcp1"]
    return np.where(np.isfinite(a), np.maximum(a, 0.0) / 25.4, 0.0).astype(np.float32)


# ----------------------------------------------------------------------------------------------------- json
_ROUND = dict(
    t2=1, td2=1, tw2=1, rh2=0, wspd=0, wdir=0, gust=0, mslp=1, ps=1, refc=0, qpf=3, zs=0, f_sn=0, f_pl=0, f_zr=0, f_ra=0,
    metw=1, retw=1, ice=0, wbz=0, mlt=0, nose_t=1, nose_d=0, cldtop=1, dgz_depth=0, dgz_sat=0, dgz_rh=0, dgz_om=1, dgz_oprh=2,
    slr_cobb=1, slr_kuch=1, slr_kakq=1, snow_cobb=2, snow_kuch=2, snow_10=2, pwat=2, thk_850_700=0, t925=1, t850=1, t700=1, t500=1,
    cold_depth=0, tmax_1km=1, tw_max=1, wbz_hi=0, me_sfc=1, me_elev=1, re_sfc=1, cape=0, ivt=0, warm_tw=1, thk_1000_850=1,
    thetae_d=1, lapse75=1, llj=0, llj_agl=0, shear_sfc_850=0, ssp=2, ssp_rh=0, ssp_dte=1, ssp_wind=1,
    fg850=1, fg700=1, fg_max=1, fg_p=0,
)
PTYPE_LABEL = {i: n for i, n in enumerate(PTYPES)}


def _num(x, nd):
    if x is None or not np.isfinite(x):
        return None
    return round(float(x), nd) if nd else int(round(float(x)))


def series_to_json(sc: dict, s: int) -> dict:
    out = {k: _num(sc[k][s], nd) for k, nd in _ROUND.items()}
    out["fg"] = [_num(x, 1) for x in sc["fg"][:, s]]                      # frontogenesis by level (FG_LEVELS), K / 100 km / 3 h
    out["ptype"] = PTYPE_LABEL[int(sc["ptype"][s])]
    out["rule"] = PTYPE_LABEL[int(sc["rule"][s])]
    mp = int(sc["mptype"][s])
    out["mptype"] = PTYPE_LABEL[mp] if mp >= 0 else ""
    return out


def profile_to_json(pr: dict) -> dict:
    def r(a, nd):
        return [round(float(x), nd) if nd else int(round(float(x))) for x in a]
    return dict(p=r(pr["p"], 1), z=r(pr["z"], 0), t=r(pr["t"], 1), td=r(pr["td"], 1), tw=r(pr["tw"], 1), rh=r(pr["rh"], 0),
                u=r(pr["u"], 1), v=r(pr["v"], 1), om=r(pr["om"], 0))
