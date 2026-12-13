# Controls

The full reference for TracePoint's controls. For a quick start, see the [README](../README.md#how-to-use).

## Photo

| Action | How |
|---|---|
| Load a photo | Drop it onto the left panel, paste it, or click **Browse** |
| Several images | Tabs in the photo header: **+** adds one, click to switch, double-click the name or `F2` to rename, × to remove |
| New line | **+** button at the left of the line bar, or `E` |
| Place points | Click the active line twice. Placement on the map then starts by itself: click both spots there |
| Place or re-place a point on the map | Click **P1** or **P2** on the active line's pill in the line bar, then the map. `F` takes the next unplaced point |
| Move a point | Drag its marker on the map, or slide it along its line on the photo. `Esc` while dragging snaps it back |
| Deselect / cancel | Click an empty part of the photo, or `Esc` |
| Level | Level button in the line bar, then click two points on a horizontal reference. Click it again to reset |
| Zoom / pan | Mouse wheel. Drag an empty part of the photo, Space + drag, or middle-click drag |
| Fit the photo | Corner-brackets button in the line bar |
| Adjust the photo | ☀ button: contrast and brightness 25–300%, saturation 0–300%, invert. Double-click a slider to reset it. The button next to ☀ shows the original. Display only: the photo, lines and exports stay as they are |
| Metadata | `</>` button. Its dot is yellow if there is a GPS position, grey for other useful data. **Show on map** / **Remove from map** toggles the GPS position |
| Resize the panels | Drag the divider, double-click it for 50/50, or fold the photo side away with its chevron |

A pasted photo has no EXIF data, because the clipboard only holds the pixels. Drop the file if you need its GPS or camera data. Pasting a photo works from a text field too, unless the clipboard also holds text.

## Map

