"""Build the Super optimizer data from PROFECO's "Quién es Quién en los Precios" open data (CDMX only).

Input : yearly RAR files from https://datos.profeco.gob.mx/docs/qqp/<year>.rar (one CSV per fortnight).
Output: db/super.json         catalog, stores, typical price per chain, CDMX averages, health scores
        db/super_tiendas.json  prices measured at each store

Uses the last 4 fortnights available. Needs bsdtar (libarchive-tools) to read RAR5.
Usage: python3 tools/build_super.py [path/to/<year>.rar ...]   (downloads the current and previous year if none given)
"""
import csv, io, json, math, os, re, statistics, subprocess, sys, unicodedata, urllib.request
from collections import defaultdict
from datetime import date

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
RAW = os.path.join(ROOT, "tools", "qqp_raw")
BASE = "https://datos.profeco.gob.mx/docs/qqp/"
FORTNIGHTS = 4

# Groceries only: everyday food, drinks, cleaning, hygiene and paper.
SKIP_CATEGORIES = {"Medicamentos", "Aparatos Electricos", "Aparatos Electronicos", "Material Escolar", "Productos de Temporada (navideños)",
                   "Arts. de Esparcimiento (juguetes)", "Utensilios Domesticos", "Accesorios Domesticos", "Dispositivos de Audio", "Refrigeradores",
                   "Cigarrillos"}
STORE_GIROS = {"Supermercado / Tienda de Autoservicio", "Central de Abasto", "Mercados", "Tienda de Conveniencia", "Tortillerías", "Panaderías", "Pescaderías"}
FRESH = {"Hortalizas Frescas", "Frutas Frescas", "Huevo", "Carne y Visceras de Res", "Carne y Visceras de Cerdo", "Carne de Ave",
         "Pescados y Mariscos", "Legumbres Secas", "Leche Fresca"}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "").lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = re.sub(r"[´'`’]", "", s)  # Kellogg´s / Kellogg's -> kelloggs
    return [{"yoghurt": "yogurt", "yoghurts": "yogurt"}.get(w, w) for w in re.sub(r"[^a-z0-9 ]+", " ", s).split()]


def size_of(text):
    """Grams or millilitres in a presentation like 'Caja 1 lt. Entera' -> (1000, 'ml')."""
    t = (text or "").lower().replace(",", ".")
    m = re.search(r"(\d+(?:\.\d+)?)\s*(kg|kgs|gr|g|grs|lt|lts|l|ml)\b", t)
    if not m:
        return None
    v, u = float(m.group(1)), m.group(2)
    if u in ("kg", "kgs"): return (v * 1000, "g")
    if u in ("gr", "g", "grs"): return (v, "g")
    if u in ("lt", "lts", "l"): return (v * 1000, "ml")
    return (v, "ml")


def fortnight_files(rars):
    """(rar, member) for every fortnight CSV, newest last."""
    out = []
    for rar in rars:
        names = subprocess.run(["bsdtar", "-tf", rar], capture_output=True, text=True, check=True).stdout.split()
        for n in names:
            m = re.search(r"(\d{2})-(\d{4})_Q([12])\.csv$", n)
            if m:
                out.append(((int(m.group(2)), int(m.group(1)), int(m.group(3))), rar, n))
    return [(r, n) for _, r, n in sorted(out)]


def read_rows(rar, member):
    p = subprocess.Popen(["bsdtar", "-xOf", rar, member], stdout=subprocess.PIPE)
    f = io.TextIOWrapper(p.stdout, encoding="utf-8-sig", errors="replace", newline="")
    hdr = None
    for row in csv.reader(f):
        if not row:
            continue
        if row[0] == "producto":
            hdr = {h: i for i, h in enumerate(row)}
            continue
        if hdr and len(row) >= 15 and "Ciudad de M" in row[hdr["estado"]]:
            yield {k: row[i] for k, i in hdr.items()}
    p.wait()


def health_index():
    """Product names/brands/scores from Octágono's Open Food Facts index, keyed for matching."""
    idx = json.load(open(os.path.join(ROOT, "db", "index.json"), encoding="utf-8"))["rows"]
    by_brand = defaultdict(list)
    for code, name, brand, score, nseals, cat in idx:
        if score is None or not brand:
            continue
        b = norm(brand)
        if b:
            by_brand[b[0]].append((set(norm(name)) | set(b), score, nseals, code, name))
    return by_brand


