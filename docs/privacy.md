# Security & Privacy

A polished interface is not the same as a safe one. This page explains exactly what TracePoint does and does not do with your data, so you can decide before using it on sensitive material.

## Images never leave your machine

Photos are processed in the browser, and no request carries image data. To verify, open **DevTools → Network** (`F12`) and load an image.

Apart from its own files, TracePoint only contacts the servers below, and only while the feature is in use. The requests contain no photo, no session data and none of your lines or points, but most reveal **which area you are looking at**. Street-level imagery sends a position on purpose: a box around the spot you look up or walk from. Its panel is closed on every start. [Google Maps 3D and Street View](#google-maps-3d-and-street-view-run-googles-own-code) are the exception: there, Google's code decides what it sends.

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

// Google Maps 3D and Street View: only with your own key, and only once you open them
// GET https://maps.googleapis.com/maps/api/js?key=...                              ← Google's code, with your key
//     https://*.googleapis.com, *.gstatic.com, *.google.com, ...                   ← whatever that code loads or sends
// GET one tile from your elevation source                                          ← ground height, when you open Google Maps 3D or jump to a place

// No other requests.
```

<a name="google-maps-3d-runs-googles-own-code"></a>

## Google Maps 3D and Street View run Google's own code

**If you use Google Maps 3D or Google Street View, assume Google knows what you are looking at, and who you are.** For sensitive material, use the other maps and street-level sources.

Those only deliver pictures and data. Google Maps 3D and Google Street View are programs by Google that run in your browser. Nothing is loaded from Google for them until you save a key and open Google Maps 3D, or open the street-level panel with Google Street View selected.

- **What Google gets:** your key, your IP address, the address of the TracePoint page and the area you look at; in Street View, the exact spots you pick and visit. Requests made with a key can be linked to the Google account it belongs to.
- **What TracePoint hands to Google's code:** to Google Maps 3D your rays, map points and ellipses, the estimated and the EXIF position, pins and the place of the street-level photo, so it can draw them; to Street View only where your map is and which way it points, and the spots you pick. Whether any of that is sent to Google is up to Google's code. The photo and its other metadata are not handed over.
- **Each runs on its own page** inside TracePoint, `google/google3d.html` and `google/googlestreet.html`. Google's looser security rules apply only there. These pages have the same web address as TracePoint, so the browser does not fully wall it off: Google's code could technically reach your work and settings.
- **A reload reopens Google Maps 3D** if you were using it. Pick a basemap first to start without it. Street View always starts closed.
- **Your key** is stored as plain text in this browser and never exported. **Remove key** deletes it and closes both.

## What stays in the browser

- **What you paste.** TracePoint never reads your clipboard on its own. Coordinates are read in the browser, without a lookup service. Pins disappear with the tab. A pasted photo is treated like any other.
- **The URL hash.** Browsers never send the part after `#` to the server. It holds the map view only.
- **The right-click menu.** Its links are only opened when you click them. They carry the clicked coordinate and, for most services, the zoom, never your image or session.

## Autosave keeps your work in this browser

TracePoint saves the open sessions and their photos in this browser's `IndexedDB`. Nothing is uploaded or synced, but anyone who can use this browser profile can open TracePoint and see the work.

- **It survives** closing the tab, restarting the browser and a hard reload. A private window deletes it when the window closes.
- **Start fresh** (☰ menu) deletes the saved copy, empties the workspace and removes the view from the address. Settings stay, and so does a saved copy that belongs to another tab.
- **Autosave off** (☰ menu) deletes the saved copy and stops saving in every open tab. Use this for sensitive material. If the copy cannot be deleted, TracePoint says so: clear the site's data in the browser settings. **On** saves the work in that tab only.
- **One tab at a time.** With autosave on, a new tab takes over the saved work and covers the one before. **Use here** reloads that tab with the latest saved work. A tab with autosave off, or with work that could not be saved, is not covered.
- **If autosave isn't working**, TracePoint says so, also in the ☰ menu: export your work. Saved work that cannot be fully read is never written over; that tab saves nothing until a reload can read it. **Autosave off** and **Start fresh** delete it. If only a photo does not fit in the browser's storage, TracePoint still tries to save lines and points.

Photo adjustments and pins are not saved. `localStorage` holds settings, and a random ID for the tab that saves. `sessionStorage` and cookies are not used.

```javascript
// Verify in DevTools → Application → Storage
// localStorage:   { "tp-tileset": "esri-sat" }   ← basemap
//                 { "tp-projection": "globe" }   ← globe or 2D map
//                 { "tp-terrain": "0" }          ← 3D terrain on/off
//                 { "tp-map-settings": {...} }   ← terrain height, hillshade, sky, haze, elevation tiles, distant detail, 3D buildings, field of view, camera limits
//                 { "tp-custom-layers": [...] }  ← names and URLs of your custom layers
//                 { "tp-autosave": "1" }         ← autosave on/off
//                 { "tp-tab": "…" }             ← random ID of the tab that saves
//                 { "tp-split": "50.00" }        ← width of the photo side in percent
//                 { "tp-keys": "photo" }         ← key layout
//                 { "tp-export-photos": "1" }    ← "Include photos" on/off
//                 { "tp-street-source": "…" }    ← Panoramax, Mapillary or Google Street View
//                 { "tp-street-token": "…" }     ← your Mapillary token, if you entered one (never exported)
//                 { "tp-street-cover": "1" }     ← coverage overlay or mini map on/off
//                 { "tp-street-split": "45.00" } ← height of the street-level panel in percent
//                 { "tp-google-api-key": "…" }   ← your Google Maps key, if you entered one (never exported)
//                 { "tp-google-key-works": "1" } ← Google has accepted the key
//                 { "tp-google-open": "1" }      ← Google Maps 3D was in use: a reload reopens it
//                 { "tp-google-detail": "…" }    ← its detail
//                 { "tp-google-language": "…" }  ← its language
// IndexedDB:      tracepoint → autosave          ← "session" (your work, with the photos' metadata) + one "img:…" per photo
//                                                  empty while autosave is off
```

## What an exported session file contains

Lines, points (with their height, if placed on Google Maps 3D), map views, the estimated position and the image names. Photos and their metadata (GPS position, camera and lens serial numbers, creator, capture time) are included only with **Include photos** on. Without it, the file says nothing about where the photos were taken beyond the work on the map itself.

## Session import cannot run code

Lines, points, map views and colours are type-checked, and unknown keys are discarded. The image metadata is kept as plain data. All text from the file is escaped before display, and an embedded photo is used only if the browser can decode it as an image. There is no `eval()`. A manipulated file can fail to import or hold wrong data, such as wrong points, but it cannot run code.

## The code is fully auditable

TracePoint is plain HTML, CSS and JavaScript without a build step: what you read in the repo is what runs in your browser. Its own logic is in `js/script.js`, unminified.

[MapLibre GL JS](https://maplibre.org/) (the map) and [exifr](https://github.com/MikeKovarik/exifr) (metadata, read locally) are bundled as minified builds of fixed versions. Nothing is loaded from a CDN, except Google's own code if you use [Google Maps 3D or Street View](#google-maps-3d-and-street-view-run-googles-own-code): it is minified, and Google can change it at any time. To verify them, compare them with the official releases.

This tool was developed with AI assistance. That is disclosed because the [risks of opaque, AI-generated OSINT tools](https://www.dutchosintguy.com/post/vibe-coding-is-becoming-an-osint-risk) are real; the answer is readable code anyone can verify.

## Security caveats

- **Map tiles reveal your target location.** Tile coordinates (`z/x/y`) encode the area you are viewing, so a tile server can work out what you are investigating. Use a VPN or Tor if that is a concern.
- **Custom layers add another party.** Their server sees the same. An API key or token in the URL is tied to every request and stored in plain text in your browser.
- **Browser and system trust.** No web application can protect you if your browser or operating system is compromised.
- **Nothing is encrypted.** Exported JSON, KML and GeoJSON files and the autosaved copy are plain text; KML and GeoJSON hold the image names and every point placed on the map. Treat them like any other sensitive material.
