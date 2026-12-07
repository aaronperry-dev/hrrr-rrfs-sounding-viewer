"""Download one HRRR or RRFS forecast hour and pull out the model columns above the stations.

Only the GRIB messages that are needed are fetched, with HTTP byte-range requests guided by each file's .idx.
"""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

import thermo as th

HRRR_BASE = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com"
RRFS_BASE = "https://noaa-rrfs-ops-pds.s3.amazonaws.com"

# Pressure levels (hPa) of the soundings: every 25 hPa to 500, then 50 hPa spacing to 300 (cloud top, jet level).
LEVELS = list(range(1000, 499, -25)) + [450, 400, 350, 300]
# Frontogenesis: T and the grid-relative wind at four points around each station (west, east, south, north), FG_K grid cells away, each the mean
# of a 5 x 5 patch to take the noise off 3 km fields. The 2 * FG_K * 3 km baseline (about 60 km) is the scale that bands of snow are forced on.
FG_LEVELS = [925, 900, 850, 800, 750, 700, 650, 600]
FG_K = 10
FG_R = 2          # patch half-width: 5 x 5 mean, about 15 km
MS_TO_KT = 1.0 / 0.514444


def _hrrr_sfc(c, fh):
    return f"{HRRR_BASE}/hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfsfcf{fh:02d}.grib2"


def _hrrr_prs(c, fh):
    return f"{HRRR_BASE}/hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfprsf{fh:02d}.grib2"


def _rrfs_sfc(c, fh):
    return f"{RRFS_BASE}/rrfs.{c:%Y%m%d}/{c:%H}/rrfs.t{c:%H}z.2dfld.3km.f{fh:03d}.conus.grib2"


def _rrfs_prs(c, fh):
    return f"{RRFS_BASE}/rrfs.{c:%Y%m%d}/{c:%H}/rrfs.t{c:%H}z.prslev.3km.f{fh:03d}.conus.grib2"


MODELS = {
    "hrrr": dict(label="HRRR", sfc=_hrrr_sfc, prs=_hrrr_prs, mslp="MSLMA", w="VVEL"),
    "rrfs": dict(label="RRFS", sfc=_rrfs_sfc, prs=_rrfs_prs, mslp="MSLET", w="DZDT"),
}

# (key, GRIB variable, level text, kind). kind: inst = valid at the forecast hour, acc1 = last hour's accumulation.
SFC_FIELDS = [
    ("t2", "TMP", "2 m above ground", "inst"), ("d2", "DPT", "2 m above ground", "inst"),
    ("u10", "UGRD", "10 m above ground", "inst"), ("v10", "VGRD", "10 m above ground", "inst"),
    ("gust", "GUST", "surface", "inst"), ("ps", "PRES", "surface", "inst"), ("zs", "HGT", "surface", "inst"),
    ("mslp", None, "mean sea level", "inst"), ("refc", "REFC", "entire atmosphere*", "inst"),
    ("csnow", "CSNOW", "surface", "inst"), ("cicep", "CICEP", "surface", "inst"),
    ("cfrzr", "CFRZR", "surface", "inst"), ("crain", "CRAIN", "surface", "inst"),
    ("apcp1", "APCP", "surface", "acc1"),
]
ESSENTIAL = ("t2", "d2", "u10", "v10", "ps", "zs")


# ----------------------------------------------------------------------------------------------------- network
_SESSION = None


def session():
    global _SESSION
    if _SESSION is None:
        import requests
        from requests.adapters import HTTPAdapter
        s = requests.Session()
        s.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=24, max_retries=0))
        s.headers["User-Agent"] = "hrrr-rrfs-sounding-viewer (github pages build)"
        _SESSION = s
    return _SESSION


def http(method, url, retries=5, **kw):
    """requests with exponential backoff. 404 is returned, not raised."""
    last = None
    for a in range(retries):
        try:
            r = session().request(method, url, timeout=60, **kw)
            if r.status_code in (200, 206, 404):
                return r
            last = RuntimeError(f"HTTP {r.status_code} for {url}")
        except Exception as e:                       # noqa: BLE001 - every network error gets the same retry
            last = e
        time.sleep(min(20.0, 0.6 * 2 ** a))
    raise last


