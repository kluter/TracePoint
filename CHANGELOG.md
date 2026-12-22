# Changelog

## v2.17.1

- Lines that are not selected are easier to see on the photo
- **Esri Wayback:** the timeline no longer hangs when Esri's date server does not answer. A date that takes longer than 10 seconds is asked for once more
- Fixed: Wayback showed "Undated imagery" when a date only failed to load, and could show the date of older imagery

## v2.17.0

- **Google Street View** with your own key, as a third source in the street-level panel. It starts with Google's map: click a blue line to look around there. See `docs/controls.md`
- A click on the map opens the nearest Street View photo, also on Google Maps 3D. Google's own photos come first
- **Mini map** in the picture: shows where you are and which streets have photos
- The yellow marker of the street-level photo is now shown on Google Maps 3D too
- Privacy: Street View loads nothing until you open the street-level panel with Google Street View selected. Then Google sees what you look at. See `docs/privacy.md`
- Fixed: placing P2 on a Panoramax coverage line could also open a photo there

## v2.16.0

- **Google Maps 3D** with your own key, next to the basemap: Google's 3D cities in the same view as the normal map. See `docs/controls.md`
- Rays, points, the error ellipse, the estimated and the EXIF position and pins are drawn there too
- Place and move points on it, also on roofs and towers; they keep the height you clicked
- Detail and language of Google's map can be set in the key box
- Privacy: the key stays in this browser and nothing loads from Google Maps 3D until you open it. Once you do, Google sees what you look at. See `docs/privacy.md`

Based on briatlon's Google 3D view.

## v2.15.3

- **Simpler autosave, one tab at a time:** a new tab takes over the saved work and covers the one before. **Use here** reloads that tab with the latest saved work. The question which version to keep is gone
- **Autosave off** still holds in every tab; **On** now saves the work in that tab only
- One message when autosave isn't working, also shown in the ☰ menu, instead of several. Switching autosave and **Start fresh** only show a message if something goes wrong
- If a saved photo cannot be read, the tab saves nothing, so the saved copy stays as it is. A photo that could not be saved is no longer tried again

## v2.15.2

- Fixed: edits made right before closing or reloading the page could be lost, and a photo added right before could be, too
- Fixed: dragging or zooming the photo without a pause held autosave back. Changes are now saved after 2 seconds at the latest
- Fixed: if another image opened after a map marker was pressed but before it was moved, the marker of the hidden image could jump far away
- Fixed: the estimated position could be wrong after a marker drag was interrupted by switching images
- If autosave fails, the message says to export your work, and the ☰ menu shows it until a save works

## v2.15.1

- Fixed: after `E`, `F` or adding the EXIF ray, `Del` could delete a point selected earlier on another line
- Google Maps links with coordinates as a search or a place are read

## v2.15.0

- **Estimated positions can change, also in saved work:** the position is now the spot closest to all lines (least squares), computed on a sphere. Nearly parallel lines no longer pull it away, and long distances are accurate
- The error ellipse holds the true position with about 80 % probability, if the lines are only off by chance; with three lines it is usually larger than before
- Lines without a usable crossing give no position, and the hint says so
- Fixed: nearly parallel lines could block point placement, and the next reload deleted the autosave. Saved work that cannot be restored is now kept, and autosave pauses
- Fixed: a second tab could erase or replace the saved work. If both tabs have changes, TracePoint asks which version to keep
- Fixed: a photo too large for the browser storage kept lines and points from being saved; autosave did not recover from a closed database
- Fixed: Google Maps place links dropped the pin in the middle of the map
- Fixed: map keys could stop working in Firefox and Safari; deleting during a drag blocked undo or moved another line; held keys repeated their action
- Fixed: wrong altitudes below sea level, exposure times such as 0.8 s, and bearings near north; rays across the 180° meridian; invalid KML with some image names
- Says so when WebGL 2 is missing, and starts when browser storage is blocked
- Photo adjustments no longer redraw the photo, and overloaded tile servers get fewer requests
- Other small fixes, and a stricter Content-Security-Policy

## v2.14.0

