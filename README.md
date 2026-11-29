# Puchaczów: 1847 · 1868 · today

**Live:** https://radkon1301.github.io/puchaczow/

An interactive swipe viewer that lines up two historic maps of Puchaczów (Lublin
Voivodeship, Poland) with today's satellite image and street map.

* **1868 cadastral plan** of the town (`puch2.jpg`)
* **1847 general map of the Puchaczów estate** (`map.jpg`)
* **Today:** Esri World Imagery satellite tiles, and Esri World Street Map

Drag the handle in the middle of the screen to swipe between the left and right
views. Each side has its own layer picker. Historic maps are drawn over the
satellite image, with an opacity slider so you can see through them. The slider
is non-linear: its right half covers roughly 87–100 % opacity, for fine control
near fully opaque.

## Running it

**Locally:** open `index.html` in a browser (double-click it). It needs an internet
connection for Leaflet and the map tiles. The historic maps are loaded from the
`maps/` folder.

If your browser refuses local files, serve the folder instead:

```bash
python3 -m http.server 8765
```

then open <http://localhost:8765>.

**GitHub Pages:** the site is served from the `main` branch, folder `/ (root)`, of
`radkon1301/puchaczow`. All paths are relative and there is no build step: commit
and push, and Pages updates within a minute or two. `.nojekyll` turns off Jekyll
processing.

The URL hash stores the current state (layers, opacity, divider position and
view), so you can share links such as
`index.html#left=estate1847&right=plan1868&lo=100&ro=60&x=50`.

## Project layout

```
index.html                 page markup (panels, divider, About box)
css/style.css              styles
js/app.js                  viewer logic: Leaflet map, two clipped panes, swipe divider
data/overlays.js           GENERATED: bounds + control points of each warped map
maps/plan1868.webp         GENERATED: 1868 plan warped to Web Mercator (transparent background)
maps/estate1847.webp       GENERATED: 1847 map warped to Web Mercator
tools/georef.py            georeferencing script (Python 3 + Pillow, no numpy)
tools/control_points.json  hand-picked control points: scan pixel ↔ latitude/longitude
puch2.jpg, map.jpg         original scans (inputs to tools/georef.py)
puch2 annotated.jpg, map annotated.jpg   your annotated copies (reference only)
.claude/launch.json        local preview server config (not committed)
```

## How the maps were aligned

1. Satellite tiles (Esri World Imagery, the same imagery the viewer shows) and
   OpenStreetMap roads, churches and cemeteries were downloaded for the area.
2. Control points were picked by eye in both the scans and the satellite image:
   * **Key points**, from the annotated scans: cemetery (red), road junction north of
     town (yellow), church (magenta).
   * **1868 plan:** the main road at the north and south ends of the Rynek, the
     bridge south of town, two points on the village street east of the junction,
     the north-west corner of the cemetery plot (179), and three points along the
     road to the north-east.
   * **1847 map:** the causeway south of town, the Stara Wieś junction, the small lake
     west of town, and road junctions or bends in Turowola, Brzeziny, Wesołówka and
     Szpica.
3. `tools/georef.py` fits a **thin-plate spline** through the points in Web-Mercator
   coordinates. It warps each scan with a fine mesh, masks out the white scan
   background and the archive banner, and writes a WebP image plus its bounds. Key
   points are matched exactly. The other 1847 points get slight smoothing, because
   that map is partly schematic.

**Accuracy:**

* **1868 plan:** about 10–15 m before the spline. The three key points are exact.
* **1847 map:** exact at the town's key points. Expect errors of a few tens of
  metres in the surrounding villages: the map draws the town slightly too large and
  too close to Stara Wieś. The far east of the sheet is mostly forest with nothing
  to match against, so it follows the overall fit.

### Refining the alignment

1. Edit or add points in `tools/control_points.json`. Each point has `px` (pixel in
   the original scan), `lat`, `lon`, and `key` (`true` = match exactly).
   * Get `lat`/`lon` by right-clicking the spot in Google Maps.
   * Get `px` by reading the pixel position of the same spot in an image editor.
2. Rebuild the maps:

   ```bash
   python3 tools/georef.py
   ```

   To rebuild one map only, add its name, e.g. `python3 tools/georef.py plan1868`.

Turn on *Reference points* in the viewer to see all control points. Hover a point
to see its name.

## Credits

* Historic scans: Archiwum Państwowe w Lublinie
* Satellite imagery: © Esri, Maxar, Earthstar Geographics
* Street map: © Esri, HERE, Garmin, OpenStreetMap contributors
* Map library: [Leaflet](https://leafletjs.com)
