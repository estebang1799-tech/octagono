"""Download CDMX high-impact crime data (via the hoyodecrimen.com API, which republishes the CDMX
prosecutor's open data) and build the compact files the Seguridad tab loads:

  db/seg.json      police quadrants: simplified polygon, population, area, counts per crime group
                   for the last 12 months and the 12 before, and a density percentile.
  db/seg_pts.json  every crime of the last 12 months as [lat*1e4, lon*1e4, group, day, hour].

Usage: python3 tools/build_seguridad.py   (downloads into tools/seg_raw/, which is git-ignored)
"""
import json, math, os, urllib.request
from datetime import date

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
RAW = os.path.join(ROOT, "tools", "seg_raw")
API = "https://hoyodecrimen.com/api/v1"
UA = {"User-Agent": "PersonalSafetyApp/1.0 (personal use)"}

# Crime types grouped the way a resident thinks about them. Order matters: it's the index used in the files.
GROUPS = [
    ("transeunte", "Robo a transeúnte", ["ROBO A TRANSEUNTE C.V.", "ROBO A TRANSEUNTE S.V.", "ROBO A CUENTAHABIENTE C.V."]),
    ("vehiculo", "Robo de vehículo", ["ROBO DE VEHICULO AUTOMOTOR S.V.", "ROBO DE VEHICULO AUTOMOTOR C.V."]),
    ("transporte", "Robo en transporte público", ["ROBO A BORDO DE METRO S.V.", "ROBO A BORDO DE METRO C.V.", "ROBO A BORDO DE MICROBUS C.V.",
                                                    "ROBO A BORDO DE MICROBUS S.V.", "ROBO A BORDO DE TAXI C.V."]),
    ("negocio", "Robo a negocio", ["ROBO A NEGOCIO C.V."]),
    ("casa", "Robo a casa", ["ROBO A CASA HABITACION C.V."]),
    ("repartidor", "Robo a repartidor o transportista", ["ROBO A REPARTIDOR C.V.", "ROBO A REPARTIDOR S.V.", "ROBO A TRANSPORTISTA C.V.", "ROBO A TRANSPORTISTA S.V."]),
    ("violencia", "Homicidio, lesiones por arma o secuestro", ["HOMICIDIO DOLOSO", "LESIONES POR ARMA DE FUEGO", "SECUESTRO"]),
    ("sexual", "Violación", ["VIOLACION"]),
]
GROUP_OF = {c: i for i, (_, _, cs) in enumerate(GROUPS) for c in cs}


def get(path, name):
    os.makedirs(RAW, exist_ok=True)
    f = os.path.join(RAW, name)
    if not os.path.exists(f):
        req = urllib.request.Request(API + path, headers=UA)
        with urllib.request.urlopen(req, timeout=300) as r, open(f, "wb") as out:
            out.write(r.read())
    with open(f, encoding="utf-8") as fh:
        return json.load(fh)