- Links to the custom layer docs in the basemap list and its popup
- Metadata card: long text wraps and scrolls, times show seconds, and **Edited** shows a later change date. More fields are read
- A dot on the metadata button: yellow with a GPS position, grey for other useful data
- Fixed: coordinates with the letter first could land in the wrong place, and other text could drop a pin
- Fixed: one unreadable photo deleted the whole autosave. If the saved work cannot be read, autosave now pauses
- Fixed: **Autosave off** and **Start fresh** reported success even when the saved copy could not be deleted
- Fixed: pasting a photo while a field had the focus, zooming out on very large photos, longitudes beyond 180° and stuck notifications

## v2.13.0

- The map is a globe with stars; **Globe | 2D** switches to the flat map, and the choice is remembered
- The globe turns slowly on a fresh start, and again with **Let it spin**
- Compass, ruler and **Let it spin** moved on the map; while measuring, the distance follows the mouse
- **Sky** switch for the blue sky above a tilted horizon
- **Start fresh** (was Clear) puts everything but the settings back to a first visit
- Esri Wayback always opens on the newest imagery; the date shown is no longer saved
- Fixed: a bookmark without a map view showed the world instead of where the work was left

## v2.12.1

- Privacy: exported session files contain the photos' metadata (GPS position, serial numbers, creator) only with **Include photos** on. Before, it was always in the file
- Export all includes images still waiting for their photo; before, their work was left out
- Removing an image with work on it asks first
- Esri Wayback sends fewer requests and recovers from failed ones
- Smoother photo adjustments and fewer redraws
- The position popup stays closed once closed, and the basemap list works with the keyboard

## v2.12.0

- **Esri Wayback** basemap: imagery since 2014 with a timeline of capture dates. See `docs/map-layers.md`
- Sessions remember the Wayback capture they were left on
- The basemap list is grouped

## v2.11.1

- Fixed: since v2.11.0, turning the map with Ctrl+drag or right-drag was twice as fast

## v2.11.0

- MapLibre GL JS 6.17: the tilted 3D map is much steadier over mountains
- Sky above a tilted horizon, and an optional **Haze**
- **Distant detail** keeps imagery sharp toward the horizon
- **Elevation** tiles from AWS Terrarium or Mapterhorn
- The map tilts up to 85°; past that the horizon became unstable
- Fixed: at zoom 19 and 20 a ray could stay invisible until the next zoom

Sky, tile detail values and Mapterhorn after briatlon's fork.

## v2.10.0

- Export of rays, points, positions and ellipses as KML and GeoJSON. See `docs/export.md`
- Readable map credits that fold away

## v2.9.1

- Drag an empty part of the photo to pan it
- Smoother photo panel, and a message for photos too large for a browser canvas
- Fixed: levelling from right to left turned the photo upside down
- Fixed: switching autosave off did not stop other tabs from saving; a photo missing from the saved copy is put back
- Fixed: map points about a metre apart gave no position, and the error ellipse could point 90° the wrong way
- Fixed: sideways scrolling and trackpads zoomed the photo wrongly; the step guide missed a line being dragged
- Esc closes an open menu without deselecting, and Space presses a focused button
- A magnetic camera direction is marked, and the EXIF ray warns that it is not corrected
- OpenStreetMap tiles use the current address; clearer Panoramax and Mapillary server errors

## v2.9.0

- Two key layouts, **Photo** and **Map**; the help card, guide and tooltips follow
- Shortcuts use physical key positions, and `1`–`5` work on the keypad
- Full controls, map layer and privacy docs moved from the README to `docs/`
- Fixed: adding a ninth image froze the page
- The EXIF position can be removed from the map again
- Line bar tools stay visible and are greyed out when they cannot be used; **Show original** moved next to ☀
- The street-level panel no longer moves the map when it opens, and its coverage is easier to see
- Fixed: the terrain **Height** slider works as soon as 3D terrain is on

## v2.8.0

- Export with photos (**Include photos**, off by default); `Ctrl+S` exports everything
- Street-level imagery from Panoramax or Mapillary: walk between photos, look around in 360°, HD, and a Panoramax coverage overlay. The servers are only contacted while the panel is open
- Images are tabs in the photo header
- New line and Level moved to the line bar, the ☰ menu has sections, and the basemap has its own dropdown
- Only one of the map panel, basemap list and help card is open at a time; the help card and map readout are shorter

## v2.7.0

