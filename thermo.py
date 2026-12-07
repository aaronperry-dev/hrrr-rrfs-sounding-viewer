"""Winter-weather thermodynamics for model columns (numpy only, no I/O).

The functions below are taken unchanged from the author's mesoscale-winter-wx-analysis project so that point soundings and the
gridded maps give the same numbers. A *profile* is a stack of arrays with shape (L, ny, nx); for stations ny = 1 and nx = number
of stations. Index 0 is the surface, then the pressure levels upward; levels below ground are collapsed onto the surface.

Units: pressure hPa, temperature degC, height m, energy J/kg, omega microbar/s (negative = rising air).
"""
from __future__ import annotations

import numpy as np

G = 9.80665
RD = 287.04
T0 = 273.15
ENERGY = G / T0          # J/kg per (degC * m)

# Layer snow ratio by temperature (degC): the Cobb and Waldstreicher table as documented in the NWS MDL SLR write-up.
# Re-check the numbers against the paper before relying on them for anything but guidance.
COBB_T_C = np.array([-300, -30, -28, -26, -24, -22, -20, -18, -16, -14, -12, -10, -8, -6, -4, -2, 0, 1, 300], np.float32)
COBB_LSR = np.array([7.2, 7.2, 6.8, 7, 8.8, 12, 18, 23, 26, 22.5, 17.5, 12, 9.5, 9, 8.5, 7, 3, 0, 0], np.float32)
# NWS Wakefield (KAKQ) local study: SLR = -0.1621 * (850-700 hPa thickness, m) + 257.98
KAKQ_A, KAKQ_B = -0.1621, 257.98


def es_water(tc):
    """Saturation vapor pressure over water (hPa), Bolton (1980)."""
    return 6.112 * np.exp(17.67 * tc / (tc + 243.5))

def es_ice(tc):
    """Saturation vapor pressure over ice (hPa)."""
    return 6.112 * np.exp(22.46 * tc / (tc + 272.62))

def rh_ice(tc, rh):
    """Relative humidity (%) with respect to ice, from RH w.r.t. water.  Equal to RH at or above 0 degC."""
    ratio = np.where(tc < 0, es_water(tc) / es_ice(np.minimum(tc, 0.0)), 1.0)
    return rh * ratio

def wetbulb(tc, rh, p):
    """Wet-bulb temperature (degC).  Stull (2011) first guess refined by Newton steps on the psychrometer equation."""
    rh = np.clip(rh, 0.5, 100.0)
    e = rh / 100.0 * es_water(tc)
    tw = (tc * np.arctan(0.151977 * np.sqrt(rh + 8.313659)) + np.arctan(tc + rh) - np.arctan(rh - 1.676331)
          + 0.00391838 * rh ** 1.5 * np.arctan(0.023101 * rh) - 4.686035)
    for _ in range(3):
        a = 6.6e-4 * (1.0 + 1.15e-3 * tw)
        f = es_water(tw) - a * p * (tc - tw) - e
        fp = es_water(tw) * 17.67 * 243.5 / (tw + 243.5) ** 2 + a * p
        tw = tw - f / fp
    return np.minimum(tw, tc).astype(np.float32)

def theta_e(tc, rh, p):
    """Equivalent potential temperature (K), Bolton (1980) eq. 43."""
    tk = tc + T0
    e = np.clip(rh, 0.5, 100.0) / 100.0 * es_water(tc)
    r = 0.622 * e / (p - e)
    tl = 1.0 / (1.0 / (tk - 55.0) - np.log(np.clip(rh, 0.5, 100.0) / 100.0) / 2840.0) + 55.0
    return (tk * (1000.0 / (p - e)) ** (0.2854 * (1.0 - 0.28 * r)) * np.exp(r * (1.0 + 0.81 * r) * (3376.0 / tl - 2.54))).astype(np.float32)