def exists(url):
    return http("HEAD", url).status_code == 200


def parse_idx(text):
    rows = []
    for line in text.strip().splitlines():
        p = line.split(":")
        if len(p) < 6:
            continue
        rows.append(dict(start=int(p[1]), var=p[3], level=p[4], ftype=p[5]))
    for a, b in zip(rows, rows[1:]):
        a["end"] = b["start"] - 1
    if rows:
        rows[-1]["end"] = None
    return rows


def _level_ok(want, have):
    return have.startswith(want[:-1]) if want.endswith("*") else have == want


def pick(rows, var, level, kind, fh):
    for r in rows:
        if r["var"] != var or not _level_ok(level, r["level"]):
            continue
        ft = r["ftype"]
        if kind == "inst" and (ft == f"{fh} hour fcst" or ft == "anl"):
            return r
        if kind == "acc1" and fh >= 1 and ft == f"{fh - 1}-{fh} hour acc fcst":
            return r
    return None


def fetch_msg(url, row):
    rng = f"bytes={row['start']}-{row['end']}" if row["end"] is not None else f"bytes={row['start']}-"
    r = http("GET", url, headers={"Range": rng})
    if r.status_code == 404:
        raise FileNotFoundError(url)
    return r.content


def decode_points(raw, jj, ii, nb=False):
    """Decode one GRIB message and return its values at the station cells.

    With nb=True also return the values at the four neighbour points used for frontogenesis, shape (4, stations): west, east, south, north,
    FG_K cells from the station, each a (2 FG_R + 1) square patch mean (x is the grid's i axis, y its j axis).
    """
    import pygrib
    a = np.ma.filled(pygrib.fromstring(raw).values.astype(np.float32), np.nan)
    centre = a[jj, ii]
    if not nb:
        return centre
    ny, nx = a.shape
    jj, ii = np.asarray(jj), np.asarray(ii)

    def patch(dj, di):
        acc = np.zeros(len(jj), np.float32)
        for pj in range(-FG_R, FG_R + 1):
            for pi in range(-FG_R, FG_R + 1):
                acc += a[np.clip(jj + dj + pj, 0, ny - 1), np.clip(ii + di + pi, 0, nx - 1)]
        return acc / float((2 * FG_R + 1) ** 2)
    return centre, np.stack([patch(0, -FG_K), patch(0, FG_K), patch(-FG_K, 0), patch(FG_K, 0)])


# ----------------------------------------------------------------------------------------------------- cycles
def cycle_time(now: datetime, back_hours: int) -> datetime:
    return now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=back_hours)


def hour_available(model: str, cycle: datetime, fh: int) -> bool:
    spec = MODELS[model]
    return exists(spec["prs"](cycle, fh) + ".idx") and exists(spec["sfc"](cycle, fh) + ".idx")


def find_cycles(model: str, now: datetime, horizon: int, lookback: int = 30):
    """Return [(cycle, available_hours)] newest first: the newest run with data, then up to two older 00/06/12/18Z runs (they run longer)."""
    found = []
    for back in range(lookback):
        c = cycle_time(now, back)
        if hour_available(model, c, 0):
            found.append(c)
            break
    if not found:
        return []
    for back in range(1, lookback):                           # older 00/06/12/18Z runs fill the hours the newest run has not reached yet (up to three runs)
        c = cycle_time(now, back)
        if len(found) < 3 and c.hour % 6 == 0 and c < found[-1] and hour_available(model, c, 0):
            found.append(c)
    out = []
    for c in found:
        hours = [0]
        with ThreadPoolExecutor(8) as ex:
            ok = list(ex.map(lambda fh: hour_available(model, c, fh), range(1, horizon + 1)))
        hours += [fh for fh, a in zip(range(1, horizon + 1), ok) if a]
        out.append((c, hours))
    return out


