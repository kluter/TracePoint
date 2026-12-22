# Map Layers

## Built-in layers

Click the basemap name in the map header to switch layers:

- **Imagery:** Esri Satellite, Sentinel-2 2024
- **Historical:** [Esri Wayback](#esri-wayback)
- **Maps:** OpenStreetMap, Esri Streets, Esri Topo, Esri Dark Gray
- **Custom:** the [layers you add](#custom-map-layers)

3D terrain, buildings and [Google Maps 3D](controls.md#google-maps-3d) are described in the [controls](controls.md#map).

### Esri Wayback

Esri has kept every version of its World Imagery basemap since 2014. Pick **Esri Wayback** and a timeline appears at the top of the map, for the place in the middle of it:

- **One mark per capture.** Releases that repeat the same picture are skipped.
- **Dated by capture**, not by when Esri published it. Hover the date for the provider and resolution. Imagery without a date shows as "Undated imagery". If Esri does not send a date in time, its mark is missing and the map shows "Date unavailable" for that imagery.
- **Drag, click**, or use ‹ › and the arrow keys to change the date.
- **Zoom in** to about town level to see the timeline. After each move it takes a few seconds to fill in.

Where an old capture does not reach the current zoom, its last tile is enlarged. Wayback always opens on the newest imagery; the date you looked at is not remembered.

## Custom map layers

You can add any tile server that uses the standard XYZ format, as QGIS does for "XYZ Tiles". In the basemap list, click **+ Add custom layer…**, give it a name and paste its URL. It must start with `https://` and contain `{x}`, `{y}` and `{z}`:

```
https://example.com/tiles/{z}/{x}/{y}.png
```

Layers are saved in this browser only and are not part of exported files. Other numbering schemes, such as Bing's quadkeys, do not work.

The server in the URL sees which area you are looking at. See [Security & Privacy](privacy.md#security-caveats).

## Useful tile URLs

Copy a URL into the **Tile URL** field. Every server has its own terms of use. Which servers you add, and whether you are allowed to use them, is up to you.

### Google (at your own risk)

Google does not permit direct tile access outside its official APIs. These URLs are widely used in [QGIS tutorials](https://mapscaping.com/google-satellite-imagery-and-google-maps-in-qgis/), but using them may break Google's terms and can stop working at any time:

| Layer | URL |
|---|---|
| Google Satellite | `https://mt1.google.com/vt/lyrs=s&hl=en&x={x}&y={y}&z={z}` |
| Google Hybrid | `https://mt1.google.com/vt/lyrs=y&hl=en&x={x}&y={y}&z={z}` |
| Google Roadmap | `https://mt1.google.com/vt/lyrs=m&hl=en&x={x}&y={y}&z={z}` |
| Google Terrain | `https://mt1.google.com/vt/lyrs=p&hl=en&x={x}&y={y}&z={z}` |

`hl=en` sets the label language; change it to `hl=de`, for example. Without `hl`, Google picks one, usually from your location.

### Imagery

| Layer | URL | Notes |
|---|---|---|
| Esri Clarity | `https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` | Esri's sharper imagery. Sometimes a different capture than Esri Satellite |
| Esri Wayback | `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/RELEASE/{z}/{y}/{x}` | One fixed release, next to the built-in timeline |

For Wayback, replace `RELEASE` with a release number: in Esri's [Wayback config](https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json), it is the number after `tile/` in an entry's `itemURL`.
