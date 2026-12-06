# Octágono

Web app instalable (PWA) para escanear productos del súper y ver:

- Los **sellos de advertencia** calculados con los criterios de la fase 3 de la NOM-051.
- **Aditivos de riesgo** (colorantes azoicos, nitritos, edulcorantes, etc.).
- Una **calificación de 0 a 100** y **mejores opciones parecidas**.
- Un **comparador** de dos productos.

## Cómo funciona

1. **Escaneo en vivo** con la cámara del teléfono. Usa el lector nativo `BarcodeDetector` donde existe (Chrome en Android) y ZXing en los demás (iPhone).
2. Busca el código en este orden:
   1. tu historial (IndexedDB, en el teléfono);
   2. la base incluida de Open Food Facts México (`db/`, ~17 mil productos, funciona sin conexión);
   3. la API en vivo de Open Food Facts.
3. Si no lo encuentra, puedes tomar fotos de la etiqueta y la **API de Claude** (con tu propia clave, guardada solo en el teléfono) lee la tabla nutrimental. También puedes capturar los datos a mano.

## Otras secciones

- **Super (solo CDMX):** escribe, pega o sube una foto o captura de tu lista; la IA la lee y cada producto se empata con el catálogo de PROFECO (marca específica o "cualquier marca"; solo pide confirmar cuando no está segura). Eliges a cuántas tiendas vas (1 a 3), a cuántos minutos caminando o en coche, y qué pesa más: precio o salud. Prueba todas las combinaciones de tiendas y te dice qué comprar en cada una, cuánto ahorras contra el precio promedio de la CDMX y la salud de cada producto y de tu canasta. Los precios son los que PROFECO midió en esa sucursal o, si no la midió, el típico de la cadena; siempre dice cuál y de qué fecha. Al final puedes subir la foto de tu ticket y te da una calificación de 0 a 100 (precio contra el promedio y salud). La salud parte del tipo de alimento (frutas y verduras 100, pan blanco 45, refresco 10…) y se mezcla con la calificación de Octágono cuando el producto se identificó en Open Food Facts. Datos de [Quién es Quién en los Precios](https://datos.profeco.gob.mx/), actualizados cada mes con `tools/build_super.py`.
- **Escanear:** los códigos que no están en ninguna base se guardan en el historial como *pendientes*, para completarlos después con fotos de la etiqueta.
- **Lugares:** restaurantes, cafés y bares cerca de tu ubicación, una dirección o un lugar guardado, a cierto tiempo caminando o en coche, en lista o mapa. Usa OpenStreetMap y, con un token gratuito del INEGI, el directorio DENUE. Incluye tu lista de "Quiero ir" y "Ya fui" con calificación y notas.
- **Alertas COFEPRIS:** dentro de *Más*.

Super, Lugares, el mapa y el lector ZXing se cargan solo cuando se usan, para que la app abra rápido.

## Publicar gratis

Es un sitio estático: no necesita servidor ni compilación. Sube la carpeta completa a cualquiera de estas opciones:

- **GitHub Pages:** sube el repositorio a GitHub y luego ve a Settings → Pages → Deploy from branch → `main` / root.
- **Netlify Drop:** arrastra la carpeta (o el `.zip`) a https://app.netlify.com/drop.
- **Cloudflare Pages:** Workers & Pages → Create → Pages → Upload assets.

La cámara necesita HTTPS, y las tres opciones lo dan automáticamente.

## Instalar en el teléfono

- **iPhone:** abre el enlace en Safari → Compartir → Agregar a inicio.
- **Android:** abre el enlace en Chrome → menú ⋮ → Instalar app.

## Actualizar la base de productos

```bash
curl -sSL https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz | gunzip | python3 tools/off_from_dump.py > tools/off_raw.jsonl
```

```bash
node tools/build_db.mjs
```

Después sube `VERSION` en `sw.js` para que los teléfonos descarguen la base nueva.

## Pruebas

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

```bash
node tools/e2e_test.cjs
```

## Créditos y licencias

- Datos de productos: [Open Food Facts](https://world.openfoodfacts.org), licencia ODbL.
- Lector de códigos: [ZXing-js](https://github.com/zxing-js/library), Apache 2.0 (`vendor/zxing-LICENSE`).
- Fuentes: Anton y Work Sans, SIL Open Font License.
- La calificación es propia y orientativa; no es un dictamen oficial ni consejo médico.