def build_profile(p_lev, t_lev, rh_lev, om_lev, psfc, zsfc, t2, rh2):
    """Assemble the (L, ny, nx) profile described in the module docstring.

    p_lev: 1-D pressure levels (hPa, any order); t_lev, rh_lev, om_lev: (nl, ny, nx); psfc (hPa), zsfc (m), t2 (degC), rh2 (%): (ny, nx).
    Returns a dict with p, t, rh, om, z (m MSL), dz (m, layer below each level; dz[0] = 0), tw.
    """
    order = np.argsort(-np.asarray(p_lev, dtype=np.float64))
    p_lev = np.asarray(p_lev, dtype=np.float32)[order]
    t_lev, rh_lev, om_lev = t_lev[order], rh_lev[order], om_lev[order]
    nl = len(p_lev)
    ny, nx = psfc.shape
    valid = p_lev[:, None, None] < (psfc[None] - 1.0)
    p = np.empty((nl + 1, ny, nx), np.float32)
    t = np.empty_like(p)
    rh = np.empty_like(p)
    om = np.zeros_like(p)
    p[0], t[0], rh[0] = psfc, t2, rh2
    p[1:] = np.where(valid, p_lev[:, None, None], psfc[None])
    t[1:] = np.where(valid, t_lev, t2[None])
    rh[1:] = np.where(valid, rh_lev, rh2[None])
    om[1:] = np.where(valid, om_lev, 0.0)
    e = np.clip(rh, 0.5, 100.0) / 100.0 * es_water(t)
    q = 0.622 * e / (p - 0.378 * e)
    tv = (t + T0) * (1.0 + 0.61 * q)
    dz = np.zeros_like(p)
    dz[1:] = RD / G * 0.5 * (tv[:-1] + tv[1:]) * np.log(p[:-1] / p[1:])
    z = zsfc[None] + np.cumsum(dz, axis=0)
    tw = wetbulb(t, rh, p)
    return dict(p=p, t=t, rh=rh, om=om, z=z.astype(np.float32), dz=dz, tw=tw, valid=valid, order=order)

def _segments(a, b, dz):
    """Split each linear layer a->b (thickness dz) at its zero crossing.

    Returns ((sign_lo, area_lo), (sign_hi, area_hi)); areas are in degC*m, sign is +1/-1/0.  Non-crossing layers put everything in the lo segment.
    """
    cross = (a * b) < 0
    denom = np.where(cross, a - b, 1.0)
    f = np.where(cross, a / denom, 1.0)
    s_mid = np.sign(a + b)
    area_mid = 0.5 * (np.abs(a) + np.abs(b)) * dz
    sign_lo = np.where(cross, np.sign(a), s_mid)
    area_lo = np.where(cross, 0.5 * np.abs(a) * f * dz, area_mid)
    sign_hi = np.where(cross, np.sign(b), 0.0)
    area_hi = np.where(cross, 0.5 * np.abs(b) * (1.0 - f) * dz, 0.0)
    return (sign_lo, area_lo), (sign_hi, area_hi)

def melt_refreeze(tw, dz):
    """Wet-bulb melting and refreezing energies for Bourgouin-type precipitation-type diagnosis.

    Returns dict(surfw, pe, ne_hw) in degC*m: surface-based warm layer, elevated warm area (summed over layers above the surface warm layer), and the
    sub-freezing area between the surface (or the top of the surface warm layer) and the top of the highest warm layer.
    """
    L = tw.shape[0]
    shape = tw.shape[1:]
    in_run = tw[0] > 0
    surfw = np.zeros(shape, np.float32)
    pe = np.zeros(shape, np.float32)
    ne = np.zeros(shape, np.float32)
    ne_hw = np.zeros(shape, np.float32)
    for i in range(1, L):
        for sgn, area in _segments(tw[i - 1], tw[i], dz[i]):
            pos = (sgn > 0) & (area > 0)
            neg = (sgn < 0) & (area > 0)
            surfw += np.where(in_run & pos, area, 0.0)
            warm_aloft = (~in_run) & pos
            pe += np.where(warm_aloft, area, 0.0)
            ne_hw = np.where(warm_aloft, ne, ne_hw)
            in_run = in_run & ~neg
            ne += np.where(neg, area, 0.0)
    return dict(surfw=surfw, pe=pe, ne_hw=ne_hw)