def simplify(pts, tol):
    """Douglas-Peucker on [lon, lat] points."""
    if len(pts) < 4:
        return pts
    a, b = pts[0], pts[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    norm = math.hypot(dx, dy) or 1e-12
    best, idx = -1, 0
    for i in range(1, len(pts) - 1):
        d = abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / norm
        if d > best:
            best, idx = d, i
    if best <= tol:
        return [a, b]
    return simplify(pts[: idx + 1], tol)[:-1] + simplify(pts[idx:], tol)


def simplify_ring(ring, tol):
    """Closed rings start and end on the same point, which Douglas-Peucker can't split on:
    split at the vertex farthest from the start and simplify both halves."""
    if len(ring) < 5:
        return ring
    a = ring[0]
    k = max(range(len(ring)), key=lambda i: (ring[i][0] - a[0]) ** 2 + (ring[i][1] - a[1]) ** 2)
    return simplify(ring[: k + 1], tol)[:-1] + simplify(ring[k:], tol)


def area_km2(ring):
    """Polygon area of [lon, lat] ring, equirectangular approximation (fine at city scale)."""
    lat0 = math.radians(sum(p[1] for p in ring) / len(ring))
    kx, ky = 111.32 * math.cos(lat0), 110.57
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += (x1 * kx) * (y2 * ky) - (x2 * kx) * (y1 * ky)
    return abs(s) / 2


def main():
    geo = get("/cuadrantes/geojson", "cuadrantes.geojson")
    change = get("/cuadrantes/all/crimes/all/period/change", "change.json")["rows"]
    pts = get("/latlong/crimes/all/coords/-99.1332/19.4326/distance/40000", "points.json")["rows"]

    stats = {}
    for r in change:
        g = GROUP_OF.get(r["crime"])
        c = r["cuadrante"].upper()
        s = stats.setdefault(c, {"cur": [0] * len(GROUPS), "prev": [0] * len(GROUPS), "pop": r.get("population"),
                                 "sec": r.get("sector"), "period": (r["start_period2"], r["end_period2"])})
        if g is not None:
            s["cur"][g] += r["period2_count"] or 0
            s["prev"][g] += r["period1_count"] or 0

    cuad = []
    for f in geo["features"]:
        pr, gm = f["properties"], f["geometry"]
        cid = pr["cuadrante"].upper()
        rings = gm["coordinates"] if gm["type"] == "Polygon" else [p[0] for p in gm["coordinates"]]
        outer = max(rings, key=len) if gm["type"] == "MultiPolygon" else rings[0]
        s = stats.get(cid, {"cur": [0] * len(GROUPS), "prev": [0] * len(GROUPS), "pop": None, "sec": pr.get("sector")})
        area = sum(area_km2(r if gm["type"] == "MultiPolygon" else r) for r in ([p[0] for p in gm["coordinates"]] if gm["type"] == "MultiPolygon" else [rings[0]]))
        simple = simplify_ring(outer, 0.00015)
        cuad.append({
            "id": cid, "alc": pr.get("alcaldia", "").title(), "sec": (s.get("sec") or pr.get("sector") or "").title(),
            "pop": s.get("pop"), "km2": round(area, 3), "cur": s["cur"], "prev": s["prev"],
            "poly": [[round(p[1], 5), round(p[0], 5)] for p in simple],
        })

    # density (crimes per km²) percentile across quadrants: how a place compares with the rest of the city
    dens = sorted(sum(c["cur"]) / max(c["km2"], 0.05) for c in cuad)
    for c in cuad:
        d = sum(c["cur"]) / max(c["km2"], 0.05)
        c["pct"] = round(100 * sum(1 for x in dens if x < d) / len(dens))

    start = min(p["date"] for p in pts)
    d0 = date.fromisoformat(start)
    rows = []
    for p in pts:
        g = GROUP_OF.get(p["crime"])
        if g is None or p.get("lat") is None:
            continue
        day = (date.fromisoformat(p["date"]) - d0).days
        hour = int((p.get("hour") or "0").split(":")[0])
        rows.append([round(p["lat"] * 1e4), round(p["long"] * 1e4), g, day, hour])

    # a partial or failed download must never replace good data
    if len(rows) < 5000 or len(cuad) < 800:
        raise SystemExit(f"Too little data ({len(rows)} points, {len(cuad)} quadrants); keeping the current files.")
    period = next(iter(stats.values()))["period"]
    meta = {"desde": start, "hasta": max(p["date"] for p in pts), "periodo": period,
            "fuente": "Fiscalía General de Justicia de la CDMX, vía hoyodecrimen.com", "grupos": [[k, n] for k, n, _ in GROUPS]}
    os.makedirs(os.path.join(ROOT, "db"), exist_ok=True)
    with open(os.path.join(ROOT, "db", "seg.json"), "w", encoding="utf-8") as fh:
        json.dump({"meta": meta, "cuad": cuad}, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(ROOT, "db", "seg_pts.json"), "w", encoding="utf-8") as fh:
        json.dump({"inicio": start, "rows": rows}, fh, separators=(",", ":"))
    print(len(cuad), "quadrants,", len(rows), "points,", meta["desde"], "to", meta["hasta"])


if __name__ == "__main__":
    main()
