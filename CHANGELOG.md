# Changelog

## Unreleased

- Fixed: with a point selected on one line, `Del` could delete that point after you moved on to another line: after adding a line (`E`) or the EXIF ray, or after `F` on another line. It now deletes the new line, the ray or the point being placed
- Google Maps links with searched coordinates (`…/maps/search/52.1,+13.2`) are read, and so are coordinates given as a place (`…/maps/place/52.1,13.2`)
- Tests: a page that runs in the browser, with separate storage and nothing to install. It has a test for each bug that must not come back, and repeatable random actions with rules checked after every one. See `tests/README.md`

## v2.15.0

- **Estimated positions can change, also in saved work.** The position is now the spot closest to all lines at once (least squares), not the mean of all crossings. With lines well spread out little changes; two nearly parallel lines among three or more no longer pull it away (in a test with lines at 0°, 2° and 90°, the typical error fell from 55 m to 6 m)
- The position is computed on the sphere, so it also holds at long distances (before, one test case at 52° latitude was 14 m off at 10 km and 218 m at 40 km) and across the 180° meridian. Rays on the map follow the same great circles
- The confidence ellipse now has a fixed meaning: it holds the true position with 80 % probability, whatever the number of lines, as long as they are only off by chance. With three lines it is usually larger than before
- Lines that cross nowhere usable (all at less than 0.5°, or more than 1000 km from every map point) give no position, and the hint says so
- Fixed: nearly parallel lines could stop point placement with an error, and the next reload deleted the whole autosave. Saved work that cannot be restored is now always kept, and autosave pauses
- Fixed: a second tab could erase or replace the saved work when the first one was closed or reloaded. A tab takes over autosave only while it is on screen, and loads newer saved work first. If both tabs have changes, it asks which version to keep
- Fixed: a photo too large for the browser storage kept the lines and points from being autosaved too
- Fixed: autosave stopped until a reload if the browser closed its storage connection
- Fixed: Google Maps place links dropped the pin in the middle of the map instead of on the place
- Fixed: holding a map key or dragging with the middle button changed the address on every frame. Firefox and Safari limit that, and an error there left the map keys dead until a reload
- Fixed: deleting a point while dragging its marker blocked undo; deleting or selecting a line while dragging one moved another. Holding a key down now does its action once, so holding `R` or `Del` no longer deletes line after line
- Fixed: the hint said "Position found" without one, for example with one line and the EXIF ray
- TracePoint says so when WebGL 2 is missing, and starts when the browser blocks its storage (settings and work are then not saved)
- Contrast, brightness, saturation and invert no longer redraw the photo
- A custom layer or Wayback tile that meets an overloaded server is tried once more instead of asking for up to five coarser tiles
- Fixed: altitudes below sea level lost their minus sign; exposures such as 0.8 s showed as 1/1s; a bearing could read 360° instead of 000°
- Fixed: a control character in an image name broke the KML file; street-level imagery could search past 180° on a repeat of the 2D map; rays across the 180° meridian were drawn around the world
- Fixed: a small window changed the remembered width of the photo side; after **Start fresh** the first image had another colour; a session file that could not be read gave no message
- Map errors are logged in the browser console again; less work while the map or mouse moves; unused styles removed; the page can no longer send forms anywhere (Content-Security-Policy)

## v2.14.0