| Action | How |
|---|---|
| Rotate / tilt | Ctrl + drag or right-click drag, up to 85° tilt. Click the compass or press `N` to reset |
| Basemap | Click its name in the map header. Custom layers can be added, edited (✎) and removed (×) there. **Distant detail** sharpens imagery toward the horizon but loads more tiles. See [map layers](map-layers.md) |
| Terrain | Sliders button: 3D terrain, height 1–3×, hillshade, sky, haze, and **Elevation**: AWS Terrarium (even detail everywhere) or Mapterhorn (newer, finer in parts of Europe) |
| Buildings | Sliders button: OpenStreetMap buildings as 3D blocks from zoom 13, with opacity |
| Camera | Sliders button: field of view with its full-frame focal length, max tilt, min and max zoom, **North up**, **Top down**. **Reset** resets all sliders in the panel, a double-click just one |
| Measure a distance | Ruler button, `M`, or right-click. Click two points; a third click starts over, `Esc` clears. Not saved or exported |
| Coordinates | Paste them into the search box, or press `Ctrl+V` anywhere outside a text field. See [coordinate search](#coordinate-search) |
| Right-click menu | Copy the coordinates, measure, open street-level imagery, or open the spot in Google Maps, Street View, Google Earth, OpenStreetMap, Apple Maps, Lookmap, Bing Maps, Mapillary, Yandex Maps or Baidu Maps. Nothing is sent to them until you click |
| Share or bookmark a view | Copy the URL: `#lat,lon,zoom`, plus `,bearing,pitch` if the map is turned or tilted. It never holds your lines, points or image |

### Google Maps 3D

Google's 3D cities, next to the basemap in the map header. This is not another basemap but a **separate map engine**, made by Google. TracePoint draws your work on it, but can't do everything there that it can on its own map engine, MapLibre.

It needs your own key for Google's Maps JavaScript API: click the button, paste the key and choose **Save and open**. The box links to Google's demo key.

- **Place points** as on the normal map, also on roofs and towers: the point keeps the height you clicked.
- **Move a point** by clicking it, then its new spot.
- **Turn and tilt** with Ctrl + drag or right-click drag.
- **The key symbol** opens the box again: change or remove the key, and set **Detail** and **Language**. Pick a lower detail if the map is slow.
- **Back to the normal map:** pick a basemap.

Only on the normal map: dragging points, measuring, the right-click menu, and TracePoint's own terrain and buildings. What Google gets is in [Security & Privacy](privacy.md#google-maps-3d-and-street-view-run-googles-own-code).

### Street-level imagery

Open it with the panorama button in the map bar, or right-click → **Street-level imagery here**. **Panoramax** needs no key; **Mapillary** needs your own free client token; **Google Street View** uses the same key as [Google Maps 3D](#google-maps-3d).

- **Pick a spot** with **Map centre**, a right-click, or on the **Coverage** overlay (Panoramax; solid lines are 360°, dashed ones ordinary photos, dots single photos). **Google Street View** starts with Google's map: click a blue line, those are the streets with photos. It then stays in the picture as the **Mini map**. A click on your own map, also on Google Maps 3D, opens the nearest photo too. The yellow marker shows where the photo was taken and which way it looks.
- **Move** by clicking in the photo, or with the arrow keys: up and down along the view, left and right sideways.
- **Look around** in 360° photos by dragging; the wheel zooms. **HD** loads the full resolution.
- **Resize** the panel with the divider under it.

## Files

All in the **☰** menu of the photo side, except the map export.

| Action | How |
|---|---|
| Import / export | **Import…**, **Export this image**, or **Export all** (`Ctrl+S`) |
| **Include photos** | Off by default. On: every export holds the photos unchanged, with their GPS and camera data, and import restores them; the file gets about a third bigger than the photos. Off: neither photos nor metadata are included |
| **Autosave** | Off deletes the saved copy. See [privacy](privacy.md#autosave-keeps-your-work-in-this-browser) |
| **Start fresh** | Removes all images, pins, the measurement, the saved copy and the view in the address. Settings stay |
| **Demo** | Loads the Potsdam photo |
| Export for Google Earth or GIS | Download button in the map bar. See [export](export.md) |

## Keyboard shortcuts

Switch between two layouts with **Photo | Map** in the help card (`?` button). **Photo** (default) keeps the left hand on the photo tools; **Map** moves and turns the map while its keys are held.

Keys are physical positions, so on AZERTY or QWERTZ keyboards they are in the same place as on a US one. In Chrome and Edge the help card shows your keyboard's letters.

| Action | Photo | Map |
|---|---|---|
| New line | `E` | `R` |
| Delete active line | `R` | — (use `Del`) |
| Place the next point on the map | `F` | `G` |
| Level tool / reset rotation | `W` | `L` |
| Help card | `X` | `H` |
| Move the map (held) | — | `W` `A` `S` `D` |
| Turn the map (held) | — | `Q` / `E` |
| Look straight down | — | `T` |
| Reset map to north and flat | `N` | `N` |
| Measure a distance | `M` | `M` |

The same in both layouts:

| Key | Action |
|---|---|
| `Del` / `Backspace` | Delete the selected point, else the one waiting for its map click, else the active line |
| `1` – `5` | Jump to line 1–5 (also on the keypad) |
| `Esc` | Cancel / deselect |
| `F2` | Rename the active image |
| `Ctrl+Z` | Undo a line or point edit; `Ctrl+Shift+Z` or `Ctrl+Y` redoes |
| `Ctrl+S` | Export all images |
| `Ctrl+V` | Paste a photo or coordinates |

## Coordinate search

Each location gets a numbered pin and a row in the list at the top-left of the map: click the row to go back to it, × or **Clear all** to remove. The map keeps its zoom at town level or closer, and otherwise zooms in to about town level.

### Accepted formats

| Format | Example |
|---|---|
| Decimal, with a comma or a space | `-33.8568, 151.2153` or `-33.8568 151.2153` |
| Decimal with letters, after or before | `52.4012° N, 13.0645° E` or `N40.7128 W74.0060` |
| Degrees, minutes, seconds | `52°24'04.4"N 13°03'52.4"E` |
| Degrees, decimal minutes | `52°24.073'N 13°03.874'E` |
| Longitude first | `13.0645° E, 52.4012° N` or `151.2153, -33.8568` |
| Labelled, in either order | `lon 13.0645 lat 52.4012` |
| Web Mercator metres (x, y) | `1454336, 6872995` |
| Google Maps: map view | `https://www.google.com/maps/@52.4012,13.0645,15z` |
| Google Maps: place (not the middle of the map) | `https://www.google.com/maps/place/…/data=…!3d52.4012!4d13.0645` |
| Google Maps: coordinates as a search | `https://www.google.com/maps/search/52.4012,+13.0645` |
| Google Maps: coordinates as a place | `https://www.google.com/maps/place/52.4012,13.0645` |
| Google Maps: query | `https://maps.google.com/?q=52.4012,13.0645` |
| Google Earth | `https://earth.google.com/web/@52.4012,13.0645,35a,1000d,35y,0h,0t,0r` |
| Apple Maps | `https://maps.apple.com/?ll=52.4012,13.0645` |
| Bing Maps | `https://www.bing.com/maps?cp=52.4012~13.0645&lvl=15` |
| Yandex Maps | `https://yandex.com/maps/?ll=13.0645,52.4012&z=15` |
| OpenStreetMap | `https://www.openstreetmap.org/#map=15/52.4012/13.0645` |
| Lookmap | `https://lookmap.skzk.dev/#c=15/52.4012/13.0645` |
| Baidu Maps (accurate to some metres) | `https://map.baidu.com/@12959219,4825334,15z` |
| Any link with `lat=` and `lon=` or `lng=` | `https://example.com/?lat=52.4012&lon=13.0645` |

The first number is the latitude, unless letters, labels or a value above 90 say otherwise. Text with anything else in it, such as a date or a sentence, is not read as coordinates. The zoom in a link is ignored.

Short links such as `maps.app.goo.gl/…` hold no coordinates. Open them and copy the full address.
