<h1><img src="assets/logo.svg" alt="TracePoint Logo" width="26" height="26" style="vertical-align:middle; margin-right:8px;"> TracePoint</h1>

**Locate the origin point of a photograph using geometric ray intersection.**

`TracePoint` is a browser-based geolocation tool built for OSINT investigators, journalists, and researchers who already know how to geolocate images, and want a dedicated instrument to do it faster and more precisely. No uploads. No server. Everything runs locally in your browser.

**[Try it live → kluter.github.io/TracePoint](https://kluter.github.io/TracePoint/)**

![Two lines through landmarks in a photo, matched to the same landmarks on the 3D map, cross where the photographer stood](assets/TracePoint_Hero.gif)

<p align="center"><sub>Photo via <a href="https://www.reddit.com/r/whereisthis/comments/1xehmfd/">r/whereisthis</a> · Satellite imagery © Google</sub></p>

---

## The Method

Draw a vertical line across a photograph and it passes through objects at different depths: foreground, midground, horizon. Each of those objects can be found on a map, and together they define a geographic bearing: a **ray**.

Repeat for a second line and you get a second ray. **Where the rays cross is where the photographer was standing.** More lines make the position more reliable.

This is a photographic application of the surveying technique known as **[Resection by Intersection](https://en.wikipedia.org/wiki/Position_resection_and_intersection)**.

---

## Features

- **Camera position with an error estimate:** up to 5 lines per photo give a position, and from three lines on an [error ellipse](#reading-the-error-ellipse)
- **Several photos of one scene:** each gets its own rays and position, all shown on the map together
- **Check against reality:** 3D terrain and buildings with the field of view matched to the photo's lens, street-level imagery from Panoramax, Mapillary or Google Street View, and the GPS position from the photo's metadata
- **Google Maps 3D:** Google's own map engine, to place points on roofs and towers of its 3D cities, with [your own key](docs/controls.md#google-maps-3d)
- **Paste any coordinates:** decimal, degrees-minutes-seconds, or a link from [many map services](docs/controls.md#accepted-formats) drops a pin
- **Any basemap:** satellite and street maps, [Esri Wayback](docs/map-layers.md#esri-wayback) imagery back to 2014 with a timeline of capture dates, and your own [XYZ layers](docs/map-layers.md#custom-map-layers)
- **Local only:** no uploads, no tracking. Work is autosaved in your browser and can be exported to a file, or as [KML and GeoJSON](docs/export.md)

**Google Maps 3D and Street View:** fly to the position you found and compare your photo with Google's 3D city and a 360° photo from the same waterfront. Both need [your own key](docs/controls.md#google-maps-3d); street-level photos from Panoramax work without one.

![The photo, a 360° street-level photo and Google's 3D city show the same houses from the found position](assets/TracePoint_Google_3D.gif)

<p align="center"><sub>3D map and Street View © Google · 360° photo © S H</sub></p>

**Chronolocation with Esri Wayback:** go back through older satellite imagery to narrow down *when* a photo was taken. In August 2012, the houses in this one were still a building site, so the photo must be newer.

![The timeline goes back to 2012, where the lines from the photo end in a building site, then forward again to the finished houses](assets/TracePoint_Wayback.gif)

<p align="center"><sub>Satellite imagery © Esri World Imagery Wayback</sub></p>

---

## How to Use

> New here? Open the **☰** menu on the photo side and pick **Potsdam, Germany** under Demo.

1. **Load a photo:** drop it onto the left panel, paste it with `Ctrl+V`, or click **Browse**. If it is tilted, straighten it first with the level tool (`W`).
2. **Add a line** (`E`) and drag it over something you can also find on the map: a building corner, tower, road junction.
3. **Mark two points** on the line by clicking it twice, then click where each of them is on the map.
4. **Repeat with a second line.** The pulsing yellow marker shows the estimated camera position. A third line adds the error ellipse.
5. **Save your work** from the **☰** menu, or with `Ctrl+S`.

**Check the result:** switch on **3D buildings** in the map panel, tilt the map and compare the skyline with your photo.

![The map turns down to the found position until the 3D buildings show the same skyline as the photo](assets/TracePoint_3D_Buildings.gif)

The most important keys, in the default **Photo** layout:

| Key | Action |
|---|---|
| `E` | New line |
| `F` | Place the next point on the map |
| `W` | Level tool |
| `Del` | Delete the selected point, or the active line |
| `Esc` | Cancel / deselect |
| `Ctrl+Z` | Undo |

All controls, and the **Map** layout that moves the map with `W` `A` `S` `D`, are in **[docs/controls.md](docs/controls.md)**.

---

## Reading the Error Ellipse

With three or more lines, a dashed ellipse appears around the estimated position.

- **It has about an 80 % chance of containing the camera**, as long as the lines are only off by small, random and similar errors. It cannot account for a wrong landmark.
- **Small and round is best.** If it is long, add a line at a different angle. If it is large, check your points too.
- **With only three lines it can still look too small**, when they happen to meet almost in one spot. More lines make it more reliable.

![Ellipse comparison](assets/ellipse_comparison.png)

The position is the spot closest to all rays at once ([least squares](https://en.wikipedia.org/wiki/Least_squares)), computed on a spherical Earth.

---

## Accuracy and Limitations

For the best result, use a photo taken with the camera held level and lines spread across it, and place the two points of each line far apart, on objects at different depths.

- **A camera pointing up or down** makes vertical things lean, so a line may no longer stand for a single direction. This matters most when the two points differ a lot in height, as in mountains or aerial photos. TracePoint does not correct it; the level tool only fixes a sideways tilt.
- **Strongly distorted lenses**, such as fisheye or extreme wide-angle, bend straight lines.
- **Long distances** make small errors in a point count for more. Beyond some tens of kilometres, the Earth's exact shape and the bending of light in the air matter too.
- **No position is shown** if all lines cross at less than 0.5°, or the result is more than 1000 km from every map point. Rays are drawn 50 km either way, or as far as the second point; the position can lie beyond that.

---

## Security & Privacy

- **Your photos never leave your machine.** Check it yourself in DevTools → Network.
- **Map data comes from outside servers.** Their requests reveal which area you are looking at, including lookups of imagery dates with Esri Wayback. Use a VPN or Tor if that matters.
- **Street-level imagery** sends the position you look up, only while its panel is open.
- **If you use Google Maps 3D or Google Street View, Google knows** what you are looking at. Both run [Google's own code](docs/privacy.md#google-maps-3d-and-street-view-run-googles-own-code), only with your own key and only once you open them.
- **Autosave** keeps your work in this browser only. Switch it off in the ☰ menu for sensitive material. Saved work and exported files are not encrypted.
- **Imported files cannot run code.** TracePoint is plain, unminified JavaScript with two bundled libraries ([MapLibre GL JS](https://maplibre.org/), [exifr](https://github.com/MikeKovarik/exifr)) and no CDN, apart from Google Maps 3D and Street View.

This tool was developed with AI assistance. That is disclosed here because the [risks of opaque, AI-generated OSINT tools](https://www.dutchosintguy.com/post/vibe-coding-is-becoming-an-osint-risk) are real; the answer is readable code anyone can verify.

Every request, every stored value and all caveats are listed in **[docs/privacy.md](docs/privacy.md)**.

---

## Changelog

Current version: **v2.17.1**. All releases are listed in [CHANGELOG.md](CHANGELOG.md).

---

## Recognition

### Curated Lists

| List | Section | Stars |
|---|---|---|
| [jivoi/awesome-osint](https://github.com/jivoi/awesome-osint) | Image Analysis | ![Stars](https://img.shields.io/github/stars/jivoi/awesome-osint?style=flat&label=) |
| [cipher387/osint_stuff_tool_collection](https://github.com/cipher387/osint_stuff_tool_collection) | Other tools | ![Stars](https://img.shields.io/github/stars/cipher387/osint_stuff_tool_collection?style=flat&label=) |
| [Astrosp/Awesome-OSINT-List](https://github.com/Astrosp/Awesome-OSINT-List) | GEO | ![Stars](https://img.shields.io/github/stars/Astrosp/Awesome-OSINT-List?style=flat&label=) |
| [Jieyab89/OSINT-Cheat-sheet](https://github.com/Jieyab89/OSINT-Cheat-sheet) | Geospatial Research and Mapping Tools | ![Stars](https://img.shields.io/github/stars/Jieyab89/OSINT-Cheat-sheet?style=flat&label=) |
| [K2SOsint/Legendary_OSINT](https://github.com/K2SOsint/Legendary_OSINT) | Location Estimation | ![Stars](https://img.shields.io/github/stars/K2SOsint/Legendary_OSINT?style=flat&label=) |
| [The-Osint-Toolbox/Geolocation-OSINT](https://github.com/The-Osint-Toolbox/Geolocation-OSINT) | Geolocation | ![Stars](https://img.shields.io/github/stars/The-Osint-Toolbox/Geolocation-OSINT?style=flat&label=) |

### Press

| Publication | Publisher |
|---|---|
| [TracePoint: A Browser-Based Tool for Image Geolocation by Ray Intersection](https://remote-sensing.org/tracepoint-a-browser-based-tool-for-image-geolocation-by-ray-intersection/) | Earth Observation Research Cluster, University of Würzburg |

---

## Related

<img src="assets/logo_shadowfinder.svg" alt="" width="14" height="14" style="vertical-align:middle;"> **[ShadowFinder Web](https://github.com/kluter/ShadowFinder-Web)** - Geolocate a photo by the length of a shadow.

<img src="assets/logo_siliconaperture.svg" alt="" width="14" height="14" style="vertical-align:middle;"> **[SiliconAperture](https://github.com/kluter/SiliconAperture)** - Measure the real-world size of an object from a single photograph.