- An ⓘ next to **Add custom layer…** in the basemap list, and **Help and example URLs** in its popup, open the docs on custom layers with tile URLs to try. The popup has a shorter note and text that is easier to read
- Fixed: a long description or keyword list pushed the image metadata card out of the window. Long text now wraps and scrolls in its row, and the card stays inside the photo panel, also a narrow one
- The image metadata card shows the time with seconds, and **Edited** when the file's metadata gives a change date other than the time the photo was taken. If that date names its time zone, the time is shown as recorded, with the zone
- A small dot on the `</>` button tells that the photo has metadata worth a look: yellow with a GPS position, grey without. Size and orientation alone do not count
- Fixed: coordinates with the letter first could land in the wrong place. `N 40.7128 W 74.0060` was pinned in Asia instead of New York, and `N40.7128 W74.0060` lost a digit. `−` now counts as a minus sign, `lon … lat …` is read in that order, and text that is not coordinates (`10:30`, a sentence with two numbers) no longer drops a pin
- Fixed: one saved photo that could not be read deleted the whole autosave. Now only that photo is missing, and its saved copy is kept
- Fixed: if the saved work could not be read on start, TracePoint opened empty without a word and the next click deleted it. Autosave now pauses and says so, also in the ☰ menu, until a reload can read it. **Autosave off** and **Start fresh** still delete it, and Start fresh asks first
- Fixed: **Autosave off** and **Start fresh** reported success even when the saved copy could not be deleted. They now say so
- Fixed: the metadata card left out the digitized date, the 35mm equivalent, the IPTC copyright and XMP's creator, description, keywords and copyright; a photo with nothing else got no dot
- Fixed: `Ctrl+V` did nothing for a photo while a text field had the focus, or for anything while a slider or switch had it
- Fixed: zooming out on a very large photo zoomed in, and its zoom was not restored
- Fixed: on a repeat of the 2D map, the right-click menu, its links and the estimated position could show a longitude beyond 180°
- Fixed: notifications could get stuck when their fade-out did not run, and after three the same message no longer appeared

## v2.13.0

- The map is a globe, as in ShadowFinder Web and SiliconAperture, with stars in the space around it. **Globe | 2D** next to the basemap dropdown switches to the flat map; the choice is remembered. A fresh start shows the whole globe, or the full map in 2D; switching before the map was moved frames the world for the other view, afterwards the view stays. Zoomed in, both look the same
- On a fresh start the globe turns slowly until the map is touched or a photo is loaded. **Let it spin**, top left of the map, turns it again whenever you like (globe only)
- The compass and the ruler sit top-right on the map, the ruler under the compass; Let it spin is top-left. While measuring, the distance follows the mouse; after the second click it moves to the middle of the line
- **Sky** in the Terrain section of the map panel switches the blue sky above a tilted horizon off; the dark background (stars on the globe) shows instead. On by default
- **Start fresh** in the ☰ menu (was Clear) puts TracePoint back to a first visit: all images, pins, a measurement, the saved copy and the view in the address go, the map shows the whole world and the globe spins again. Settings stay. Works with autosave off too
- Fixed: opening TracePoint without a view in the address (a bookmark) brought back the saved work, but the map showed the world instead of where it was left
- Esri Wayback always opens on the newest imagery, after a reload and every time it is picked. The date shown is no longer remembered, neither in the browser nor in sessions, and switching images no longer switches the basemap

## v2.12.1

- Privacy: an exported session file carries the photos' metadata (GPS position, camera serial numbers, creator) only with **Include photos** on. Before, it was always in the file
- Export all (Ctrl+S) also saves images still waiting for their photo; before, their lines and points were left out
- Removing an image with work on it asks first
- Esri Wayback looks up its timeline less often: per area of about 600 m and after a short pause, instead of every few dozen metres while panning. A failed lookup is tried again instead of being remembered, and recent imagery shows if Esri's list cannot be reached on the first visit
- Contrast and brightness sliders stay smooth on large photos
- The glow of a new line and the waiting point use half the redraws
- The estimated position's popup stays closed once closed, instead of opening after every change
- The basemap list can be used with the keyboard (Tab, Enter)

## v2.12.0

- **Esri Wayback** is a built-in basemap with a timeline at the top of the map: one mark per capture that exists where the map is centred, placed and labelled by the date the imagery was taken. Drag along it, click a mark, or step with ‹ › and the arrow keys. Releases that repeat the same picture are skipped, and old captures that stop short of the zoom are enlarged instead of leaving gaps. See `docs/map-layers.md`
- A session remembers the Wayback capture it was left on, in autosave and export files too, and reopens on it
- The basemap list is grouped under small headings: Imagery, Historical, Maps and Custom

## v2.11.1

- Fixed: since v2.11.0, turning the map with Ctrl+drag or right-drag was twice as fast; it is back to the calmer speed

## v2.11.0