def prob_ice(t, rh, dz, rh_min=75.0, min_depth=1000.0, max_gap=1500.0):
    """Probability (0-100) that ice nuclei are active, after Birk et al. (2021).

    A saturated layer (RH w.r.t. ice > 75 %) at least 1 km deep can produce precipitation; the coldest temperature in it sets the probability.  A dry
    gap deeper than 1.5 km cuts the column off, so cloud above it is ignored.
    """
    L = t.shape[0]
    shape = t.shape[1:]
    rhi = rh_ice(t, rh)
    run_depth = np.zeros(shape, np.float32)
    run_min = np.full(shape, np.inf, np.float32)
    gap = np.zeros(shape, np.float32)
    seen = np.zeros(shape, bool)
    connected = np.ones(shape, bool)
    best = np.full(shape, np.inf, np.float32)
    for i in range(L):
        sat = rhi[i] >= rh_min
        d = dz[i]
        ending = (~sat) & (run_depth > 0)
        good = ending & (run_depth >= min_depth) & connected
        best = np.where(good, np.minimum(best, run_min), best)
        seen |= ending
        run_depth = np.where(sat, run_depth + d, 0.0)
        run_min = np.where(sat, np.minimum(run_min, t[i]), np.inf)
        gap = np.where(sat, 0.0, np.where(seen, gap + d, 0.0))
        connected &= ~(gap > max_gap)
    good = (run_depth >= min_depth) & connected
    best = np.where(good, np.minimum(best, run_min), best)
    tc = np.where(np.isfinite(best), best, 0.0)
    mid = -0.065 * tc ** 4 - 3.1544 * tc ** 3 - 56.414 * tc ** 2 - 449.6 * tc - 1308.0
    pi = np.where(tc <= -15.0, 100.0, np.where(tc >= -7.0, 0.0, mid))
    pi = np.where(np.isfinite(best), pi, 0.0)
    return np.clip(pi, 0.0, 100.0).astype(np.float32)

def bourgouin(prof):
    """Revised Bourgouin (Birk et al. 2021) wet-bulb precipitation-type probabilities (%) plus the melting/refreezing energies (J/kg)."""
    tw, dz = prof["tw"], prof["dz"]
    en = melt_refreeze(tw, dz)
    metw = (en["surfw"] + en["pe"]) * ENERGY
    retw = en["ne_hw"] * ENERGY
    ice = prob_ice(prof["t"], prof["rh"], dz)
    fz_i = np.clip(-2.21 * retw + 0.2 * metw + 458.0, 0.0, 100.0)
    fz_i = np.where(metw < 5.0, fz_i * 0.2 * metw, fz_i)
    pl_i = np.where(metw > 0, np.clip(2.3 * retw - 42.0 * np.log(metw + 1.0) + 3.0, 0.0, 100.0), 0.0)
    sn_i = np.clip(1540.0 * np.exp(-0.29 * metw), 0.0, 100.0)
    fz = np.clip((100.0 - ice) + ice / 100.0 * fz_i, 0.0, 100.0)
    sfc_cold = tw[0] <= 0.0
    out = dict(
        rb_sn=ice / 100.0 * sn_i,
        rb_pl=ice / 100.0 * pl_i,
        rb_zr=np.where(sfc_cold, fz, 0.0),
        rb_ra=np.where(sfc_cold, 0.0, fz),
        metw=metw, retw=retw, ice=ice,
    )
    return {k: v.astype(np.float32) for k, v in out.items()}

def warm_nose(t, dz):
    """Elevated warm layer (dry-bulb > 0 degC above a sub-freezing level).  Returns (max temperature degC, depth m); NaN where there is none."""
    L = t.shape[0]
    shape = t.shape[1:]
    cold_below = t[0] <= 0
    tmax = np.full(shape, -np.inf, np.float32)
    depth = np.zeros(shape, np.float32)
    for i in range(1, L):
        a, b = t[i - 1], t[i]
        cold_below = cold_below | (a <= 0)
        warm = (b > 0) & cold_below
        tmax = np.where(warm, np.maximum(tmax, b), tmax)
        both_pos = (a > 0) & (b > 0)
        cross = (a * b) < 0
        frac_pos = np.where(both_pos, 1.0, np.where(cross, np.where(b > 0, b / np.where(cross, b - a, 1.0), a / np.where(cross, a - b, 1.0)), 0.0))
        depth += np.where(cold_below, frac_pos * dz[i], 0.0)
    has = np.isfinite(tmax) & (depth > 0)
    return np.where(has, tmax, np.nan).astype(np.float32), np.where(has, depth, np.nan).astype(np.float32)

def wetbulb_zero_agl(tw, z, zsfc):
    """Height (m AGL) of the lowest wet-bulb 0 degC crossing above a warm surface; 0 where the surface wet-bulb is already <= 0; capped at the profile top."""
    L = tw.shape[0]
    found = tw[0] <= 0
    h = np.zeros(tw.shape[1:], np.float32)
    for i in range(1, L):
        a, b = tw[i - 1], tw[i]
        cross = (~found) & (a > 0) & (b <= 0)
        zc = z[i - 1] + (z[i] - z[i - 1]) * a / np.where(cross, a - b, 1.0)
        h = np.where(cross, zc - zsfc, h)
        found |= cross
    top = z[-1] - zsfc
    return np.where(found, h, top).astype(np.float32)

