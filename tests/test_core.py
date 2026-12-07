"""Offline tests: synthetic soundings with known answers. Run with `pytest`."""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import analysis as an
import build
import diag
import fetch as fx
import thermo as th
from grid import Lambert

LV = np.asarray(fx.LEVELS, np.float32)


def z_km(p):                                   # standard-atmosphere-ish height, only used to build test temperatures
    return 44.3 * (1 - (p / 1013.25) ** 0.19)


def column(tsfc, kind):
    """(T degC, RH %) at the model levels for a 1000 hPa surface; kind picks the story."""
    if kind == "snow":                          # cold and saturated through the column
        t = tsfc - 6.5 * z_km(LV) + 6.5 * z_km(1000.0)
        rh = np.where(LV >= 450, 100.0, 70.0)
    elif kind == "zr":                          # thin cold layer under a warm nose, saturated
        pts_p = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650]
        pts_t = [tsfc, tsfc + 0.5, 0.5, 2.5, 3.0, 3.0, 1.0, -1.0, -4.0, -8.0]
        t = np.interp(-LV, [-p for p in pts_p], pts_t)
        t = np.where(LV < 650, -8.0 - 6.5 * (z_km(LV) - z_km(650.0)), t)
        rh = np.where(LV >= 450, 100.0, 70.0)
    else:                                       # rain: warm column
        t = tsfc - 6.0 * z_km(LV) + 6.0 * z_km(1000.0)
        rh = np.where(LV >= 450, 98.0, 70.0)
    return t.astype(np.float32), rh.astype(np.float32)


def make_frame(kinds_tsfc):
    n = len(kinds_tsfc)
    T = np.zeros((len(LV), n), np.float32)
    RH = np.zeros_like(T)
    for s, (kind, ts) in enumerate(kinds_tsfc):
        T[:, s], RH[:, s] = column(ts, kind)
    tsf = np.array([ts for _, ts in kinds_tsfc], np.float32)
    z = np.zeros(n, np.float32)
    sfc = dict(t2=tsf, d2=tsf - 0.3, u10=z + 3, v10=z + 3, gust=z + 8, ps=z + 1000.0, zs=z + 100.0, mslp=z + 1010.0, refc=z + 25.0,
               csnow=z, cicep=z, cfrzr=z, crain=z, apcp1=z + 2.5)
    nfg = len(fx.FG_LEVELS)
    fg = dict(T=np.full((nfg, 4, n), 270.0, np.float32), U=np.full((nfg, 4, n), 5.0, np.float32), V=np.full((nfg, 4, n), 5.0, np.float32))
    return dict(T=T, RH=RH, U=np.full_like(T, 5.0), V=np.full_like(T, 5.0), OM=np.full_like(T, -10.0), sfc=sfc, fg=fg)


# ------------------------------------------------------------------------------------------------ grid
def test_grid_corner_and_roundtrip():
    g = Lambert()
    j, i = g.nearest(21.138123, -122.719528)
    assert (int(j), int(i)) == (0, 0)
    lat, lon = g.latlon(*g.nearest(43.99, -70.95))
    assert abs(lat - 43.99) < 0.03 and abs(lon + 70.95) < 0.05           # within half a 3 km cell
    assert abs(g.convergence(-97.5)) < 1e-9 and g.convergence(-70.0) > 0   # east of the central meridian rotates positively


def test_off_grid_raises():
    with pytest.raises(ValueError):
        Lambert().nearest(60.0, -70.0)


def test_wind_rotation_preserves_speed():
    u, v = th.grid_to_earth(np.float32(10), np.float32(0), 0.3)
    assert abs(np.hypot(u, v) - 10) < 1e-5


# ------------------------------------------------------------------------------------------------ analysis
def test_precip_types_for_known_soundings():
    fr = make_frame([("snow", -8.0), ("zr", -3.0), ("rain", 6.0)])
    prof, sc = an.analyze(fr, np.array([0.1, 0.1, 0.1], np.float32))
    pt = [an.PTYPES[k] for k in sc["ptype"]]
    rule = [an.PTYPES[k] for k in sc["rule"]]
    assert pt[0] == "SN" and rule[0] == "SN"
    assert pt[2] == "RA" and rule[2] == "RA"
    assert pt[1] in ("ZR", "PL") and rule[1] in ("ZR", "PL")          # warm nose over a sub-freezing surface layer
    assert sc["nose_t"][1] > 2.5 and np.isnan(sc["nose_t"][0])
    assert sc["cold_depth"][1] > 0 and sc["cold_depth"][1] < 1000
    assert sc["f_sn"][0] > 90 and sc["f_ra"][2] > 90
    assert np.allclose(sc["f_sn"] + sc["f_pl"] + sc["f_zr"] + sc["f_ra"], 100, atol=1)