# ----------------------------------------------------------------------------------------------------- one forecast hour
def fetch_frame(model: str, cycle: datetime, fh: int, jj, ii, theta):
    """Columns above the stations for one forecast hour. Returns None if the hour is not (fully) published.

    jj, ii: station cell indices; theta: grid convergence angle (radians) at each station, to turn grid-relative winds into east/north.
    """
    spec = MODELS[model]
    sfc_url, prs_url = spec["sfc"](cycle, fh), spec["prs"](cycle, fh)
    r1, r2 = http("GET", sfc_url + ".idx"), http("GET", prs_url + ".idx")
    if r1.status_code != 200 or r2.status_code != 200:
        return None
    sfc_rows, prs_rows = parse_idx(r1.text), parse_idx(r2.text)
    jobs = []
    for key, var, level, kind in SFC_FIELDS:
        row = pick(sfc_rows, var or spec["mslp"], level, kind, fh)
        if row is not None:
            jobs.append((("s", key), sfc_url, row))
    for p in LEVELS:
        for tag, var in (("T", "TMP"), ("RH", "RH"), ("U", "UGRD"), ("V", "VGRD"), ("W", spec["w"])):
            row = pick(prs_rows, var, f"{p} mb", "inst", fh)
            if row is not None:
                jobs.append(((tag, p), prs_url, row))
    with ThreadPoolExecutor(12) as ex:
        blobs = list(ex.map(lambda j: fetch_msg(j[1], j[2]), jobs))
    raw, near = {}, {}
    for (name, _, _), b in zip(jobs, blobs):
        if name[0] in ("T", "U", "V") and name[1] in FG_LEVELS:
            raw[name], near[name] = decode_points(b, jj, ii, nb=True)
        else:
            raw[name] = decode_points(b, jj, ii)

    nst = len(jj)
    nan = np.full(nst, np.nan, np.float32)
    sfc = {k: raw.get(("s", k), nan.copy()) for k, *_ in SFC_FIELDS}
    miss = [k for k in ESSENTIAL if np.all(np.isnan(sfc[k]))]
    if miss:
        raise ValueError(f"{model} f{fh:03d}: missing essential surface fields {miss}")
    for tag in ("T", "RH", "U", "V"):
        gaps = [p for p in LEVELS if (tag, p) not in raw]
        if gaps:
            raise ValueError(f"{model} f{fh:03d}: missing {tag} on {gaps}")

    def stack(tag):
        return np.stack([raw.get((tag, p), nan) for p in LEVELS])

    T = stack("T") - th.T0
    U, V = th.grid_to_earth(stack("U"), stack("V"), theta[None, :])
    W = stack("W")
    p_col = np.asarray(LEVELS, np.float32)[:, None]
    if model == "hrrr":                                  # VVEL, Pa/s -> microbar/s
        OM = W * 10.0
    else:                                                # DZDT, m/s -> microbar/s
        OM = th.omega_from_w(W, T, p_col)
    u10, v10 = th.grid_to_earth(sfc["u10"], sfc["v10"], theta)
    gust = sfc["gust"]
    sfc.update(
        t2=sfc["t2"] - th.T0, d2=sfc["d2"] - th.T0, u10=u10, v10=v10, gust=gust, ps=sfc["ps"] / 100.0,
        mslp=sfc["mslp"] / 100.0, apcp1=sfc["apcp1"],
    )
    fg = {tag: np.stack([near.get((tag, p), np.full((4, nst), np.nan, np.float32)) for p in FG_LEVELS]) for tag in ("T", "U", "V")}   # (levels, 4, stations)
    return dict(T=T, RH=stack("RH"), U=U, V=V, OM=OM, sfc=sfc, fg=fg)


# ----------------------------------------------------------------------------------------------------- cache (json)
def frame_to_json(fr: dict) -> dict:
    def conv(a):
        return np.where(np.isfinite(a), np.round(a, 3), np.nan).tolist()
    out = {k: conv(v) for k, v in fr.items() if k not in ("sfc", "fg")}
    out["sfc"] = {k: conv(v) for k, v in fr["sfc"].items()}
    out["fg"] = {k: conv(v) for k, v in fr["fg"].items()}
    return out


def frame_from_json(d: dict) -> dict:
    def arr(x):
        return np.array(x, np.float32)           # None -> nan
    fr = {k: arr(v) for k, v in d.items() if k not in ("sfc", "fg")}
    fr["sfc"] = {k: arr(v) for k, v in d["sfc"].items()}
    fr["fg"] = {k: arr(v) for k, v in d["fg"].items()}
    return fr


def utc(y, m, d, h=0):
    return datetime(y, m, d, h, tzinfo=timezone.utc)
