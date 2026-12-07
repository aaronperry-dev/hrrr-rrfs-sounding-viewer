#!/usr/bin/env python3
"""Build the data files of the HRRR + RRFS sounding page.

For every station in stations.json this downloads the newest HRRR and RRFS runs (only the GRIB fields needed, by byte range), pulls out the model
column above the station, blends the two models at five weights, runs the winter diagnostics (analysis.py) and writes one JSON file per station
plus index.json. The page (index.html + app.js) reads those files; there is no server.

    python build.py --out site/data                  # newest runs, 48 h
    python build.py --out site/data --hours 12 --stations KIZG,KPWM --procs 2     # quick local test
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

import analysis as an
import fetch as fx
from grid import Lambert

FORMAT_VERSION = 3


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%MZ")


def load_stations(path: str, only=None):
    st = json.loads(Path(path).read_text())
    if only:
        keep = {s.strip().upper() for s in only.split(",")}
        st = [s for s in st if s["id"].upper() in keep]
    if not st:
        raise SystemExit("no stations selected")
    return st


def station_signature(stations) -> str:
    key = json.dumps([(s["id"], round(s["lat"], 4), round(s["lon"], 4)) for s in stations]) + str(fx.LEVELS) + str(FORMAT_VERSION)
    return hashlib.sha1(key.encode()).hexdigest()[:10]


# ----------------------------------------------------------------------------------------------------- planning
def plan_frames(model: str, cycles, horizon: int):
    """valid time -> (cycle, forecast hour): the newest run that has the hour, for valid times from the newest run's start to start + horizon."""
    if not cycles:
        return {}
    start = cycles[0][0]
    end = start + timedelta(hours=horizon)
    out = {}
    for cycle, hours in cycles:                              # newest first; older runs only fill what is not yet covered
        for fh in hours:
            valid = cycle + timedelta(hours=fh)
            if start <= valid <= end and valid not in out:
                out[valid] = (cycle, fh)
    return out


def _work(args):
    model, cycle, fh, jj, ii, theta, cache_file = args
    last = None
    for attempt in range(3):
        try:
            fr = fx.fetch_frame(model, cycle, fh, jj, ii, theta)
            if fr is None:
                return (model, cycle, fh, None, "not published")
            Path(cache_file).parent.mkdir(parents=True, exist_ok=True)
            with gzip.open(cache_file, "wt") as f:
                json.dump(fx.frame_to_json(fr), f)
            return (model, cycle, fh, cache_file, None)
        except Exception as e:                               # noqa: BLE001 - report and retry, never crash the whole build for one hour
            last = f"{type(e).__name__}: {e}"
            time.sleep(5 * (attempt + 1))
    return (model, cycle, fh, None, last)


def load_cached(path):
    with gzip.open(path, "rt") as f:
        return fx.frame_from_json(json.load(f))