def dgz_stats(t, rh, om, dz, pw_in, lo=-18.0, hi=-12.0, sat_rh=90.0):
    """Dendritic growth zone (-18 to -12 degC) diagnostics.

    Returns depth (m), saturated depth (m, RH >= 90 %), mean RH (%), depth-weighted mean omega (microbar/s) and OPRH = omega * PW(in) * RH(0-1),
    the omega-precipitable-water-RH product some WFOs map (more negative = better snow growth).  NaN where the layer is absent.
    """
    shape = t.shape[1:]
    depth = np.zeros(shape, np.float32)
    sat = np.zeros(shape, np.float32)
    rh_w = np.zeros(shape, np.float32)
    om_w = np.zeros(shape, np.float32)
    for i in range(1, t.shape[0]):
        a, b = t[i - 1], t[i]
        span = np.abs(b - a)
        inside = np.abs(np.clip(b, lo, hi) - np.clip(a, lo, hi))
        same = span < 1e-6
        frac = np.where(same, ((a >= lo) & (a <= hi)).astype(np.float32), inside / np.where(same, 1.0, span))
        d = frac * dz[i]
        rm = 0.5 * (rh[i - 1] + rh[i])
        omm = 0.5 * (om[i - 1] + om[i])
        depth += d
        sat += np.where(rm >= sat_rh, d, 0.0)
        rh_w += d * rm
        om_w += d * omm
    has = depth > 1.0
    safe = np.where(has, depth, 1.0)
    rh_m = np.where(has, rh_w / safe, np.nan)
    om_m = np.where(has, om_w / safe, np.nan)
    oprh = om_m * pw_in * rh_m / 100.0
    return dict(dgz_depth=np.where(has, depth, 0.0), dgz_sat=sat, dgz_rh=rh_m, dgz_omega=om_m, dgz_oprh=oprh)

def kuchera_slr(t, lo=3.0, hi=35.0):
    """Kuchera snow-to-liquid ratio from the warmest temperature (degC) between the surface and 500 hPa.

    12 + 2*(271.16 - Tmax) when Tmax > 271.16 K, otherwise 12 + (271.16 - Tmax) (Kuchera 2004; written out as Eq. 5 of Filipiak et al., submitted to JGR Atmospheres,
    which matches these coefficients).  Tmax is the warmest temperature in the lowest 500 hPa; the clamp to [3, 35] is this tool's choice.
    """
    tmax = np.max(t, axis=0) + T0
    slr = np.where(tmax > 271.16, 12.0 + 2.0 * (271.16 - tmax), 12.0 + (271.16 - tmax))
    return np.clip(slr, lo, hi).astype(np.float32)

def omega_from_w(w_ms, t_c, p_hpa):
    """Pressure velocity (microbar/s) from geometric vertical velocity w (m/s, up positive): omega = -rho g w."""
    rho = p_hpa * 100.0 / (RD * (t_c + T0))
    return (-rho * G * w_ms * 10.0).astype(np.float32)          # Pa/s -> microbar/s is x10

def grid_to_earth(u, v, theta):
    """Rotate grid-relative winds to east/north components.  theta (radians) is the convergence angle of the Lambert grid, n * (lon - lov), positive east of the central meridian."""
    return u * np.cos(theta) + v * np.sin(theta), v * np.cos(theta) - u * np.sin(theta)

def cloud_top_temp(t, rh, dz, rh_min=90.0):
    """Temperature (degC) at the highest saturated level (RH >= 90 %) of a padded profile, surface at index 0; NaN where no level is saturated.

    Only the column up to the top level supplied (500 hPa) is searched, so a deep cloud reports the temperature at 500 hPa, which is colder than any
    ice-nucleation threshold anyway.  Cloud top this warm or warmer than about -10 degC is where ice is scarce and freezing drizzle becomes possible.
    """
    top = np.full(t.shape[1:], np.nan, np.float32)
    for i in range(t.shape[0]):
        sat = (rh[i] >= rh_min) & ((dz[i] > 1.0) if i else True)
        top = np.where(sat, t[i], top)
    return top.astype(np.float32)

