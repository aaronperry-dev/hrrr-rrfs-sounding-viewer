"""The HRRR / RRFS CONUS 3 km grid: Lambert conformal, and the lookups a point sounding needs."""
from __future__ import annotations

import math

import numpy as np


class Lambert:
    """Lambert conformal, tangent at 38.5N, centred on 97.5W, spherical Earth of radius 6371229 m (identical for HRRR and the RRFS CONUS grid)."""
    R = 6371229.0
    LAT1 = 38.5
    LOV = -97.5
    DX = 3000.0
    NX, NY = 1799, 1059
    FIRST = (21.138123, -122.719528)         # latitude, longitude of grid point (0, 0): the south-west corner

    def __init__(self):
        p1 = math.radians(self.LAT1)
        self.n = math.sin(p1)
        self.F = math.cos(p1) * math.tan(math.pi / 4 + p1 / 2) ** self.n / self.n
        self.rho0 = self.R * self.F / math.tan(math.pi / 4 + p1 / 2) ** self.n
        self.x0, self.y0 = self.fwd(*self.FIRST)

    def fwd(self, lat, lon):
        lat, lon = np.asarray(lat, float), np.asarray(lon, float)
        rho = self.R * self.F / np.tan(np.pi / 4 + np.radians(lat) / 2) ** self.n
        d = (lon - self.LOV + 180.0) % 360.0 - 180.0
        th = self.n * np.radians(d)
        return rho * np.sin(th), self.rho0 - rho * np.cos(th)

    def ij(self, lat, lon):
        """Fractional grid indices (i along x, j along y) of a point."""
        x, y = self.fwd(lat, lon)
        return (x - self.x0) / self.DX, (y - self.y0) / self.DX

    def nearest(self, lat, lon):
        """Nearest grid cell (j, i) as integer arrays; raises if a point is off the grid."""
        i, j = self.ij(lat, lon)
        i, j = np.rint(i).astype(int), np.rint(j).astype(int)
        if np.any((i < 0) | (i >= self.NX) | (j < 0) | (j >= self.NY)):
            raise ValueError("a station lies outside the CONUS 3 km grid")
        return j, i

    def convergence(self, lon):
        """Grid convergence angle (radians) at a longitude: rotate grid-relative winds by it to get east/north components."""
        d = (np.asarray(lon, float) - self.LOV + 180.0) % 360.0 - 180.0
        return self.n * np.radians(d)

    def latlon(self, j, i):
        """Latitude and longitude of grid cells (inverse projection), used to report where the nearest cell really is."""
        x = self.x0 + np.asarray(i, float) * self.DX
        y = self.y0 + np.asarray(j, float) * self.DX
        rho = np.hypot(x, self.rho0 - y)
        lat = np.degrees(2 * np.arctan((self.R * self.F / rho) ** (1 / self.n)) - np.pi / 2)
        lon = self.LOV + np.degrees(np.arctan2(x, self.rho0 - y) / self.n)
        return lat, lon