- Map engine updated to MapLibre GL JS 6.17. The tilted 3D map keeps its centre on the terrain, so turning and zooming over mountains is much steadier
- A sky above the horizon of a tilted map, blue fading to pale at the horizon, instead of the black page. **Haze** in the Terrain section of the map panel adds a light veil over the farthest ground; it is off by default because it hides distant ranges
- **Distant detail** under the basemap list keeps the imagery sharp toward the horizon of a tilted map. It loads more tiles, so it is off by default
- **Elevation** in the Terrain section picks the elevation tiles for 3D terrain and hillshade: AWS Terrarium (as before, even detail everywhere) or Mapterhorn (newer data, finer in parts of Europe)
- The map tilts up to 85°; past that the horizon became unstable
- Fixed: at zoom 19 and 20 a ray placed on the map could stay invisible until the next zoom

Sky, tile detail values and Mapterhorn after briatlon's fork.

## v2.10.0

- Export for Google Earth and GIS: a download button in the map bar saves the rays, map points, estimated position and error ellipse of all images as KML or GeoJSON, grouped by image and line. See `docs/export.md`
- Map credits are readable on any basemap (light text on a dark pill), and the ⓘ button folds them away; they also fold on the first map drag

## v2.9.1

- Dragging an empty part of the photo pans it, like the map; a click there still deselects. Space + drag and middle-click drag work as before
- Smoother photo panel: lines and points are drawn on a canvas of their own at screen size, so the glow of a new line and the waiting point no longer redraw the full-resolution photo every frame. A photo too large for a browser canvas now says so instead of staying blank
- Fixed: levelling with the second click left of the first turned the photo upside down
- Fixed: switching autosave off in one tab did not stop another open TracePoint tab from saving. Clear works only in the tab that saves, and a photo missing from the saved copy is put back
- Fixed: after dragging a new line, the step guide still asked to drag it
- Fixed: two map points about a metre apart were taken for parallel lines, and no position was found
- Fixed: the error ellipse could point 90° the wrong way when the crossings lay exactly along north–south or east–west
- Fixed: a sideways scroll zoomed the photo out, and trackpads zoomed it far too fast
- OpenStreetMap tiles come from `tile.openstreetmap.org`, without the retired a/b/c subdomains
- Esc with a menu open closes only the menu, and keeps the selected line or the point waiting for its map click
- Space presses a focused button again (it only pans the photo elsewhere)
- A magnetic camera direction in the metadata is marked "(magnetic)", and the EXIF ray warns that it is not corrected to true north
- A server error at Panoramax or Mapillary says so, instead of blaming the Mapillary token

## v2.9.0

- Two key layouts, switched with Photo | Map in the help card and remembered in this browser. Photo is the layout so far. Map moves the map with `W` `A` `S` `D` and turns it with `Q` / `E` while the keys are held; `T` looks straight down, and new line, next point, level tool and help move to `R`, `G`, `L` and `H`. The help card, the step guide and the tooltips show the keys of the active layout
- Shortcut keys are physical positions, so on French or German keyboards they sit where they are on a US one; in Chrome and Edge the help card shows your keyboard's letters. `1`–`5` also work on the keypad
- README is shorter; the full controls, map layer and privacy reference moved to `docs/`
- Fixed: adding a ninth image froze the page (the search for a free line colour never ended); colours now repeat from the ninth image on
- Show on map in the image metadata card turns into Remove from map once the GPS marker is on the map, and takes it away again
- The tools of the line bar (new line, metadata, fit, adjust, level) are always visible; without a photo they are greyed out and do nothing, and `E` and `W` do nothing either
- Show original sits in the row next to Adjust and is greyed out until the photo is adjusted
- Opening the street-level panel no longer moves the map: pick a spot on the coverage overlay (now thicker and easier to see), with Map centre, or with right-click
- The 3D terrain switch enables the Height slider right away, not only after another map setting changed

## v2.8.0