def test_warm_column_has_no_wetbulb_zero():
    fr = make_frame([("rain", 12.0), ("snow", -8.0), ("rain", 12.0)])
    fr["T"][:, 0] = 15.0                                                 # warm at every level: the wet bulb never reaches 0 degC
    _, sc = an.analyze(fr)
    assert np.isnan(sc["wbz"][0])
    assert sc["wbz"][1] == 0                                             # cold surface: the wet-bulb zero is the ground
    assert 1000 < sc["wbz"][2] < 3500                                    # an ordinary lapse rate reaches 0 degC wet bulb a few km up


def test_snow_is_gated_by_snow_share_and_ratio():
    fr = make_frame([("snow", -8.0), ("rain", 6.0)])
    _, sc = an.analyze(fr, np.array([0.1, 0.1], np.float32))
    assert sc["snow_cobb"][0] > 0.5 and sc["snow_cobb"][1] < 0.05        # 0.1 in liquid, about 10:1 or better in the snow column, none in the rain
    assert 3 <= sc["slr_kuch"][0] <= 35


def test_profiles_are_ground_clipped_and_json_safe():
    fr = make_frame([("snow", -8.0)])
    fr["sfc"]["ps"] = np.array([900.0], np.float32)                      # a mountain: levels below 900 hPa are underground
    prof, sc = an.analyze(fr)
    assert prof[0]["p"][0] == pytest.approx(900.0) and prof[0]["p"][1] < 900
    out = {"s": an.series_to_json(sc, 0), "p": an.profile_to_json(prof[0])}
    json.dumps(out, allow_nan=False)                                     # NaN must have become null


# ------------------------------------------------------------------------------------------------ blend
def test_blend_weights_and_fallbacks():
    a = make_frame([("snow", -8.0)])
    b = make_frame([("snow", -4.0)])
    mid = an.blend_frames(a, b, 0.5)
    assert mid["sfc"]["t2"][0] == pytest.approx(-6.0)
    assert an.blend_frames(a, b, 1.0) is a and an.blend_frames(a, b, 0.0) is b
    assert an.blend_frames(a, None, 0.25) is a and an.blend_frames(None, b, 0.75) is b
    assert an.blend_frames(None, None, 0.5) is None
    b["sfc"]["gust"] = np.array([np.nan], np.float32)                    # a field only one model has is kept
    assert an.blend_frames(a, b, 0.5)["sfc"]["gust"][0] == pytest.approx(8.0)


# ------------------------------------------------------------------------------------------------ diagnostics
def test_elevated_cape_stable_vs_unstable():
    def prof(tsfc, lapse):
        t = (tsfc - lapse * (1000 - LV) / 100.0).astype(np.float32)[:, None, None]
        rh = np.full_like(t, 95.0)
        return th.build_profile(LV, t, rh, np.zeros_like(t), np.array([[1000.0]], np.float32), np.zeros((1, 1), np.float32),
                                np.array([[tsfc]], np.float32), np.array([[95.0]], np.float32))
    assert diag.elevated_cape(prof(0.0, 5.0))[0, 0] == 0
    assert diag.elevated_cape(prof(15.0, 9.0))[0, 0] > 500


def test_rule_of_thumb_decisions():
    f = lambda *a: diag.rule_ptype(*[np.array([x], np.float32) for x in a])[0]
    assert f(-3.0, -2.0, np.nan, -10.0) == 0          # all below freezing: snow
    assert f(5.0, 3.0, 0.0, 4.0) == 3                 # warm surface: rain
    assert f(-3.0, 3.0, 300.0, 3.0) == 2              # thin cold layer under warm nose: freezing rain
    assert f(-3.0, 3.0, 1500.0, 3.0) == 1             # deep cold layer: sleet


def test_cold_layer_depth_interpolates():
    t = np.array([-4.0, -2.0, 2.0], np.float32)[:, None, None]
    z = np.array([100.0, 600.0, 1100.0], np.float32)[:, None, None]
    assert diag.cold_layer_depth(t, z, np.array([[100.0]], np.float32))[0, 0] == pytest.approx(750.0)   # zero crossing 750 m above the ground


def test_ivt_scales_with_wind():
    t = np.full((3, 1, 1), 5.0, np.float32)
    p = np.array([1000.0, 900.0, 800.0], np.float32)[:, None, None]
    rh = np.full_like(t, 90.0)
    lo = diag.ivt(p, t, rh, np.full_like(t, 5.0), np.zeros_like(t))[0, 0]
    hi = diag.ivt(p, t, rh, np.full_like(t, 10.0), np.zeros_like(t))[0, 0]
    assert hi == pytest.approx(2 * lo, rel=1e-4)