- One map panel for basemap, terrain and camera, with a Reset; its settings are remembered
- Terrain height and hillshade, field of view with its focal length, and tilt and zoom limits
- **North up** keeps the tilt, and **Top down** keeps the bearing
- 3D buildings from OpenStreetMap, off by default; their server is only contacted while they are on
- Distance measurement
- Right-click menu: more map services
- Coordinates from more map services, `lat=`/`lon=` links and Web Mercator values
- Compass moved, zoom buttons removed
- Fixed: with 3D terrain, dragging or zooming near the horizon could throw the map far away

## v2.6.0

- Resize the photo and map with a divider, or hide the photo side
- Paste a photo with `Ctrl+V` (without EXIF data)
- Fit photo, **Show original**, and stronger photo adjustments
- Rename images; removing or exporting one no longer switches to it
- The empty photo view has a demo button

## v2.5.0

- Undo and redo for lines and points, up to 100 steps per image
- No more modes: click the active line to place a point, drag to move it. Map placement then starts by itself
- A selected point is highlighted on both the photo and the map
- `E` puts the new line under the mouse; `Delete` removes the selected point or the active line
- Photo points are open rings, so the spot under them stays visible

## v2.4.1

- Fixed: restore and import overwrote images that had no lines yet
- Fixed: EXIF positions in the southern and western hemisphere were mirrored
- Fixed: removing another image switched away from the active one
- Fixed: a line could be dragged off the image
- Photos the browser cannot display (HEIC, broken files) are rejected with a message
- Dropping a second photo opens a new image
- Only one tab writes the autosave
- Lines and points keep their on-screen size when zoomed out
- EXIF card shows flash, orientation, shutter and aperture correctly
- Stricter checks on session files, Content-Security-Policy added
- Faster drawing

## v2.4.0

- Autosave: sessions and images survive a refresh (stored in the browser)
- Autosave switch and Clear button in the ☰ image menu
- Map bar shows bearing, tilt and zoom
- Tilt up to 90° (was 70°)
- Yellow instead of blue for active states
- Changelog moved to this file

## v2.3.0

- Map bar under the map header holds the coordinate search and the ☰ layer menu
- Contrast, brightness, saturation and invert for the photo (☀), display only

## v2.2.0

- Points can be moved: drag the marker on the map or slide the point along its line
- `Esc` while dragging snaps the point back
- Step guide on the image with a hint for the next step
- Smaller geo markers

## v2.1.0

- 3D terrain toggle in the map menu
- Right-click menu: copy coordinates, open the spot in Google, Apple, Bing or Yandex Maps
- Map view in the URL hash (`#lat,lon,zoom`)

## v2.0.0

- Map engine switched from Leaflet to [MapLibre GL JS](https://maplibre.org/)
- Rotate and tilt the map (Ctrl + drag or right-drag), `N` resets north
- Middle-drag pans
- Libraries bundled in the repo, no CDN
- Session files are json_version 2; files from v1.x are not converted

## v1.8.0

- Coordinate search: paste decimal, DMS or Google Maps links to drop numbered pins
- `Ctrl+V` anywhere on the page
- Zoom buttons moved to bottom-left

## v1.7.1

- Custom layers fall back to lower-zoom tiles instead of showing black tiles

## v1.7.0

- Custom XYZ map layers (add, edit, remove)
- Sentinel-2 2024 layer
- Esri Dark Gray replaces CARTO Dark Matter

## v1.6.2

- Fixed: map panned to the intersection on every point placement

## v1.6.1

- EXIF GPS popup restyled, copy button added
- Fixed: EXIF ray after session import

## v1.6.0

- EXIF direction ray from GPS position and camera bearing
- Copy coordinates button

## v1.5.0

- Keyboard shortcuts
- Confidence ellipse for 3+ lines
- Maximum of 5 lines per image

## v1.4.3

- Lines and points moved to a dedicated bar below the toolbar

## v1.4.2

- Fixed: orphaned map rays, map-point mode not clearing, false auto-zoom

## v1.4.1

- Security hardening and JSON import validation
- Toast notifications

## v1.4.0

- EXIF metadata viewer with GPS map marker

## v1.3.0

- Session export and import
- Browse button
- Bearing display

## v1.2.1

- Fixed: session naming, color and map view

## v1.2.0

- Multi-image session manager

## v1.1.0

- Horizon correction tool

## v1.0.0

- Initial release
