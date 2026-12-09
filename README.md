# HRRR + RRFS Winter Sounding Blender

An interactive, SHARPpy-style sounding viewer for winter weather. A Python job downloads the newest **HRRR** and **RRFS** 3 km runs, pulls the model column above each station, **blends the two models**, and computes winter diagnostics. A static GitHub Pages site draws the result: SHARPpy-style Skew-T and hodograph screen, time–height cross section, meteogram, and an hourly table. Python is the back end (`build.py`, run by GitHub Actions); the page is plain HTML, JS and SVG with no libraries.

## What you can do on the page

The **Profile** tab is a single SHARPpy-style screen (a fixed 1560 × 844 design that scales to the window; narrow windows stack the panels):

| Area | What it shows |
|---|---|
| Hour strip (above) | Every forecast hour colored by precipitation type; click to step through. Left and right arrow keys also step |
| Skew-T (left) | Large log-P plot with skewed isotherms (bold 0 °C), dry and moist adiabats or mixing-ratio lines (Options), T, Td and wet bulb, warm-layer shading, snow growth zone band, freezing level, wet-bulb zero and DGZ ticks, red height labels, saturation and ω strips on the left edge, wind barbs, a wind-speed strip and an inferred temperature-advection strip |
| Hodograph (upper right) | Trace colored by height (0–1, 1–3, 3–6, 6+ km), mean wind and Bunkers motions, layer mean winds and shears, and the best-guess hazard type |
| Level readout and frontogenesis | Docked readout of T, Td, Tw, RH, ω, wind, lapse rate, snow growth zone position and inferred advection for the cursor level; frontogenesis by level |
| Bottom panels | Standard-level table, lapse rates and shears, precipitation type and snow, and a winter inset (snow growth zone, melt and freeze layers, wet-bulb layers, best-guess precipitation type) |
| Below the screen | Why the type was chosen, the winter-signal chips, and a fold-out with every winter parameter, detailed diagnostics and the sounding checklist |

**Interaction.** Hover the Skew-T for a cursor line; click to pin a level and drag to move the pin; the up and down arrow keys move it 25 hPa (shift for 50) and Escape releases it. The hodograph, the level table and the Skew-T drive the same cursor: hover or click any of them and the others follow. The pin stays when you change the hour. Heights show in feet with °F and in kilometers with °C.

| Other tabs | What they show |
|---|---|
| **Cross Section** | Relative humidity, rising-air (ω) contours, 0 °C and snow-growth-zone isotherms, wind barbs; click a time to open its profile |
| **Overview** | Time series: 2 m temperature / wet bulb / dew point, precipitation-type strip and liquid, hourly and cumulative snowfall, wind and gust, 925/850/700 hPa temperature, frontogenesis, snow growth zone depth |
| **Text Table** | BUFKIT-style text table with CSV download |

Controls: station, model view (blend / compare all / HRRR / RRFS), **blend weight** (0, 25, 50, 75, 100 % HRRR), °F or °C, local or UTC time, forecast-hour slider with play, keyboard arrows. Add `#KIZG` (any station id) to the URL to open a station directly.

## BUFKIT-style functionality

