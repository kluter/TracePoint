# Security & Privacy

A polished interface is not the same as a safe one. This page explains exactly what TracePoint does and does not do with your data, so you can decide before using it on sensitive material.

## Images never leave your machine

Photos are processed in the browser, and no request carries image data. To verify, open **DevTools → Network** (`F12`) and load an image.

Apart from its own files, TracePoint only contacts the servers below, and only while the feature is in use. The requests contain no photo, no session data and none of your lines or points, but most reveal **which area you are looking at**. Street-level imagery sends a position on purpose: a box around the spot you look up or walk from. Its panel is closed on every start.

```javascript
// Basemaps: only the one you picked
// GET https://server.arcgisonline.com/ArcGIS/rest/services/.../tile/z/y/x          ← the Esri basemaps
// GET https://tile.openstreetmap.org/z/x/y.png
// GET https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/z/y/x.jpg
// GET <your custom layer URL>

// Esri Wayback: only while it is the basemap
// GET https://wayback.maptiles.arcgis.com/.../tile/release/z/y/x                   ← imagery
// GET https://wayback.maptiles.arcgis.com/.../tilemap/release/z/y/x                ← which releases differ here
// GET https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json ← list of releases
// GET https://metadata.maptiles.arcgis.com/.../query?geometry=lon,lat              ← capture date, for the centre of the
//                                                                                    map tile in the middle of the view

// 3D terrain or hillshade: only while on, from the elevation source you picked
// GET https://s3.amazonaws.com/elevation-tiles-prod/terrarium/z/x/y.png            ← AWS Terrarium
// GET https://tiles.mapterhorn.com/z/x/y.webp                                      ← Mapterhorn

// 3D buildings: only while on
// GET https://tiles.openfreemap.org/planet/...

// Street-level imagery: only while its panel is open, from the source you picked
// GET https://api.panoramax.xyz/api/search?bbox=...  or ?ids=...  + the photo it names
// GET https://api.panoramax.xyz/api/map/z/x/y.mvt                                  ← only with Coverage on
// GET https://graph.mapillary.com/images?bbox=...  + the photo it names            ← with your token

// No other requests.
```

## What stays in the browser

- **What you paste.** TracePoint never reads your clipboard on its own. Coordinates are read in the browser, without a lookup service. Pins disappear with the tab. A pasted photo is treated like any other.
- **The URL hash.** Browsers never send the part after `#` to the server. It holds the map view only.
- **The right-click menu.** Its links are only opened when you click them. They carry the clicked coordinate and, for most services, the zoom, never your image or session.

## Autosave keeps your work in this browser

TracePoint saves the open sessions and their photos in this browser's `IndexedDB`. Nothing is uploaded or synced, but anyone who can use this browser profile can open TracePoint and see the work.

- **It survives** closing the tab, restarting the browser and a hard reload. A private window deletes it when the window closes.
- **Start fresh** (☰ menu) deletes the saved copy, empties the workspace and removes the view from the address. Settings stay.
- **Autosave off** (☰ menu) deletes the saved copy and stores nothing from then on. Use this for sensitive material; once TracePoint confirms the deletion, closing the tab leaves no saved work behind. If the copy cannot be deleted, TracePoint says so: clear the site's data in the browser settings.
- **If the saved work cannot be read or restored**, autosave pauses so nothing overwrites it. New work is not saved meanwhile: export it, then reload to try again. **Autosave off** and **Start fresh** still delete the saved copy, which ends the pause.
- **If a photo does not fit in the browser's storage**, TracePoint still tries to save lines and points, but the browser may refuse those too, especially in a private window. If TracePoint says autosave failed, export your work.
- **With two tabs open, only the first one saves.** Once it is closed or reloaded, the second takes over, but only while it is on screen. It loads newer saved work if you changed nothing in it. If both have changes, or the saved copy is gone, it asks which to keep and writes nothing until you answer.
- **In two tabs**, **Start fresh** deletes the saved copy only in the first one. **Autosave off** in either deletes it and stops both from saving.

Photo adjustments and pins are not saved. `localStorage` holds settings only. `sessionStorage` and cookies are not used.

```javascript
// Verify in DevTools → Application → Storage
// localStorage:   { "tp-tileset": "esri-sat" }   ← basemap
//                 { "tp-projection": "globe" }   ← globe or 2D map
//                 { "tp-terrain": "0" }          ← 3D terrain on/off
//                 { "tp-map-settings": {...} }   ← terrain height, hillshade, sky, haze, elevation tiles, distant detail, 3D buildings, field of view, camera limits
//                 { "tp-custom-layers": [...] }  ← names and URLs of your custom layers
//                 { "tp-autosave": "1" }         ← autosave on/off
//                 { "tp-split": "50.00" }        ← width of the photo side in percent
//                 { "tp-keys": "photo" }         ← key layout
//                 { "tp-export-photos": "1" }    ← "Include photos" on/off
//                 { "tp-street-source": "…" }    ← Panoramax or Mapillary
//                 { "tp-street-token": "…" }     ← your Mapillary token, if you entered one (never exported)
//                 { "tp-street-cover": "1" }     ← coverage overlay on/off
//                 { "tp-street-split": "45.00" } ← height of the street-level panel in percent
// IndexedDB:      tracepoint → autosave          ← "session" (your work, with the photos' metadata) + one "img:…" per photo
//                                                  empty while autosave is off
```

## What an exported session file contains

Lines, points, map views, the estimated position and the image names. Photos and their metadata (GPS position, camera and lens serial numbers, creator, capture time) are included only with **Include photos** on. Without it, the file says nothing about where the photos were taken beyond the work on the map itself.

## Session import cannot run code

Lines, points, map views and colours are type-checked, and unknown keys are discarded. The image metadata is kept as plain data. All text from the file is escaped before display, and an embedded photo is used only if the browser can decode it as an image. There is no `eval()`. A manipulated file can fail to import or hold wrong data, such as wrong points, but it cannot run code.

## The code is fully auditable

TracePoint is plain HTML, CSS and JavaScript without a build step: what you read in the repo is what runs in your browser. Its own logic is in `js/script.js`, unminified.

[MapLibre GL JS](https://maplibre.org/) (the map) and [exifr](https://github.com/MikeKovarik/exifr) (metadata, read locally) are bundled as minified builds of fixed versions. Nothing is loaded from a CDN. To verify them, compare them with the official releases.

This tool was developed with AI assistance. That is disclosed because the [risks of opaque, AI-generated OSINT tools](https://www.dutchosintguy.com/post/vibe-coding-is-becoming-an-osint-risk) are real; the answer is readable code anyone can verify.

## Security caveats

- **Map tiles reveal your target location.** Tile coordinates (`z/x/y`) encode the area you are viewing, so a tile server can work out what you are investigating. Use a VPN or Tor if that is a concern.
- **Custom layers add another party.** Their server sees the same. An API key or token in the URL is tied to every request and stored in plain text in your browser.
- **Browser and system trust.** No web application can protect you if your browser or operating system is compromised.
- **Nothing is encrypted.** Exported JSON, KML and GeoJSON files and the autosaved copy are plain text; KML and GeoJSON hold the image names and every point placed on the map. Treat them like any other sensitive material.