# ------------------------------------------------------------------------------------------------ run stitching
def test_plan_frames_prefers_newest_run_and_fills_gaps():
    c1 = datetime(2026, 12, 7, 0, tzinfo=timezone.utc)
    c0 = c1 - timedelta(hours=6)
    plan = build.plan_frames("rrfs", [(c1, [0, 1, 2]), (c0, list(range(0, 13)))], 8)
    assert plan[c1] == (c1, 0) and plan[c1 + timedelta(hours=2)] == (c1, 2)
    assert plan[c1 + timedelta(hours=3)] == (c0, 9) and plan[c1 + timedelta(hours=6)] == (c0, 12)
    assert c1 + timedelta(hours=7) not in plan                            # the older run ends at f12
    assert min(plan) == c1 and max(plan) <= c1 + timedelta(hours=8)       # nothing before the newest run's start


def test_station_signature_changes_with_stations():
    a = [dict(id="A", lat=43.0, lon=-70.0)]
    b = [dict(id="A", lat=43.0, lon=-70.0), dict(id="B", lat=44.0, lon=-71.0)]
    assert build.station_signature(a) != build.station_signature(b) and build.station_signature(a) == build.station_signature(list(a))


def test_stations_file_is_valid_and_on_grid():
    st = json.load(open(os.path.join(os.path.dirname(__file__), "..", "stations.json")))
    ids = [s["id"] for s in st]
    assert len(ids) == len(set(ids)) and "KIZG" in ids
    Lambert().nearest(np.array([s["lat"] for s in st]), np.array([s["lon"] for s in st]))


def test_snow_squall_parameter():
    def run(tsfc, lapse, rh, wind):
        t = (tsfc - lapse * (1000 - LV) / 100.0).astype(np.float32)[:, None, None]
        r = np.full_like(t, rh)
        prof = th.build_profile(LV, t, r, np.zeros_like(t), np.array([[1000.0]], np.float32), np.zeros((1, 1), np.float32),
                                np.array([[tsfc]], np.float32), np.array([[rh]], np.float32))
        u = np.full(prof["p"].shape, wind, np.float32)
        ok = np.ones(prof["p"].shape, bool)
        return diag.snow_squall(prof, u, np.zeros_like(u), ok)
    hot = run(-3.0, 8.0, 95.0, 15.0)                       # moist, steep low-level lapse rate, strong wind: favorable
    assert hot["ssp_dte"][0] < 0 and hot["ssp"][0] > 1.0
    assert hot["ssp"][0] == pytest.approx(((hot["ssp_rh"][0] - 60) / 15) * ((4 - hot["ssp_dte"][0]) / 4) * (hot["ssp_wind"][0] / 9), rel=1e-3)
    assert run(-3.0, 8.0, 95.0, 2.0)["ssp"][0] < hot["ssp"][0] / 4          # light wind
    assert run(-3.0, 8.0, 50.0, 15.0)["ssp"][0] == 0.0                      # dry low levels: the RH term is floored at zero
    assert run(-3.0, 2.0, 95.0, 15.0)["ssp"][0] < 1.0                       # stable column (theta-e increases with height)


def test_frontogenesis_analytic_and_masks():
    base = 2.0 * fx.FG_K * 3000.0                                          # baseline between the neighbour points
    nl = len(fx.FG_LEVELS)
    def field(dT_dx, du_dx, ps=1000.0):
        T = np.full((nl, 4, 1), 270.0, np.float32)
        U, V = np.zeros_like(T), np.zeros_like(T)
        T[:, 1] += dT_dx * base / 2; T[:, 0] -= dT_dx * base / 2           # temperature rises toward +x
        U[:, 1] += du_dx * base / 2; U[:, 0] -= du_dx * base / 2
        return dict(T=T, U=U, V=V), np.array([ps])
    fg, ps = field(2e-5, -1e-5)                                            # warm air to the east, flow converging in x: frontogenesis
    f = diag.frontogenesis(fg, fx.FG_LEVELS, ps, base)
    theta_x = 2e-5 * (1000.0 / 850.0) ** 0.2854
    assert f[fx.FG_LEVELS.index(850), 0] == pytest.approx(theta_x * 1e-5 * 1.08e9, rel=1e-3)      # F = |theta_x| * (-u_x)
    fg, ps = field(2e-5, +1e-5)                                            # diverging flow: frontolysis
    assert diag.frontogenesis(fg, fx.FG_LEVELS, ps, base)[2, 0] < 0
    fg, ps = field(0.0, -1e-5)                                             # no temperature gradient: nothing to sharpen
    assert diag.frontogenesis(fg, fx.FG_LEVELS, ps, base)[2, 0] == 0.0
    fg, ps = field(2e-5, -1e-5, ps=800.0)                                  # levels below the ground are NaN
    f = diag.frontogenesis(fg, fx.FG_LEVELS, ps, base)
    assert np.isnan(f[fx.FG_LEVELS.index(850), 0]) and np.isfinite(f[fx.FG_LEVELS.index(700), 0])
    sc = an.analyze(make_frame([("snow", -5.0)]), np.zeros(1, np.float32))[1]
    assert sc["fg"].shape == (nl, 1) and np.isfinite(sc["fg850"]).all()
    assert len(an.series_to_json(sc, 0)["fg"]) == nl
