"""Add COFEPRIS sanitary alerts published since the last run.

Reads the three gob.mx/cofepris alert pages (alimentos, bebidas alcohólicas, suplementos), finds PDFs
not yet in tools/cofepris_alerts.json, and adds a short automatic entry for each one (date, title,
first paragraph, lots it can find). Entries made here carry "auto": true; their product keywords
("match") stay empty until someone reviews them, so they appear in the Alertas list but don't flag
products yet. Writes tools/cofepris_alerts.json and db/cofepris.json.

Needs pdftotext (poppler-utils). Usage: python3 tools/cofepris_update.py
"""
import json, os, re, subprocess, tempfile, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = os.path.join(ROOT, "tools", "cofepris_alerts.json")
OUT = os.path.join(ROOT, "db", "cofepris.json")
UA = {"User-Agent": "Mozilla/5.0 (personal alert reader)"}
PAGES = {"alimentos": "alimentos", "bebidas": "bebidas-alcoholicas", "suplementos": "suplementos-alimenticios"}
MONTHS = {m: i + 1 for i, m in enumerate(["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
                                          "septiembre", "octubre", "noviembre", "diciembre"])}


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def summarize(text):
    flat = re.sub(r"\s+", " ", text)
    m = re.search(r"(\d{1,2}) de (\w+) del? (\d{4})", flat, re.I)
    fecha = None
    if m and m.group(2).lower() in MONTHS:
        fecha = f"{int(m.group(3)):04d}-{MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}"
    m = re.search(r"\(COFEPRIS\)[^.]{0,40}?(informa|alerta)[^.]*?sobre ([^.]{10,300})\.", flat, re.I) or \
        re.search(r"ALERTA SANITARIA\s+(SOBRE )?([^.]{10,200})", flat)
    about = (m.group(2) if m else "").strip()
    titulo = about[:1].upper() + about[1:150] if about else "Alerta sanitaria"
    tipo = "robado" if re.search(r"\brobo\b", flat, re.I) else "falsificado" if re.search(r"falsifica|adultera", flat, re.I) \
        else "retiro" if re.search(r"retiro|contamina", flat, re.I) else "sin registro"
    lotes = sorted(set(re.findall(r"\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,14}\b", flat)) - {"COFEPRIS"})[:30]
    return fecha, titulo, about, tipo, lotes


def main():
    src = json.load(open(SRC, encoding="utf-8"))
    # "vistos" holds every PDF already reviewed, including ones merged into another entry on purpose
    known = set(src.get("vistos", [])) | {a["f"].split("/")[0] for a in src["alertas"]}
    added = 0
    for cat, slug in PAGES.items():
        html = fetch(f"https://www.gob.mx/cofepris/documentos/alertas-sanitarias-de-{slug}").decode("utf-8", "replace")
        for path in dict.fromkeys(re.findall(r'href="/cms/uploads/attachment/file/([^"]+\.pdf)"', html)):
            fid = path.split("/")[0]
            if fid in known:
                continue
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    pdf = os.path.join(tmp, "a.pdf")
                    open(pdf, "wb").write(fetch(src["base"] + path))
                    text = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True).stdout
            except Exception as e:  # broken link on gob.mx: try again next run
                print("skipped:", path, e)
                continue
            fecha, titulo, about, tipo, lotes = summarize(text)
            src["alertas"].append({"fecha": fecha or "1900-01-01", "cat": cat, "tipo": tipo, "titulo": titulo,
                                   "detalle": "Resumen automático; revisa el PDF oficial para los detalles.",
                                   "match": [], "lotes": lotes, "f": path, "auto": True})
            known.add(fid); added += 1
            src.setdefault("vistos", []).append(fid)
            print("new:", cat, fecha, titulo[:80])
    if added:
        src["revisado"] = __import__("datetime").date.today().isoformat()
        src["alertas"].sort(key=lambda a: a["fecha"], reverse=True)
        for f in (SRC, OUT):
            json.dump(src, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(added, "new alerts")


if __name__ == "__main__":
    main()