GENERIC = {"similares", "similar", "varias", "varios", "populares", "dulces", "preparado", "preparados", "sin", "gas", "para", "ninos"}
FORMAT = {"bolsa", "caja", "botella", "botellas", "lata", "latas", "frasco", "paquete", "pieza", "piezas", "bote", "vaso", "envase", "granel",
          "plastico", "tetrapack", "sobre", "barra", "rebanadas", "triangular", "bloque", "retornable", "canasta", "unidades", "estandar",
          "original", "clasico", "clasica", "regular", "familiar", "individual", "presentacion", "tamano", "aprox", "doypack"}
STOP = {"de", "con", "en", "la", "el", "y", "sabor", "bolsa", "caja", "botella", "lata", "paquete", "frasco", "pieza", "piezas", "gr", "g", "kg", "ml", "lt", "l", "pz", "s", "m", "sm"}


def stem(w):
    return w[:-2] if w.endswith("es") and len(w) > 5 else w[:-1] if w.endswith("s") and len(w) > 4 else w


def match_health(prod, by_brand, kinds):
    """Best Open Food Facts match sharing the brand and at least two descriptive words, and naming no
    other kind of product (a 'queso panela' is not a 'queso oaxaca', 'barras de cereal' are not cereal)."""
    brand_words = [w for w in norm(prod["marca"]) if w not in STOP]
    if not brand_words or prod["marca"].strip().upper() in ("S/M", "SIN MARCA"):
        return None
    words = {stem(w) for w in norm(prod["producto"] + " " + prod["presentacion"] + " " + prod["marca"]) if w not in STOP and not w.isdigit()}
    # the main kind of product ("crema", "pina", "chorizo") and every word of the brand and sub-brand must be named
    main = {stem(w) for w in norm(prod["producto"]) if w not in STOP and w not in GENERIC and len(w) > 2}
    # words that describe the variant ("habanero", "animalitos", "jalapenos"); containers and sizes don't count
    variant = {stem(w) for w in norm(prod["presentacion"]) if w not in STOP and w not in FORMAT and not w.isdigit() and len(w) > 3}
    brand_all = {stem(w) for w in norm(prod["marca"]) if w not in STOP and w not in ("brand", "marca") and len(w) > 1}
    best = None
    for bw in brand_words[:2]:
        for name_words, score, nseals, code, raw in by_brand.get(bw, []):
            nw = {stem(w) for w in name_words if w not in STOP and not w.isdigit()}
            if not main <= nw:
                continue
            if variant and not (variant & nw):
                continue
            if not brand_all <= nw:
                continue
            common = len(words & nw)
            if common < 2:
                continue
            if any(len(w) >= 4 and w in kinds and w not in words for w in nw):
                continue  # names another kind of product
            if re.search(r"\b0\s*%|sin alcohol|0\.0", raw, re.I) and not re.search(r"\b0\s*%|sin alcohol", prod["presentacion"] + prod["marca"], re.I):
                continue  # alcohol-free variant of a regular drink
            j = common / len(words | nw)
            if not best or j > best[0]:
                best = (j, score, nseals, code)
    return best if best and best[0] >= 0.2 else None