# ----------------------------------------------------------------------------------------------------- main
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="site/data")
    ap.add_argument("--stations", default="stations.json")
    ap.add_argument("--only", default=None, help="comma-separated station ids (testing)")
    ap.add_argument("--cache", default="cache")
    ap.add_argument("--hours", type=int, default=48, help="forecast horizon in hours from the newest run's start")
    ap.add_argument("--procs", type=int, default=4)
    ap.add_argument("--models", default="hrrr,rrfs")
    ap.add_argument("--now", default=None, help="pretend it is this UTC time, YYYYMMDDHH (testing)")
    ap.add_argument("--live", default=None, help="URL of the deployed site: if its data was built from the same frames, build nothing (scheduled polls)")
    args = ap.parse_args(argv)

    stations = load_stations(args.stations, args.only)
    grid = Lambert()
    lats = np.array([s["lat"] for s in stations])
    lons = np.array([s["lon"] for s in stations])
    jj, ii = grid.nearest(lats, lons)
    theta = grid.convergence(lons).astype(np.float32)
    glat, glon = grid.latlon(jj, ii)
    now = (datetime.strptime(args.now, "%Y%m%d%H").replace(tzinfo=timezone.utc) if args.now else datetime.now(timezone.utc))
    models = [m for m in args.models.split(",") if m in fx.MODELS]
    cache_dir = Path(args.cache) / station_signature(stations)

    plans, runs = {}, {}
    for m in models:
        cyc = fx.find_cycles(m, now, args.hours)
        plans[m] = plan_frames(m, cyc, args.hours)
        runs[m] = [dict(init=iso(c), hours=len(h), last_fh=max(h)) for c, h in cyc]
        print(f"{m}: " + ", ".join(f"{iso(c)} ({len(h)} h)" for c, h in cyc) if cyc else f"{m}: no run found", flush=True)
    starts = [min(p) for p in plans.values() if p]
    if starts:                                               # the timeline begins at the newest of the models' newest runs; earlier hours are history
        gstart = max(starts)
        plans = {m: {v: x for v, x in p.items() if v >= gstart} for m, p in plans.items()}
    if not any(plans.values()):
        print("no model data available", file=sys.stderr)
        _set_output("built", "false")
        return 1

    # ---- nothing new since the deployed site was built? then there is nothing to do
    sig = hashlib.sha1((station_signature(stations) + json.dumps(sorted((m, iso(c), fh) for m in models for (c, fh) in plans[m].values()))).encode()).hexdigest()[:16]
    if args.live and live_signature(args.live) == sig:
        print(f"deployed site is up to date ({sig}); nothing to build", flush=True)
        _set_output("built", "false")
        return 0

    # ---- download what the cache does not have
    jobs, files = [], {}
    for m in models:
        for valid, (cycle, fh) in plans[m].items():
            cf = cache_dir / f"{m}_{cycle:%Y%m%d%H}_f{fh:03d}.json.gz"
            files[(m, valid)] = (cf, cycle, fh)
            if not cf.exists():
                jobs.append((m, cycle, fh, jj, ii, theta, str(cf)))
    print(f"{len(files)} frames planned, {len(jobs)} to download", flush=True)
    failed = []
    if jobs:
        t0 = time.time()
        with ProcessPoolExecutor(args.procs) as ex:
            for n, (m, cycle, fh, path, err) in enumerate(ex.map(_work, jobs), 1):
                if err:
                    failed.append((m, iso(cycle), fh, err))
                    print(f"  skipped {m} {iso(cycle)} f{fh:03d}: {err}", flush=True)
                if n % 10 == 0 or n == len(jobs):
                    print(f"  {n}/{len(jobs)} frames, {time.time() - t0:.0f} s", flush=True)

    # ---- collect frames by valid time
    by_time = {}
    for (m, valid), (cf, cycle, fh) in files.items():
        if cf.exists():
            by_time.setdefault(valid, {})[m] = (load_cached(cf), cycle, fh)
    times = sorted(by_time)
    if not times:
        print("every frame failed", file=sys.stderr)
        _set_output("built", "false")
        return 1
    print(f"{len(times)} valid times, {iso(times[0])} to {iso(times[-1])}", flush=True)

    # ---- blend and analyze
    nst = len(stations)
    per_station = [dict(variants={str(w): dict(series=[], prof=[]) for w in an.BLEND_WEIGHTS}, models=[], run={m: [] for m in models}) for _ in stations]
    elev = {m: None for m in models}
    for t in times:
        got = {m: by_time[t].get(m) for m in models}
        fr_h = got.get("hrrr")[0] if got.get("hrrr") else None
        fr_r = got.get("rrfs")[0] if got.get("rrfs") else None
        for m in models:
            if got[m] and elev[m] is None:
                elev[m] = got[m][0]["sfc"]["zs"]
        for w in an.BLEND_WEIGHTS:
            fr = an.blend_frames(fr_h, fr_r, w / 100.0)
            profiles, sc = an.analyze(fr, an.hourly_qpf_in(fr))
            for s in range(nst):
                v = per_station[s]["variants"][str(w)]
                v["series"].append(an.series_to_json(sc, s))
                v["prof"].append(an.profile_to_json(profiles[s]))
        for s in range(nst):
            per_station[s]["models"].append((1 if fr_h is not None else 0) | (2 if fr_r is not None else 0))
            for m in models:
                per_station[s]["run"][m].append(None if not got[m] else f"{got[m][1]:%d/%HZ} f{got[m][2]:02d}")

    # ---- write
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.json"):
        old.unlink()
    index_stations = []
    for s, st in enumerate(stations):
        series_keys = list(per_station[s]["variants"]["50"]["series"][0].keys())
        variants = {}
        for w, v in per_station[s]["variants"].items():
            variants[w] = dict(series={k: [r[k] for r in v["series"]] for k in series_keys}, prof=v["prof"])
        doc = dict(
            id=st["id"], name=st["name"], lat=st["lat"], lon=st["lon"], grid_lat=round(float(glat[s]), 3), grid_lon=round(float(glon[s]), 3),
            elev={m: (None if elev[m] is None else round(float(elev[m][s]))) for m in models},
            times=[iso(t) for t in times], models=per_station[s]["models"], run=per_station[s]["run"], variants=variants,
        )
        (out / f"{st['id']}.json").write_text(json.dumps(doc, separators=(",", ":"), allow_nan=False))
        index_stations.append(dict(id=st["id"], name=st["name"], lat=st["lat"], lon=st["lon"], grid_lat=doc["grid_lat"], grid_lon=doc["grid_lon"], elev=doc["elev"]))
    index = dict(
        version=FORMAT_VERSION, generated=iso(datetime.now(timezone.utc)), default=("KIZG" if any(s["id"] == "KIZG" for s in stations) else stations[0]["id"]),
        signature=sig, stations=index_stations, weights=list(an.BLEND_WEIGHTS), levels=fx.LEVELS, fg_levels=fx.FG_LEVELS, fg_km=2 * fx.FG_K * 3, times=[iso(t) for t in times],
        models={m: dict(label=fx.MODELS[m]["label"], runs=runs[m]) for m in models}, failed=failed,
    )
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    size = sum(f.stat().st_size for f in out.glob("*.json"))
    print(f"wrote {nst} stations, {size / 1e6:.1f} MB to {out}", flush=True)
    _prune(Path(args.cache), now)
    _set_output("built", "true")
    return 0


def live_signature(site_url: str):
    """Signature recorded in the deployed site's data/index.json, or None if it cannot be read."""
    try:
        r = fx.session().get(site_url.rstrip("/") + "/data/index.json", timeout=30)
        return r.json().get("signature") if r.status_code == 200 else None
    except Exception:                                        # noqa: BLE001 - no usable live site means build
        return None


def _prune(cache_root: Path, now: datetime, keep_hours: int = 72):
    """Delete cached frames from runs older than keep_hours, and cache folders of other station lists."""
    if not cache_root.exists():
        return
    cutoff = now - timedelta(hours=keep_hours)
    for f in cache_root.glob("*/*.json.gz"):
        try:
            c = datetime.strptime(f.name.split("_")[1], "%Y%m%d%H").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if c < cutoff:
            f.unlink()


def _set_output(name, value):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a") as f:
            f.write(f"{name}={value}\n")


if __name__ == "__main__":
    sys.exit(main())