* Multi-model overlay (BUFKIT's model comparison), time–height section with omega and RH, hourly winter text table.
* **Precipitation type**: revised Bourgouin method on the wet-bulb profile (Birk et al. 2021): surface melt, elevated melt and surface refreeze energies, plus ice-nucleation probability. Compared with a rule-of-thumb type (Haby; NOAA JetStream) and the models' own categorical flags.
* **Melt-layer checks**: warm-nose depth and maximum temperature, Stewart and King warm-layer wet bulb, cold-layer depth, wet-bulb zero (lowest and highest), warmest temperature above 1 km.
* **Snow**: snow growth zone depth, saturation, mean RH and ω; Cobb-style, Kuchera and Wakefield 850–700 hPa thickness snow-to-liquid ratios; hourly and cumulative snow (liquid × ratio × snow share of the type diagnosis).
* **Snow Squall Parameter** (Banacos et al. 2014; SPC/NWS): 0–2 km RH, θe change over 2 km and 0–2 km mean wind, with the three terms shown separately.
* **Frontogenesis** (Petterssen two-dimensional kinematic form on potential temperature, K per 100 km per 3 h) at 925–600 hPa, computed from temperature and wind at four points around each station (about 30 km out each way, so differences span about 60 km, each point a 5 × 5 patch mean). The page shows it by level beside the Skew-T, as a chip when +3 or more (strong at +8) in cold, wet hours, in the diagnostics board, and as a meteogram panel at 850 and 700 hPa. The +3 and +8 cutoffs and the 850 hPa and up headline value are rules of thumb, not published thresholds.
* **Column**: precipitable water, integrated vapor transport, 1000–850 and 850–700 hPa thickness, low-level jet, surface–850 hPa shear, θe 700–500 hPa, elevated CAPE (parcel lifted from the top of the inversion).
* **Checklist** drawing on [Haby](https://www.theweatherprediction.com/habyhints/167/), [NOAA JetStream](https://www.noaa.gov/jetstream/upperair/skewt_samples), [Skew-T precipitation type diagnostics](https://wasatchweatherweenies.blogspot.com/2026/11/skew-t-precipitation-type-diagnostics.html), the [WPC winter weather slides](https://www.wpc.ncep.noaa.gov/research/snow2a/snow2a.pdf) and the [weather.us guidelines](https://blog.weather.us/guidelines-for-determining-winter-precip-types/).

Not included: reading or writing real BUFKIT `.buf` files.

## How the blend works

For every station and valid time, temperature, relative humidity, east/north winds and ω at each pressure level (and the surface fields) are a weighted mean of the two models. The five blends (0, 25, 50, 75, 100 % HRRR) are each run through the full diagnostics, so everything on the page is a true diagnostic of that blended sounding rather than a blend of diagnostics. The newest run of each model is used, and older 00/06/12/18Z runs (up to three) fill valid times the newest run has not reached yet. Where only one model has a valid time, that model is used alone (the table's *Models* column shows `H`, `R` or `HR`). Sounding levels are 1000–500 hPa every 25 hPa, then 450, 400, 350, 300 hPa. Heights come from the hydrostatic equation starting at the model terrain.

## Setup

1. Push this repo to GitHub. In **Settings → Pages**, set **Source** to **GitHub Actions**.
2. Run **Actions → Update soundings and deploy → Run workflow** once. Afterwards it runs every 30 minutes from 1 to 4 h after each 00/06/12/18Z cycle and deploys only when new model hours exist.
3. The site is at `https://<user>.github.io/<repo>/`.

Edit `stations.json` to add or remove stations (`id`, `name`, `lat`, `lon`; any point on the CONUS 3 km grid). The nearest model cell is used, and the page shows its model terrain height.

## Run locally

```bash
pip install -r requirements.txt
python build.py --out site/data --hours 12 --only KIZG,KPWM --procs 2   # quick test
cp index.html style.css app.js charts.js sharp.js site/ && cd site && python -m http.server
pytest -q tests                                                          # offline tests
```

`build.py` options: `--hours` (forecast horizon from the newest run, default 48), `--procs`, `--only`, `--cache`, `--now YYYYMMDDHH`, `--live <site url>` (skip if that site was built from the same frames).

## Files

| File | Role |
|---|---|
| `build.py` | Back-end entry point: picks runs, downloads, caches, blends, analyzes, writes `data/*.json` |
| `fetch.py` | GRIB `.idx` byte-range downloads from the NOAA open-data buckets, decoding at the station cells, wind rotation |
| `grid.py` | HRRR/RRFS Lambert grid, nearest cell, convergence angle |
| `analysis.py` | Blending and per-station sounding and diagnostics |
| `thermo.py` | Wet bulb, Bourgouin, Cobb, Kuchera, DGZ and friends (shared with the mesoscale-winter-wx-analysis project) |
| `diag.py` | Rule-of-thumb type, melt energies, elevated CAPE, IVT, warm-layer wet bulb |
| `index.html`, `style.css`, `app.js`, `charts.js`, `sharp.js` | The page (`sharp.js` draws the Skew-T and hodograph and does the column calculations; `charts.js` has the shared helpers and the other charts) |
| `.github/workflows/update.yml` | Scheduled build and Pages deploy; `tests.yml` runs the tests |

## Caveats

* A model sounding is a 3 km grid-cell average. Shallow warm layers, valley cold pools and large terrain differences can be missed; the Mount Washington point sits on much lower model terrain than the summit.
* Precipitation-type percentages assume precipitation is falling. The page greys out dry hours (no model precipitation and under 10 dBZ).
* The Cobb snow-to-liquid table values come from an earlier project and should be re-checked against the paper before relying on them for more than guidance. Elevated CAPE is an approximate parcel calculation.
* The first hour of each run has no liquid-precipitation accumulation.
* Frontogenesis is a kinematic estimate from differences over about 60 km on a 3 km grid. It is noisy where the temperature gradient is weak, and bands narrower than that are smoothed out.
* Every chart has a fixed shape: the Profile screen is a fixed-size design that scales as a unit, the hodograph is 1:1, the frontogenesis profile 4:3, the time–height section 2:1, and the meteogram a fixed width with stacked panels.
* The temperature-advection strip is inferred from how the wind turns with height (thermal wind), so it assumes near-geostrophic flow and is a guide only. The Bunkers storm motions are a convective concept and matter little for snow.

Data: NOAA HRRR and RRFS from the AWS Open Data buckets (`noaa-hrrr-bdp-pds`, `noaa-rrfs-ops-pds`). Data compiled and page created by Aaron Perry ([aaronperry-dev.github.io](https://aaronperry-dev.github.io)).