def main():
    rars = sys.argv[1:]
    if not rars:
        os.makedirs(RAW, exist_ok=True)
        y = date.today().year
        for year in (y - 1, y):
            f = os.path.join(RAW, f"{year}.rar")
            try:
                req = urllib.request.Request(BASE + f"{year}.rar", headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=900) as r, open(f, "wb") as out:
                    out.write(r.read())
                rars.append(f)
            except Exception as e:
                print("skip", year, e)
    files = fortnight_files(rars)[-FORTNIGHTS:]
    if len(files) < 2:
        raise SystemExit("Not enough PROFECO data; keeping the current files.")
    print("fortnights:", [n for _, n in files])

    products, stores = {}, {}
    obs = defaultdict(list)  # (store_id, product_id) -> [(date, price)]
    for rar, member in files:
        for r in read_rows(rar, member):
            if r["categoria"] in SKIP_CATEGORIES or r["giro"] not in STORE_GIROS:
                continue
            try:
                price = float(r["precio"]); lat = float(r["latitud"]); lon = float(r["longitud"])
            except ValueError:
                continue
            if price <= 0 or not lat:
                continue
            pk = (r["producto"].strip(), r["presentacion"].strip(), r["marca"].strip())
            pid = products.setdefault(pk, {"id": len(products), "producto": pk[0], "presentacion": pk[1], "marca": pk[2],
                                           "categoria": r["categoria"]})["id"]
            sk = (r["nombre_comercial"].strip(), round(lat, 5), round(lon, 5))
            sid = stores.setdefault(sk, {"id": len(stores), "nombre": sk[0], "cadena": r["cadena_comercial"].strip(), "giro": r["giro"],
                                         "dir": r["direccion"].strip(), "alc": r["municipio"].strip(), "lat": sk[1], "lon": sk[2]})["id"]
            obs[(sid, pid)].append((r["fecha_registro"], price))
    print(len(products), "products,", len(stores), "stores,", len(obs), "store-product pairs")

    store_list = sorted(stores.values(), key=lambda s: s["id"])
    prod_list = sorted(products.values(), key=lambda p: p["id"])

    # price at each store: its latest measurement in the window
    store_price = {}
    for (sid, pid), v in obs.items():
        d, p = max(v)
        store_price[(sid, pid)] = (p, d)
    # typical chain price: median of the latest price at each of the chain's measured stores
    chain_vals = defaultdict(list)
    for (sid, pid), (p, d) in store_price.items():
        chain_vals[(store_list[sid]["cadena"], pid)].append(p)
    chains = sorted({s["cadena"] for s in store_list})
    chain_price = {c: {} for c in chains}
    for (c, pid), v in chain_vals.items():
        chain_price[c][pid] = [round(statistics.median(v), 2), len(v)]
    # CDMX average of each product, and of each product+presentation across brands ("any brand")
    avg = {}
    by_pid = defaultdict(list)
    for (sid, pid), (p, d) in store_price.items():
        by_pid[pid].append(p)
    for pid, v in by_pid.items():
        avg[pid] = round(sum(v) / len(v), 2)

    by_brand = health_index()
    # every word that names a kind of product in PROFECO's catalog (queso, panela, barras, fresa...)
    kinds = {stem(w) for p in prod_list for w in norm(p["producto"]) if w not in STOP}
    matched = 0
    out_products = []
    for p in prod_list:
        fresh = p["categoria"] in FRESH
        h = None if fresh else match_health(p, by_brand, kinds)
        if h: matched += 1
        sz = size_of(p["presentacion"])
        out_products.append([p["producto"], p["presentacion"], p["marca"], p["categoria"],
                             avg.get(p["id"]), 1 if fresh else (h[1] if h else None), h[3] if h else None,
                             [round(sz[0]), sz[1]] if sz else None])
    print("health matched:", matched, "of", len(prod_list), "(fresh foods count as natural)")

    last_date = max(d for v in obs.values() for d, _ in v)
    first_date = min(d for v in obs.values() for d, _ in v)
    meta = {"desde": first_date.replace("/", "-"), "hasta": last_date.replace("/", "-"), "quincenas": [n.split("/")[-1] for _, n in files],
            "fuente": "PROFECO, Quién es Quién en los Precios (datos abiertos)", "generado": date.today().isoformat()}
    super_json = {
        "meta": meta,
        # product row: [name, presentation, brand, category, CDMX average, health score (1 = fresh food), OFF barcode, [size, unit]]
        "productos": out_products,
        "cadenas": chains,
        # store row: [name, chain index, address, borough, lat, lon]
        "tiendas": [[s["nombre"], chains.index(s["cadena"]), s["dir"], s["alc"], s["lat"], s["lon"]] for s in store_list],
        # chain -> {product index: [median price, stores measured]}
        "precio_cadena": {str(chains.index(c)): v for c, v in chain_price.items()},
    }
    tiendas_json = {"meta": meta, "precios": defaultdict(dict)}
    for (sid, pid), (p, d) in store_price.items():
        tiendas_json["precios"][sid][pid] = [p, d.replace("/", "-")]
    if len(out_products) < 500 or len(store_list) < 100:
        raise SystemExit("Too little data; keeping the current files.")
    with open(os.path.join(ROOT, "db", "super.json"), "w", encoding="utf-8") as f:
        json.dump(super_json, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(ROOT, "db", "super_tiendas.json"), "w", encoding="utf-8") as f:
        json.dump(tiendas_json, f, ensure_ascii=False, separators=(",", ":"))
    print("written. window:", first_date, "to", last_date)


if __name__ == "__main__":
    main()