def cobb_slr(t, rh, om, dz, lo=3.0, hi=30.0, rhi_min=90.0):
    """Cobb and Waldstreicher style snow-to-liquid ratio from a padded profile (L, ny, nx), surface at index 0.

    Each layer gets a ratio from its mean temperature (COBB_LSR).  Only layers saturated with respect to ice (RHi >= 90 %) count.  They are weighted as in the published
    algorithm (Cobb and Waldstreicher 2005; written out as Eqs. 7 and 8 of Filipiak et al., submitted to JGR Atmospheres, for the NBM 4.1 version):

        WF  = w * (w / wmax)**2 * depth        w = layer-mean upward motion, wmax = the strongest ascent among the saturated layers of the column
        SLR = sum(SLR(T) * WF) / sum(WF)

    so the layer with the strongest ascent dominates (the weight grows as the cube of the ascent).  Where nothing is rising the saturated layers are averaged by depth,
    and where nothing is saturated the surface temperature sets the ratio.  Approximation: 25 hPa levels and the model's omega, not the operational algorithm's own
    sounding processing.  Clamped to [lo, hi].
    """
    shape = t.shape[1:]
    lsr_l, w_l, d_l = [], [], []
    wmax = np.zeros(shape, np.float32)
    for i in range(1, t.shape[0]):
        d = dz[i]
        tm = 0.5 * (t[i - 1] + t[i])
        rm = 0.5 * (rh[i - 1] + rh[i])
        rhi = np.where(tm < 0, rm * es_water(tm) / es_ice(np.minimum(tm, 0.0)), rm)
        sat = (rhi >= rhi_min) & (d > 1.0)
        w = np.maximum(-0.5 * (om[i - 1] + om[i]), 0.0) * sat
        wmax = np.maximum(wmax, w)
        lsr_l.append(np.interp(tm, COBB_T_C, COBB_LSR).astype(np.float32))
        w_l.append(w.astype(np.float32))
        d_l.append(np.where(sat, d, 0.0).astype(np.float32))
    num = np.zeros(shape, np.float32)
    den = np.zeros(shape, np.float32)
    num_s = np.zeros(shape, np.float32)
    den_s = np.zeros(shape, np.float32)
    inv = np.where(wmax > 0, 1.0 / np.where(wmax > 0, wmax, 1.0), 0.0)
    for lsr, w, d in zip(lsr_l, w_l, d_l):
        wf = w * (w * inv) ** 2 * d
        num += wf * lsr
        den += wf
        num_s += d * lsr
        den_s += d
    surf = np.interp(t[0], COBB_T_C, COBB_LSR)
    slr = np.where(den > 0, num / np.where(den > 0, den, 1.0), np.where(den_s > 0, num_s / np.where(den_s > 0, den_s, 1.0), surf))
    return np.clip(slr, lo, hi).astype(np.float32)

def kakq_slr(thk_850_700, lo=3.0, hi=40.0):
    """Snow-to-liquid ratio from the 850-700 hPa thickness (m), the linear relation of the NWS Wakefield local study; NaN where 850 hPa is underground."""
    return np.clip(KAKQ_A * thk_850_700 + KAKQ_B, lo, hi).astype(np.float32)

def melting_level(t, z):
    """Height (m MSL) of the highest level where the temperature falls through 0 degC with height: the radar bright band sits at or a little below it.

    NaN where there is no warm layer under cold air (snow all the way down, or above freezing through 500 hPa).
    """
    h = np.full(t.shape[1:], np.nan, np.float32)
    for i in range(1, t.shape[0]):
        a, b = t[i - 1], t[i]
        cross = (a > 0) & (b <= 0)
        zc = z[i - 1] + (z[i] - z[i - 1]) * a / np.where(cross, a - b, 1.0)
        h = np.where(cross, zc, h)
    return h

def dewpoint_from_rh(tc, rh):
    """Dew point (degC) from temperature and relative humidity with respect to water (Bolton inverse)."""
    e = np.maximum(np.asarray(rh, np.float64), 0.5) / 100.0 * es_water(np.asarray(tc, np.float64))
    x = np.log(e / 6.112)
    return (243.5 * x / (17.67 - x)).astype(np.float32)

def lapse_rate(t_lo, t_hi, z_lo, z_hi):
    """Environmental lapse rate (degC/km) between two levels; positive = temperature falls with height."""
    dzk = (z_hi - z_lo) / 1000.0
    return np.where(dzk > 0.05, (t_lo - t_hi) / np.where(dzk > 0.05, dzk, 1.0), np.nan).astype(np.float32)