- Export with photos: an "Include photos" switch in the ☰ menu of the photo side, off by default and remembered. With it on, exported files carry each photo, and import restores it without asking for the image. The photo goes in unchanged, with its GPS and camera data, and the file gets about a third bigger than the photo
- `Ctrl+S` exports all sessions, with or without photos as the switch says
- Street-level imagery: a button in the map bar opens a panel above the map with the photo nearest to the map centre, or to a spot picked with right-click → "Street-level imagery here". Drag the divider to resize the panel
- Walk from photo to photo: click in the photo towards where you want to go, or use the arrow keys (up and down along the view, left and right sideways). The map follows to where each photo was taken
- 360° photos can be looked around in (drag, wheel zooms); a marker on the map shows where the photo was taken and which way the view points
- Coverage overlay for Panoramax: lines and dots on the map show where photos exist (solid lines for 360°, dashed for ordinary photos); click one to load the photo there. The Coverage button in the panel switches it off
- Sources: Panoramax (no key) and Mapillary (your own free token, kept in this browser only). HD loads the full resolution. The servers are only contacted while the panel is open
- Images are tabs in the photo header: click to switch, double-click the name or `F2` to rename, × to remove, + to add
- New line is a + button in the line bar, and Level sits there too, left of the ☰ menu; the "+ New Line" and "Level" buttons in the header are gone
- The ☰ menu of the photo side has sections like the map panel: File (Import…, Export this image, Export all, Include photos), This browser (Autosave, Clear) and Demo
- Basemap dropdown in the map header, in place of the "Map View" title: it shows the active basemap and lists the built-in and custom layers. The map panel keeps terrain, buildings and camera and opens from a sliders button
- Opening the map panel, the basemap list or the help card closes the other two
- Help card is much shorter: six one-line steps and a compact key list, with a link to the full controls in the README
- Map bar readout (bearing, tilt, zoom) is slimmer, with more room around it

## v2.7.0

- One map panel behind the ☰ button with three sections: Basemap, Terrain and Camera. It stays open while you use it
- Terrain: height exaggeration (1–3×) and hillshade, with or without 3D terrain
- Camera: field of view (shown with its full-frame focal length), max tilt, min and max zoom, North up and Top down
- Reset puts all sliders of the panel back to their defaults
- Compass moved to the bottom-left of the map; the zoom buttons are gone (mouse wheel, double-click or `+` / `−` zoom)
- 3D buildings: OpenStreetMap buildings as blocks on top of any basemap, with an opacity slider. Off by default; the shapes come from OpenFreeMap (no key) and that server is only contacted while the switch is on
- Distance measurement: ruler button next to the compass, `M`, or right-click → "Measure distance from here". Two clicks give the straight-line ground distance, with a live preview after the first; `Esc` clears
- Right-click menu: OpenStreetMap joins Google Maps, Street View and Google Earth; an "Open in…" submenu adds Apple Maps, Lookmap, Bing Maps, Mapillary, Yandex Maps and Baidu Maps
- Coordinate paste reads links from Apple Maps, Bing, Yandex, OpenStreetMap, Lookmap, Baidu and Google Earth, any link with `lat=`/`lon=`, and Web Mercator values; short links get their own message
- Fixed: with 3D terrain, dragging or wheel-zooming near the horizon or over tiles that had not loaded yet could throw the map kilometres away or change the zoom by many levels
- Top down keeps the bearing, North up keeps the tilt
- Map settings are remembered in this browser

## v2.6.0

- Draggable divider between photo and map: drag to resize, double-click for 50/50, arrow keys when focused (Shift for bigger steps); the split is remembered
- A chevron on the divider hides the photo side and brings it back
- `Ctrl+V` with an image in the clipboard opens it as a photo, named `pasted_image_01`, `pasted_image_02`, …; clipboard images carry no EXIF data
- Empty photo view reads "Drop / Paste image here" and has a "Try the Demo" button
- Fit photo button in the line bar
- Show original: a switch next to ☀ and in the adjust card, yellow while the unadjusted photo is on screen
- Stronger adjustments: contrast and brightness 25–300% (was 50–150%), saturation 0–300%; sliders stay centred on 100%, double-click resets one
- Rename an image with the pencil in the ☰ image list or with `F2`; the name is used in exports and autosave
- Removing or exporting an image from the list no longer switches to it first

## v2.5.0

- Undo and redo for lines and points, on the photo and on the map: `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y`, up to 100 steps per image
- Photo points are open rings instead of filled dots, so the spot under a point stays visible; a point placed on the map gets two side arms
- `E` puts the new line under the mouse
- No more Drag / Add Point modes: a click on the active line places a point, a drag moves the line; the Mode button and `Tab` are gone
- After the second point the map placement starts by itself; a tag next to the mouse says which point the next map click places, and that point pulses on the photo
- A point picked on the photo is highlighted on the map and the other way round
- `Delete` or `Backspace` removes the selected point, or the active line if no point is selected
- Shorter hint texts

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
