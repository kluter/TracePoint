/* ============================================================
   TracePoint – script.js
   ============================================================ */

const canvas      = document.getElementById("image-canvas");
const ctx         = canvas.getContext("2d");
const lineCanvas  = document.getElementById("line-canvas");   // lines and points, at screen size (see render)
const lctx        = lineCanvas.getContext("2d");
const container   = document.getElementById("image-container");
const overlay     = document.getElementById("drop-overlay");
const btnAddLine    = document.getElementById("btn-add-line");
const btnHorizon    = document.getElementById("btn-horizon");
const LOAD_FIRST    = 'Load a photo first';   // tooltip of a line bar tool while there is no photo
const lineBar       = document.getElementById("line-bar");

let pulseFrameId = null;

/* Settings in localStorage. A browser that blocks site data throws on every access: the settings are
   then simply not remembered, and TracePoint still starts. */
function prefGet(key)        { try { return localStorage.getItem(key); } catch (err) { return null; } }
function prefSet(key, value) { try { localStorage.setItem(key, value); } catch (err) { /* not remembered */ } }
function prefRemove(key)     { try { localStorage.removeItem(key); } catch (err) { /* nothing stored */ } }

/* Geo maths constants (functions: see GEO MATHS at the end) */
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const R   = 6371; // Earth radius km

const MAX_LINES = 5;   // per image; keys 1–5 jump to them

/* Key layouts, switched in the help card. Photo: the left hand works the photo, the mouse the map.
   Map: W A S D move the map and Q / E turn it while held. Keys are physical positions (KeyboardEvent.code),
   so a French or German keyboard uses the same places. Fixed keys (Esc, Del, F2, 1–5, Ctrl+…) are not in here. */
const KEY_LAYOUT_STORE = 'tp-keys';
const KEY_LAYOUTS = {
    photo: { newLine: 'KeyE', removeLine: 'KeyR', nextPoint: 'KeyF', level: 'KeyW', help: 'KeyX',
             measure: 'KeyM', north: 'KeyN' },
    map:   { newLine: 'KeyR', nextPoint: 'KeyG', level: 'KeyL', help: 'KeyH',
             measure: 'KeyM', north: 'KeyN', topDown: 'KeyT',
             panUp: 'KeyW', panLeft: 'KeyA', panDown: 'KeyS', panRight: 'KeyD', turnLeft: 'KeyQ', turnRight: 'KeyE' }
};
let keyLayout = prefGet(KEY_LAYOUT_STORE) === 'map' ? 'map' : 'photo';
let keyNames = null;   // physical key → its letter on this keyboard; only Chrome and Edge tell, others show US letters

/* The letter to show for a physical key, and for an action of the active layout ('' if it has no key) */
function keyLabel(code) {
    return (keyNames?.get(code) || code.replace(/^Key/, '')).toUpperCase();
}
function keyFor(action) {
    const code = KEY_LAYOUTS[keyLayout][action];
    return code ? keyLabel(code) : '';
}
function actionForKey(code) {
    for (const [action, c] of Object.entries(KEY_LAYOUTS[keyLayout])) if (c === code) return action;
    return null;
}

function finite(v) { return typeof v === 'number' && Number.isFinite(v); }

const toastCounts = new Map();
const TOAST_DURATION = 7000;
const TOAST_FADE = 400;   // as long as the fade of .toast-hiding in style.css
const TOAST_MAX_STACK = 3;

function showToast(msg, type = 'error') {
    const count = toastCounts.get(msg) || 0;
    if (count >= TOAST_MAX_STACK) return;
    toastCounts.set(msg, count + 1);

    const box = document.getElementById('toast-container');
    const item = document.createElement('div');
    item.className = 'toast-item' + (type === 'success' ? ' toast-success' : '');
    item.innerHTML = `<span>${escHtml(msg)}</span><button class="toast-close" aria-label="Dismiss">×</button>`;
    item.querySelector('.toast-close').onclick = () => dismissToast(item, msg);
    box.appendChild(item);
    requestAnimationFrame(() => item.classList.add('toast-visible'));

    setTimeout(() => dismissToast(item, msg), TOAST_DURATION);
}

function dismissToast(item, msg) {
    if (!item.isConnected || item.classList.contains('toast-hiding')) return;   // already on its way out
    item.classList.add('toast-hiding');
    // A timer, not transitionend: that never comes when the fade does not run (a tab in the background)
    setTimeout(() => {
        item.remove();
        const n = toastCounts.get(msg) || 1;
        if (n <= 1) toastCounts.delete(msg);
        else toastCounts.set(msg, n - 1);
    }, TOAST_FADE);
}

lineBar.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    e.stopPropagation();
    if (btn.dataset.action === 'delete-line')  deleteLine(+btn.dataset.idx);
    if (btn.dataset.action === 'delete-point') deletePoint(+btn.dataset.lidx, +btn.dataset.pidx);
});

document.getElementById('exif-card').addEventListener('click', e => {
    if (e.target.closest('[data-action="exif-gps"]')) goToExifGps();
    if (e.target.closest('[data-action="exif-ray"]')) addExifRay();
    const copyBtn = e.target.closest('[data-action="copy-coords"]');
    if (copyBtn) {
        navigator.clipboard.writeText(copyBtn.dataset.coords)
            .then(() => showToast('Coordinates copied.', 'success'))
            .catch(() => showToast('Could not copy to clipboard.'));
    }
});

/* ============================================================
   SESSION MODEL
   Each session owns one image and all work done on it.
   ============================================================ */
const ADJUST_DEFAULTS = { contrast: 100, brightness: 100, saturation: 100, invert: false };

function createSession(name) {
    return {
        id:               Date.now().toString(36) + Math.random().toString(36).slice(2, 10),   // key of the autosaved image, not exported
        name,
        colourIndex:      nextFreeColourIndex(),
        imgElement:       null,
        currentObjectURL: null,
        lines:            [],
        horizonPoints:    [],
        view:             { scale: 1, tx: 0, ty: 0, rotation: 0 },
        mapView:          null,   // { center: {lat, lng}, zoom, bearing, pitch }
        /* Rays and the ellipse of every session live in one shared GeoJSON source (see rebuildWorkSource);
           markers are DOM elements owned here. */
        mapObjects:       { geoMarkers: [], intersectionMarker: null, intersectionLatLng: null, ellipseRing: null },
        exifGpsMarker:    null,
        adjust:           { ...ADJUST_DEFAULTS },  // display only, never exported
        history:          { past: [], future: [], now: { lines: [], key: '[]' } }   // undo / redo, see below; not saved
    };
}

/* sessions and activeSessionIndex are initialised after map is created (see below) */
let sessions;
let activeSessionIndex = 0;

/* Convenience accessor – always returns the active session */
function sess() { return sessions[activeSessionIndex]; }

/* ---- EXPORT STATE (functions: see EXPORT WITH PHOTOS below) ---- */
const EXPORT_PHOTOS_KEY = 'tp-export-photos';   // localStorage: '1' = exported files carry the photos
let exportPhotos = prefGet(EXPORT_PHOTOS_KEY) === '1';

/* ---- AUTOSAVE STATE (functions: see AUTOSAVE below) ---- */
const AUTOSAVE_KEY = 'tp-autosave';   // localStorage: '0' = switched off
let autosaveOn    = prefGet(AUTOSAVE_KEY) !== '0';
let autosaveReady = false;            // false until the restore on start has finished, so the empty start state never overwrites saved work
let autosaveBlocked = false;          // the saved work could not be read, or a newer tab saves now: this tab writes nothing
let autosaveFailed = false;           // the last save failed
let autosaveWarned = false;           // a message said that autosave is not working
let autosaveTimer = null;

/* ---- INTERACTION STATE (not per-session) ---- */
const state = {
    mode: 'idle',         // 'idle' | 'drag-line' | 'map-point' | 'horizon'
    activeLineIndex: -1,
    mapPointTarget:  null,  // { lineIndex, pointIndex }: the point the next map click places
    selectedPoint:   null,  // { lineIndex, pointIndex }: picked on the photo or on the map, highlighted on both
    showOriginal:    false, // the photo is drawn without its display adjustments (see toggleOriginal)
    press:           null,  // { line, lineIndex, wasActive, x, y, imgY }: mouse down on a line, not yet a drag or a click
    isDragging:      false,
    dragLine:        null,  // the line being moved while isDragging
    pointDrag:       null,  // { line, pt, origY } while a point is slid along its line on the image
    _horizonMouse:   null
};
/* A press or drag on the photo ends without a result: what it was about is being deleted or left */
function dropPhotoDrag() {
    state.press = null;
    state.isDragging = false;
    state.dragLine = null;
    state.pointDrag = null;
}
let markerDrag = null;   // { marker, pt, origin: {lat, lng}, cancelled } while a geo marker is dragged on the map

/* ---- UNDO / REDO for lines and points ----
   Every image has its own history: snapshots of its lines, taken when an edit is finished
   (historyCommit runs from updateUI and on mouse release, never in the middle of a drag).
   `now` is the state on screen; past and future hold the steps around it. The history lives in
   memory only: it is neither autosaved nor exported. */
const HISTORY_LIMIT = 100;

function historySnap(s) {
    const lines = s.lines.map(l => ({
        x: l.x, colour: l.colour || null, source: l.source || null, pristine: !!l.pristine,
        points: l.points.map(p => ({ y: p.y, geo: p.geo ? { ...p.geo } : null }))
    }));
    // The "grab me" glow is not an edit: it is restored with a step but never makes one
    return { lines, key: JSON.stringify(lines, (k, v) => (k === 'pristine' ? undefined : v)) };
}

function historyBusy() { return state.isDragging || !!state.pointDrag || !!markerDrag; }

function historyCommit() {
    const s = sess();
    if (!s || historyBusy()) return;
    const h = s.history, snap = historySnap(s);
    if (snap.key !== h.now.key) {   // selection changes and clicks without movement are not edits
        h.past.push(h.now);
        if (h.past.length > HISTORY_LIMIT) h.past.shift();
        h.future = [];
    }
    h.now = snap;
}

/* Imported or restored work is the new starting point */
function historyReset(s) {
    s.history = { past: [], future: [], now: historySnap(s) };
}

function historyApply(s, snap) {
    s.lines.forEach((_, lIdx) => clearMapObjectsForLine(lIdx));
    s.mapObjects.geoMarkers = [];
    s.lines = snap.lines.map(l => ({ ...l, points: l.points.map(p => ({ y: p.y, geo: p.geo ? { ...p.geo } : null })) }));
    s.history.now = snap;
    // Line numbers may have shifted: a pending map point is dropped, the active line kept if it still exists
    state.mapPointTarget  = null;
    state.selectedPoint   = null;
    state.activeLineIndex = Math.min(state.activeLineIndex, s.lines.length - 1);
    if (state.mode !== 'horizon') state.mode = state.activeLineIndex === -1 ? 'idle' : 'drag-line';
    s.lines.forEach((_, lIdx) => rebuildMapForLine(lIdx));
    recomputeIntersection();
    render(); updateUI();
}

function undo() {
    const s = sess(), h = s.history;
    if (historyBusy() || h.past.length === 0) return;
    h.future.push(h.now);
    historyApply(s, h.past.pop());
}

function redo() {
    const s = sess(), h = s.history;
    if (historyBusy() || h.future.length === 0) return;
    h.past.push(h.now);
    historyApply(s, h.future.pop());
}

/* ---- ZOOM / PAN helpers ---- */
let isPanning = false, panStart = { x: 0, y: 0 }, panOrigin = { tx: 0, ty: 0 };
const MIN_SCALE = 0.1, MAX_SCALE = 20;
const MIN_FILE_SCALE = 0.001;   // lowest zoom taken from a session file: a very large photo may be fitted below MIN_SCALE

function applyTransform() {
    const v = sess().view;
    canvas.style.transform       = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
    canvas.style.transformOrigin = '0 0';
    drawLines();   // the lines are drawn at screen size and do not move with the photo's CSS transform
    scheduleAutosave();
}

/* Convert mouse client coords → canvas-pixel coords (lines live in canvas space) */
function clientToImage(e) {
    const v    = sess().view;
    const rect = container.getBoundingClientRect();
    return {
        x: (e.clientX - rect.left - v.tx) / v.scale,
        y: (e.clientY - rect.top  - v.ty) / v.scale
    };
}

/* ---- MAP ----
   MapLibre zoom levels are one less than Leaflet's for the same view (its zoom 0 is a
   single 512 px tile). Saved session files use MapLibre zooms since json_version 2. */
const WORLD_VIEW = { center: { lat: 20, lng: 0 }, zoom: 1, bearing: 0, pitch: 0 };

/* The sky fills the space above the horizon of a tilted map instead of the black page (idea from
   briatlon's fork): blue at the top, fading to a pale lavender white at the horizon. Haze, a switch in
   the map panel and off by default, adds a light blue veil over the farthest ground; it looks natural
   but hides distant ranges, which a line-up may need. Without it the fog is fully transparent.
   Sky, a switch next to Haze and on by default, can take the blue away: the dark background shows
   above the horizon then (stars on the globe). Haze works with or without it. MapLibre's atmosphere
   glow around the globe stays off. */
const SKY_ON      = { 'sky-color': '#7fb8ee', 'horizon-color': '#ebe9f6', 'sky-horizon-blend': 1, 'atmosphere-blend': 0 };
const SKY_OFF     = { 'sky-color': 'rgba(0,0,0,0)', 'horizon-color': 'rgba(0,0,0,0)', 'sky-horizon-blend': 1, 'atmosphere-blend': 0 };
const SKY_HAZE    = { 'fog-color': '#a9c7ea', 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.4 };
const SKY_NO_HAZE = { 'fog-color': 'rgba(0,0,0,0)', 'horizon-fog-blend': 0, 'fog-ground-blend': 1 };
let skyApplied = 'sky';   // the map's style starts with the sky and without haze ("sky", "sky haze", "haze" or "")

/* Globe (as in ShadowFinder Web and SiliconAperture) or the flat 2D map (Web Mercator), switched
   next to the basemap dropdown and remembered in this browser. Zoomed in, MapLibre turns the globe
   into the flat map by itself, so the work looks the same in both. See GLOBE for stars and spin. */
const PROJECTION_KEY = 'tp-projection';
let projection = prefGet(PROJECTION_KEY) === 'mercator' ? 'mercator' : 'globe';

/* Without a map nothing below can run: say why, instead of a page that does nothing */
function createMap(options) {
    try { return new maplibregl.Map(options); }
    catch (err) {
        const note = document.createElement('div');
        note.id = 'start-error';
        note.setAttribute('role', 'alert');
        let webgl = false;
        try { webgl = !!document.createElement('canvas').getContext('webgl2'); } catch (e) { /* no */ }
        note.textContent = webgl
            ? 'TracePoint could not start its map. Update your browser, then reload the page.'
            : 'TracePoint needs WebGL 2 to draw its map, and this browser does not provide it. Switch on hardware acceleration (in a virtual machine: 3D acceleration) or use another browser, then reload the page.';
        document.body.appendChild(note);
        throw err;
    }
}

const map = createMap({
    container: 'map-container',
    // Empty style; raster sources are added below. Sky and haze follow the settings once the map has loaded.
    style: { version: 8, sources: {}, layers: [], sky: { ...SKY_ON, ...SKY_NO_HAZE }, projection: { type: projection } },
    center: [WORLD_VIEW.center.lng, WORLD_VIEW.center.lat],
    zoom: WORLD_VIEW.zoom,
    minZoom: 0, maxZoom: 20,
    maxPitch: 85,   // past 85° the horizon gets unstable (as in briatlon's fork); also in MAP_SETTING_RANGES
    attributionControl: { compact: true },   // the ⓘ button folds the credits away; MapLibre folds them on the first drag
    /* Ctrl+drag or right-drag rotates and tilts. aroundCenter: false = plain horizontal drag → bearing;
       the default hybrid mode wobbles when dragging slowly near the centre line. rotateSpeed: degrees
       per pixel of horizontal drag; MapLibre's 0.8 is twitchy, half of it feels right. (MapLibre 5
       called this option rotateDegreesPerPixelMoved.) */
    aroundCenter: false,
    rotateSpeed: 0.4
});
// The compass (reset bearing and tilt) sits top-right on the map, the ruler under it (MapLibre stacks a control added
// later below at the top); Let it spin is top-left (GLOBE), as in ShadowFinder Web. Zooming is the wheel, double-click or keys.
map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }), 'top-right');

let mapReady = false;   // sources and layers can only be added once the style has loaded

/* Middle-button drag pans the map (MapLibre ignores button 1; without this the browser autoscrolls).
   Mirrors the image panel, which also pans with middle-drag. */
(() => {
    const mapCanvas = map.getCanvasContainer();
    let last = null;
    const stop = () => { last = null; mapCanvas.style.cursor = ''; };
    mapCanvas.addEventListener('mousedown', (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        last = { x: e.clientX, y: e.clientY };
        mapCanvas.style.cursor = 'grabbing';
    });
    window.addEventListener('mousemove', (e) => {
        if (!last) return;
        if (!(e.buttons & 4)) return stop();   // button was released outside the window
        const by = [last.x - e.clientX, last.y - e.clientY];
        last = { x: e.clientX, y: e.clientY };
        map.panBy(by, { duration: 0 });
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 1 && last) stop(); });
    window.addEventListener('blur', stop);
})();

function getMapView() {
    const c = map.getCenter();
    return { center: { lat: c.lat, lng: c.lng }, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

function applyMapView(v) {
    map.jumpTo({ center: [v.center.lng, v.center.lat], zoom: v.zoom, bearing: v.bearing ?? 0, pitch: v.pitch ?? 0 });
}

/* Centre on a point at a zoom, keeping the current bearing and pitch */
function jumpTo(p, zoom) {
    map.jumpTo({ center: [p.lng, p.lat], zoom });
}

/* ---- MAP VIEW IN THE URL HASH ----
   #lat,lon,zoom with ,bearing,pitch appended only when either is non-zero. The hash is never sent
   to the server and holds only the view: no lines, points or image data. replaceState keeps the
   back button clean. Zoom is the MapLibre zoom, the same number the session files store. */
function parseViewHash(hash) {
    const parts = hash.replace(/^#/, '').split(',').map(Number);
    if (parts.length < 3 || parts.length > 5 || parts.some(n => !Number.isFinite(n))) return null;
    const [lat, lng, zoom, bearing = 0, pitch = 0] = parts;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || zoom < 0 || zoom > 20 || Math.abs(pitch) > 90) return null;
    return { center: { lat, lng }, zoom, bearing, pitch };
}

function writeViewHash() {
    const v = getMapView();
    let hash = `#${v.center.lat.toFixed(5)},${v.center.lng.toFixed(5)},${v.zoom.toFixed(2)}`;
    const bearing = Math.round(((v.bearing % 360) + 360) % 360) % 360, pitch = Math.round(v.pitch);   // compass style, 0–359
    if (bearing || pitch) hash += `,${bearing},${pitch}`;
    if (hash !== location.hash) setAddress(hash);
}

/* Browsers limit how often the address may change, and Firefox and Safari throw an error past that.
   It is only the address: the next move writes it again. */
function setAddress(url) {
    try { history.replaceState(null, '', url); } catch (err) { /* too often */ }
}

/* Held keys and a middle-button drag end a move on every frame: the address waits for a short rest */
let viewHashTimer = null;
function scheduleViewHash() {
    clearTimeout(viewHashTimer);
    viewHashTimer = setTimeout(writeViewHash, 250);
}

/* The view the address held when the page opened, read once, before the map writes its own view into
   it (it does so as soon as it first settles, before the autosave is restored). A link to a spot wins
   over the saved view; a bookmark without a view must not, so later checks ask this, not the address. */
const START_VIEW = parseViewHash(location.hash);
if (START_VIEW) applyMapView(START_VIEW);
// Not on every frame of the globe's spin (see GLOBE): the browser throttles that many history writes
map.on('moveend', (e) => { if (!e.spin) scheduleViewHash(); });
map.on('moveend', (e) => { if (!e.spin) scheduleAutosave(); });

/* ---- MAP BAR READOUT: bearing (compass style, 0–359), tilt and zoom of the live view ---- */
const mapReadout = document.getElementById('map-readout');
let mapReadoutShown = '';
function updateMapReadout() {
    const bearing = Math.round(((map.getBearing() % 360) + 360) % 360) % 360;
    const html =
        `<span><i>Bearing</i><b>${bearing}°</b></span>` +
        `<span><i>Tilt</i><b>${Math.round(map.getPitch())}°</b></span>` +
        `<span><i>Zoom</i><b>${map.getZoom().toFixed(1)}</b></span>`;
    if (html === mapReadoutShown) return;   // panning and the spin change none of the three
    mapReadoutShown = html;
    mapReadout.innerHTML = html;
}
map.on('move', updateMapReadout);
updateMapReadout();
window.addEventListener('hashchange', () => {
    const v = parseViewHash(location.hash);
    if (v) applyMapView(v);
});

/* Small DOM helper for the map controls (replaces L.DomUtil.create) */
function el(tag, className, parent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (parent) parent.appendChild(node);
    return node;
}

/* sessions initialised after LINE_COLOURS and map are both defined (see below) */

/* ---- TILE LAYER DEFINITIONS ----
   group: the heading the layer is listed under in the basemap dropdown (BASEMAP_GROUPS, in that order;
   custom layers get a "Custom" group of their own). Within a group the order of this list holds. */
const BASEMAP_GROUPS = ['Imagery', 'Historical', 'Maps'];
const TILE_SETS = [
    {
        id: 'esri-sat',
        label: 'Esri Satellite',
        group: 'Imagery',
        layers: [
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: 'Tiles &copy; Esri', maxZoom: 21, maxNativeZoom: 19 } },
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: '', opacity: 0.7, maxZoom: 21, maxNativeZoom: 19 } }
        ]
    },
    {
        id: 's2-2024',
        label: 'Sentinel-2 2024',
        group: 'Imagery',
        layers: [
            { url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg',
              opts: { attribution: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024)',
                      maxZoom: 21, maxNativeZoom: 14 } }
        ]
    },
    {
        id: 'esri-wayback',
        label: 'Esri Wayback',
        group: 'Historical',
        wayback: true,   // the release in the URL is set by the timeline (see ESRI WAYBACK)
        layers: [
            { url: 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/{release}/{z}/{y}/{x}',
              opts: { attribution: 'Tiles &copy; Esri World Imagery Wayback', maxZoom: 21, maxNativeZoom: 19 } }
        ]
    },
    {
        id: 'osm',
        label: 'OpenStreetMap',
        group: 'Maps',
        layers: [
            { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',   // OSM retired the a/b/c subdomains
              opts: { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 } }
        ]
    },
    {
        id: 'esri-streets',
        label: 'Esri Streets',
        group: 'Maps',
        layers: [
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: 'Tiles &copy; Esri', maxZoom: 21, maxNativeZoom: 19 } }
        ]
    },
    {
        id: 'esri-topo',
        label: 'Esri Topo',
        group: 'Maps',
        layers: [
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: 'Tiles &copy; Esri', maxZoom: 21, maxNativeZoom: 19 } }
        ]
    },
    {
        id: 'esri-dark',
        label: 'Esri Dark Gray',
        group: 'Maps',
        layers: [
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: 'Tiles &copy; Esri', maxZoom: 21, maxNativeZoom: 16 } },
            { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
              opts: { attribution: '', maxZoom: 21, maxNativeZoom: 16 } }
        ]
    }
];

/* ---- CUSTOM TILE LAYERS (user-supplied XYZ URLs, stored in this browser only) ---- */
/* The docs on custom layers (tile URLs to try), linked by an ⓘ in the basemap list and in the popup */
const LAYER_DOCS_URL = 'https://github.com/kluter/TracePoint/blob/main/docs/map-layers.md#custom-map-layers';
const INFO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none"/></svg>';
const CUSTOM_LAYERS_KEY = 'tp-custom-layers';

function loadCustomLayers() {
    try {
        const list = JSON.parse(prefGet(CUSTOM_LAYERS_KEY));
        if (!Array.isArray(list)) return [];
        return list.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string' && isValidTileUrl(c.url));
    } catch { return []; }
}

function saveCustomLayers() {
    prefSet(CUSTOM_LAYERS_KEY, JSON.stringify(customLayers));
}

function isValidTileUrl(url) {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return false;
    if (!['{x}', '{y}', '{z}'].every(p => url.includes(p))) return false;
    try { new URL(url.replace(/\{[a-z]+\}/gi, '0')); return true; } catch { return false; }
}

let customLayers = loadCustomLayers();

function allTileSets() {
    return TILE_SETS.concat(customLayers.map(c => ({
        id: c.id,
        label: c.name,
        custom: true,
        layers: [{ url: c.url, opts: { attribution: 'Custom layer', maxZoom: 21 } }]
    })));
}

/* Custom layers fall back to an upscaled lower-zoom tile when a tile is missing.
   Custom sources often stop short of the map's max zoom (e.g. older Esri Wayback
   releases end at z16–18 depending on the area), which would otherwise render black.
   MapLibre has no per-tile hook, so this is a custom "fallback://" protocol: fetch the
   tile; on failure fetch the parent tile and crop the matching quarter onto a canvas. */
const MAX_FALLBACK_LEVELS = 5;

function fallbackUrl(template) {
    return `fallback://t/{z}/{x}/{y}?u=${encodeURIComponent(template)}`;
}

function expandSubdomains(url) {
    return url.includes('{s}') ? ['a', 'b', 'c'].map(s => url.replace('{s}', s)) : [url];
}

const TILE_BUSY = new Set([429, 502, 503, 504]);   // overloaded or limiting requests: the tile is not missing
const TILE_RETRY_MS = 1500;

/* Fetch a tile. decode: also return it as a bitmap (needed for cropping, and to tell an image
   from an error page when the server does not label the response as an image). */
async function fetchTile(url, signal, decode) {
    let res = await fetch(url, { signal });
    if (TILE_BUSY.has(res.status)) {   // one more try; going on to the parent tiles would only add to the load
        await new Promise(r => setTimeout(r, TILE_RETRY_MS * (1 + Math.random())));
        res = await fetch(url, { signal });   // throws at once if the tile is no longer wanted
        if (TILE_BUSY.has(res.status)) throw Object.assign(new Error('tile server busy'), { busy: true });
    }
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!decode && blob.type.startsWith('image/')) return { blob, bmp: null };
    try { return { blob, bmp: await createImageBitmap(blob) }; }
    catch { return null; }   // 200 but not an image
}

maplibregl.addProtocol('fallback', async (params, abort) => {
    const m = params.url.match(/^fallback:\/\/t\/(\d+)\/(\d+)\/(\d+)\?u=(.*)$/);
    if (!m) throw new Error('bad fallback url');
    const z = +m[1], x = +m[2], y = +m[3], tpl = decodeURIComponent(m[4]);
    const size = 256;

    for (let level = 0; level <= MAX_FALLBACK_LEVELS && z - level >= 0; level++) {
        const f = 1 << level;
        const cx = Math.floor(x / f), cy = Math.floor(y / f), cz = z - level;
        const url = tpl.replace('{z}', cz).replace('{x}', cx).replace('{y}', cy).replace('{s}', 'a');

        let got;
        try { got = await fetchTile(url, abort.signal, level > 0); }
        catch (e) { if (abort.signal.aborted || e.busy) throw e; got = null; }
        if (!got) continue;

        if (level === 0) {
            if (got.bmp) got.bmp.close();
            return { data: await got.blob.arrayBuffer() };
        }

        // Crop the part of the parent tile that covers this tile (the parent may be 256 or 512 px)
        const part = got.bmp.width / f;
        const sx = (x - cx * f) * part, sy = (y - cy * f) * part;
        const tile = new OffscreenCanvas(size, size);
        tile.getContext('2d').drawImage(got.bmp, sx, sy, part, part, 0, 0, size, size);
        got.bmp.close();
        return { data: await (await tile.convertToBlob({ type: 'image/png' })).arrayBuffer() };
    }
    throw new Error('tile missing at all fallback levels');
});

let activeTileLayerIds = [];
let activeTileSetId    = null;
let tileErrorShown     = false;

/* Leaflet TileLayer → raster source + raster layer: maxNativeZoom → source maxzoom
   (MapLibre overzooms past it on its own), {s} → one URL per subdomain, opacity → paint. */
function setTileSet(id) {
    const set = allTileSets().find(s => s.id === id) || TILE_SETS[0];
    const previous = activeTileSetId;
    activeTileSetId = set.id;
    prefSet('tp-tileset', set.id);
    if (!mapReady) return;   // applied again from the map's load handler
    // Picking Esri Wayback always starts on the newest imagery: no earlier date is remembered.
    // Without the release list yet, the list sets the newest once it is in (waybackLoadConfig).
    if (set.wayback && previous !== set.id) wayback.release = wayback.releases?.[0]?.id ?? null;

    activeTileLayerIds.forEach(lid => {
        if (map.getLayer(lid))  map.removeLayer(lid);
        if (map.getSource(lid)) map.removeSource(lid);
    });
    activeTileLayerIds = [];
    tileErrorShown = false;
    waybackShow(!!set.wayback);
    if (set.wayback && !wayback.release) return;   // no release known yet: added once the release list is in

    set.layers.forEach((l, i) => {
        const lid = `base-${i}`;
        map.addSource(lid, {
            type: 'raster', tileSize: 256,
            // Wayback: older releases stop at a lower zoom in many places, so it gets the custom layers' fallback
            tiles: set.wayback ? [fallbackUrl(waybackTileUrl(wayback.release))]
                 : set.custom ? [fallbackUrl(l.url)] : expandSubdomains(l.url),
            maxzoom: l.opts.maxNativeZoom ?? l.opts.maxZoom ?? 19,
            attribution: l.opts.attribution || ''
        });
        map.addLayer({
            id: lid, type: 'raster', source: lid,
            paint: { 'raster-opacity': l.opts.opacity ?? 1, 'raster-fade-duration': 0 }
        }, map.getLayer('hillshade') ? 'hillshade' : undefined);   // base imagery stays below the hillshade and the work layers
        activeTileLayerIds.push(lid);
    });
    applyTileDetail(true);
}

/* Distant detail: tile detail toward the horizon of a tilted map, a switch under the basemap list, off
   by default (values from briatlon's fork, "More detail"). Off is MapLibre's own (9.314, 3), which drops
   to coarse tiles quickly with distance: far slopes look blurry, but few tiles load. On, [2, 8] keeps
   distant tiles close to the zoom of the near ones. Past about 55° of tilt that would ask for hundreds
   of tiles (375 at 85° in a small window), so steep views use [6, 2]: still sharper than the default
   at a modest tile count. The 50°/55° pair keeps the map from reloading tiles while the tilt hovers
   around the threshold. Imagery only: the elevation sources keep MapLibre's own choice. */
const MAPLIBRE_TILE_LOD = [9.314, 3];
let tileDetailSteep = false;
let tileDetailApplied = null;   // the values the imagery sources have now, as "levels,ratio"
/* newSources: the imagery layers were just (re)created and have no values yet. Otherwise the values
   are only sent when they change: each send makes MapLibre work out the visible tiles again, and this
   runs on every tilt step and every tick of a map panel slider. */
function applyTileDetail(newSources = false) {
    if (!mapReady) return;
    const pitch = map.getPitch();
    tileDetailSteep = tileDetailSteep ? pitch > 50 : pitch >= 55;
    const [levels, ratio] = !mapSettings.distantDetail ? MAPLIBRE_TILE_LOD : tileDetailSteep ? [6, 2] : [2, 8];
    const key = `${levels},${ratio}`;
    if (key === tileDetailApplied && !newSources) return;
    tileDetailApplied = key;
    activeTileLayerIds.forEach(lid => { if (map.getSource(lid)) map.setSourceTileLodParams(levels, ratio, lid); });
}
map.on('pitch', () => applyTileDetail());

/* With a listener for errors MapLibre no longer logs them itself. Each kind is logged once; a missing
   tile is no error (see ELEVATION_SOURCES). */
const mapErrorsLogged = new Set();
map.on('error', (e) => {
    if (e.error?.status === 404 || /missing at all fallback/.test(e.error?.message)) return;
    const key = `${e.sourceId || ''}|${e.error?.status ?? e.error?.message}`;
    if (mapErrorsLogged.has(key)) return;
    mapErrorsLogged.add(key);
    console.warn('Map:', e.sourceId || '', e.error);
});

/* Mirrors Leaflet's 'tileerror' toast: shown once per custom layer */
map.on('error', (e) => {
    if (tileErrorShown || !e.sourceId || !activeTileLayerIds.includes(e.sourceId)) return;
    const set = allTileSets().find(s => s.id === activeTileSetId);
    if (!set || !set.custom) return;
    tileErrorShown = true;
    showToast(/tile server busy/.test(e.error?.message)
        ? 'The server of the custom layer is busy or limits requests: some tiles are missing. Try again in a moment.'
        : 'Custom layer failed to load — check the URL.');
});

setTileSet(prefGet('tp-tileset') || 'esri-sat');

/* ---- ESRI WAYBACK ----
   Esri's World Imagery as published since 2014, as a basemap with a timeline at the top of the map.
   The timeline only shows the versions that differ where the map is centred, at the zoom of the tiles
   on screen, and dates them by when the imagery was captured (Esri's metadata), not by Esri's release.
   How the versions are found (the way Esri's own Wayback app does it): the tilemap answer for a release
   names the release that tile's imagery actually comes from ("select"); the next question goes to the
   release just older than that one, and so on until a release has no tile there. About one small
   request per version found, plus one metadata query per version for its capture date. Nothing is
   asked while another basemap is active. All endpoints are keyless and send CORS headers (checked
   2026-11). The timeline always opens on the newest imagery, on every page load and every time
   Wayback is picked: the date shown is never remembered, neither in the browser nor in sessions. */
const WAYBACK_CONFIG_URL = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const WAYBACK_TILEMAP    = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap';
prefRemove('tp-wayback-release');   // v2.12.0–v2.12.1 remembered the date shown there
const WAYBACK_MIN_ZOOM   = 11;   // tile zoom (map zoom 10, a town on screen); further out Esri's imagery is a
                                 // mosaic of many dates and the timeline would have nothing useful to say
const WAYBACK_MAX_ZOOM   = 16;   // tile zoom the versions are looked up at, at most: a zoom-16 tile is about
                                 // 600 m wide, so panning around a spot does not start a new lookup every
                                 // few dozen metres, as zoom-19 tiles (about 50 m) did. Esri updates a
                                 // place at all zooms at once, so the list is the same.
const WAYBACK_FALLBACK   = 3692; // World Imagery (Wayback 2026-11-18): shown when the release list cannot
                                 // be loaded on the very first visit, instead of an empty map
const WAYBACK_META_HOST  = /^https:\/\/metadata\.maptiles\.arcgis\.com\//;   // the only server the list may send metadata queries to

const wayback = {
    release:   null,        // the release on screen; the newest one each time Wayback is picked
    releases:  null,        // [{ id, date: 'YYYY-MM-DD', meta: metadata service URL }], newest first
    index:     new Map(),   // release id → position in releases
    loading:   null,        // promise of the release list
    items:     [],          // versions at the map centre: { release, capture (ms or null), source, res }
    itemOf:    new Map(),   // every release that differs at the map centre, newest first → its item; undefined while its date is not known
    tileKey:   null,        // the z/x/y tile the items belong to
    status:    '',
    abort:     null,
    walkCache: new Map(),   // z/x/y → release ids, newest first
    metaCache: new Map()    // release|z/x/y → { capture, source, res }
};

function validRelease(n) { return Number.isInteger(n) && n > 0 ? n : null; }
function waybackActive() { return mapReady && !!allTileSets().find(s => s.id === activeTileSetId)?.wayback; }
function waybackTileUrl(release) { return TILE_SETS.find(s => s.wayback).layers[0].url.replace('{release}', release); }

function waybackLoadConfig() {
    if (!wayback.loading) {
        wayback.loading = fetch(WAYBACK_CONFIG_URL)
            .then(res => res.ok ? res.json() : Promise.reject(new Error('config ' + res.status)))
            .then(cfg => {
                const list = Object.entries(cfg || {}).map(([id, e]) => {
                    const date = /\d{4}-\d{2}-\d{2}/.exec(e?.itemTitle || '');
                    return validRelease(Number(id)) && date && WAYBACK_META_HOST.test(e.metadataLayerUrl || '')
                        ? { id: Number(id), date: date[0], meta: e.metadataLayerUrl } : null;
                }).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
                if (!list.length) throw new Error('empty config');
                wayback.releases = list;
                list.forEach((r, i) => wayback.index.set(r.id, i));
                if (!wayback.release) setWaybackRelease(list[0].id);   // the newest imagery
            })
            .catch(err => { wayback.loading = null; throw err; });   // a later visit may try again
    }
    return wayback.loading;
}

/* Show the imagery of one release. Swaps the tile URL of the existing source, so the map keeps its
   layers and only reloads the imagery. */
function setWaybackRelease(id) {
    id = validRelease(id);
    if (!id) return;
    const changed = id !== wayback.release;
    wayback.release = id;
    if (waybackActive()) {
        const src = map.getSource('base-0');
        if (src && activeTileLayerIds.length) { if (changed) src.setTiles([fallbackUrl(waybackTileUrl(id))]); }
        else setTileSet(activeTileSetId);   // the layer was waiting for a release
    }
    waybackRender();
}

/* Slippy-map tile of a position, and the centre of a tile */
function tileOf(lng, lat, z) {
    const n = 2 ** z, r = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
    return {
        x: Math.min(n - 1, Math.max(0, Math.floor((lng + 180) / 360 * n))),
        y: Math.min(n - 1, Math.max(0, Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)))
    };
}
function tileCentre(z, x, y) {
    const n = 2 ** z;
    return { lng: (x + 0.5) / n * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI };
}

/* The releases that differ at one tile, newest first. [] when the newest release has no tile there. */
async function waybackWalk(z, x, y, signal, onFound) {
    const key = `${z}/${x}/${y}`;
    if (wayback.walkCache.has(key)) {
        const known = wayback.walkCache.get(key);
        known.forEach(onFound);
        return known;
    }
    const list = wayback.releases, found = [];
    let i = 0;
    while (i < list.length) {
        const res = await fetch(`${WAYBACK_TILEMAP}/${list[i].id}/${z}/${y}/${x}`, { signal });
        if (!res.ok) throw new Error('tilemap ' + res.status);   // a failed lookup is not cached: the next move tries again
        const t = await res.json();
        if (t?.error) throw new Error('tilemap error');   // ArcGIS reports errors with status 200
        if (!t?.valid || !Array.isArray(t.data) || t.data[0] !== 1) break;   // no tile in this release (nor, in practice, older ones)
        const sel = validRelease(Array.isArray(t.select) && t.select.length ? t.select[0] : list[i].id);
        const at = wayback.index.get(sel);
        if (at === undefined) break;
        found.push(sel);
        onFound(sel);
        i = Math.max(at, i) + 1;
    }
    wayback.walkCache.set(key, found);
    return found;
}

/* One question to Esri's date server, which is often slow (measured 2026-12: 2–5 s, single answers up to 78 s). One that takes
   too long is asked once more, usually with success. A few at a time: a browser sends no more than that to one server,
   and the time limit would otherwise run out while a question still waits to be sent. */
const WAYBACK_DATE_WAIT = 10000, WAYBACK_DATE_PARALLEL = 6;
const waybackQueue = { open: 0, waiting: [] };
async function waybackAsk(url, signal) {
    for (let attempt = 1; ; attempt++) {
        if (waybackQueue.open < WAYBACK_DATE_PARALLEL) waybackQueue.open++;
        else await new Promise(go => waybackQueue.waiting.push(go));   // takes over the place of one that is done
        const ctrl = new AbortController(), stop = () => ctrl.abort();
        const timer = setTimeout(stop, WAYBACK_DATE_WAIT);
        signal.addEventListener('abort', stop);
        try {
            signal.throwIfAborted();
            const res = await fetch(url, { signal: ctrl.signal });
            if (!res.ok) throw new Error('metadata ' + res.status);
            const json = await res.json();
            if (json?.error) throw new Error('metadata error');   // ArcGIS reports errors with status 200
            return json;
        } catch (err) {
            if (signal.aborted || attempt === 2) throw err;
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            const next = waybackQueue.waiting.shift();
            if (next) next(); else waybackQueue.open--;
        }
    }
}

/* Capture date, source and resolution of a release's imagery at a tile, from its metadata service.
   Layer 0 describes 1.9 cm imagery (tile zoom 23), each next layer half the detail; a coarser layer is
   tried when the one for this zoom has nothing here. */
async function waybackCapture(release, z, x, y, signal) {
    const key = `${release}|${z}/${x}/${y}`;
    if (wayback.metaCache.has(key)) return wayback.metaCache.get(key);
    const r = wayback.releases[wayback.index.get(release)];
    const { lng, lat } = tileCentre(z, x, y);
    let info = { capture: null, source: '', res: null };
    for (let layer = Math.max(0, Math.min(13, 23 - z)); layer <= 13; layer++) {
        // An answer that fails is not cached: the next lookup here asks again
        const json = await waybackAsk(`${r.meta}/${layer}/query?geometry=${lng.toFixed(6)},${lat.toFixed(6)}&geometryType=esriGeometryPoint` +
            `&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE2,NICE_DESC,SRC_RES&returnGeometry=false&f=json`, signal);
        const a = json?.features?.[0]?.attributes;
        if (!a) continue;
        info = { capture: finite(a.SRC_DATE2) ? a.SRC_DATE2 : null,
                 source:  typeof a.NICE_DESC === 'string' ? a.NICE_DESC.trim() : '',
                 res:     finite(a.SRC_RES) ? a.SRC_RES : null };
        break;
    }
    wayback.metaCache.set(key, info);
    return info;
}

/* After each map move: find the versions at the new centre tile (nothing to do while it is the same tile) */
function waybackRefresh() {
    if (!waybackActive()) return;
    const zoom = Math.min(WAYBACK_MAX_ZOOM, Math.round(map.getZoom() + 1));   // 256 px tiles: one zoom above the map's
    if (zoom < WAYBACK_MIN_ZOOM) {
        if (wayback.tileKey === 'far') return;
        if (wayback.abort) wayback.abort.abort();
        wayback.abort = null;
        wayback.tileKey = 'far';
        wayback.items = [];
        wayback.itemOf.clear();
        wayback.status = 'Zoom in to see imagery dates';
        return waybackRender();
    }
    const c = map.getCenter();
    const { x, y } = tileOf(c.lng, c.lat, zoom);
    const key = `${zoom}/${x}/${y}`;
    if (key === wayback.tileKey) return;
    wayback.tileKey = key;
    if (wayback.abort) wayback.abort.abort();
    const ctrl = wayback.abort = new AbortController();
    const current = () => wayback.abort === ctrl;
    wayback.items = [];
    wayback.itemOf.clear();
    wayback.status = 'Finding imagery dates…';
    waybackRender();

    (async () => {
        await waybackLoadConfig();
        // The timeline fills in as versions and their capture dates arrive: the walk is one request after
        // another, so waiting for all of it would leave the bar empty for many seconds
        const found = [], infos = new Map(), pending = [];
        const update = () => {
            if (!current()) return;
            // A new release can change the tile without new imagery (colour, a seam elsewhere, a renamed
            // provider): one entry per capture date, the newest release that has it. Undated imagery (the coarse
            // mosaics shown when zoomed out) is one entry per source
            const items = new Map();   // by capture date
            wayback.itemOf = new Map(found.map(id => {
                const info = infos.get(id);
                if (!info) return [id, undefined];
                const key = info.capture !== null ? info.capture : `undated|${info.source}|${info.res}`;
                if (!items.has(key)) items.set(key, { release: id, ...info });
                return [id, items.get(key)];
            }));
            wayback.items = [...items.values()];
            waybackRender();
        };
        // Where the newest release has no tile at this zoom (Esri enlarges a coarser one), look a few zooms out
        let releases = [];
        for (let z = zoom; z >= Math.max(WAYBACK_MIN_ZOOM - 2, zoom - 4) && !releases.length; z--) {
            const t = tileOf(c.lng, c.lat, z);
            releases = await waybackWalk(z, t.x, t.y, ctrl.signal, (id) => {
                found.push(id);
                const p = waybackCapture(id, z, t.x, t.y, ctrl.signal)
                    .then(info => { infos.set(id, info); update(); },
                          err => { if (ctrl.signal.aborted) throw err; });   // no answer: no mark, rather than a false "undated" one
                p.catch(() => {});   // an aborted lookup is no error; the walk's own failure is caught below
                pending.push(p);
            });
        }
        await Promise.all(pending);
        if (!current()) return;
        if (releases.length && !infos.size) throw new Error('no dates');
        wayback.status = releases.length ? '' : 'No Wayback imagery here.';
        update();
    })().catch(() => {
        if (!current() || ctrl.signal.aborted) return;
        wayback.tileKey = null;   // try again on the next move
        wayback.status = 'Esri Wayback could not be reached.';
        waybackRender();
    });
}
/* A short pause after the map stops: a few quick pans in a row start one lookup, not one each */
let waybackMoveTimer = null;
map.on('moveend', (e) => {
    if (e.spin) return;   // the spinning globe is far out, where the timeline has nothing to show
    clearTimeout(waybackMoveTimer);
    waybackMoveTimer = setTimeout(waybackRefresh, 350);
});

/* ---- WAYBACK TIMELINE (top of the map) ----
   Marks on a time axis, one per imagery version at the map centre, placed by capture date. Drag along
   it or click a mark; ‹ › and the arrow keys step to the next older or newer capture. */
const waybackBar = el('div', 'wayback-bar', document.getElementById('map-container'));
waybackBar.hidden = true;
waybackBar.innerHTML = `
    <div class="wayback-head">
        <button type="button" class="wayback-step" data-step="-1" title="Older imagery" aria-label="Older imagery">‹</button>
        <span class="wayback-date" aria-live="polite"></span>
        <button type="button" class="wayback-step" data-step="1" title="Newer imagery" aria-label="Newer imagery">›</button>
    </div>
    <div class="wayback-track" tabindex="0" role="slider" aria-label="Imagery capture date">
        <div class="wayback-line"></div>
    </div>
    <div class="wayback-axis"></div>`;
const waybackTrack = waybackBar.querySelector('.wayback-track');

const WAYBACK_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/* The time an item is placed at: its capture date, else its release date */
function waybackTime(it) {
    if (it.capture !== null) return it.capture;
    const r = wayback.releases?.[wayback.index.get(it.release)];
    return r ? Date.parse(r.date) : 0;
}

/* Items oldest first */
function waybackSorted() {
    return wayback.items.slice().sort((a, b) => waybackTime(a) - waybackTime(b));
}

/* The item whose imagery is on screen at the centre. A release shows the newest version at or before it. Null when that
   version's date is not known: the next older date would be the date of other imagery. */
function waybackCurrentItem() {
    const at = wayback.index.get(wayback.release);
    if (at === undefined) return null;
    for (const [id, item] of wayback.itemOf) if (wayback.index.get(id) >= at) return item || null;
    return null;
}

function waybackShow(on) {
    waybackBar.hidden = !on;
    if (!on) {
        if (wayback.abort) wayback.abort.abort();
        wayback.abort = null;
        wayback.tileKey = null;
        return;
    }
    waybackRender();
    waybackLoadConfig().then(() => waybackRefresh()).catch(() => {
        wayback.status = 'Esri Wayback could not be reached.';
        // First visit, no release known yet: recent imagery instead of an empty map
        if (!wayback.release) setWaybackRelease(WAYBACK_FALLBACK);
        waybackRender();
    });
}

function waybackRender() {
    if (waybackBar.hidden) return;
    const items = waybackSorted();
    const cur = waybackCurrentItem();
    const label = waybackBar.querySelector('.wayback-date');
    const steps = waybackBar.querySelectorAll('.wayback-step');
    waybackTrack.querySelectorAll('.wayback-mark').forEach(m => m.remove());
    const axis = waybackBar.querySelector('.wayback-axis');
    axis.innerHTML = '';

    if (!items.length) {
        label.textContent = wayback.status || 'Finding imagery dates…';
        label.title = '';
        steps.forEach(b => { b.disabled = true; });
        waybackTrack.removeAttribute('aria-valuetext');
        return;
    }

    const t0 = waybackTime(items[0]), t1 = waybackTime(items[items.length - 1]);
    const pos = (t) => t1 > t0 ? (t - t0) / (t1 - t0) * 100 : 50;
    items.forEach(it => {
        const m = el('div', 'wayback-mark' + (it === cur ? ' active' : ''), waybackTrack);
        m.style.left = pos(waybackTime(it)) + '%';
        m.title = waybackItemText(it);
    });

    // Years along the axis: every year when there is room, else every 2nd or 5th
    const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
    const every = y1 - y0 > 12 ? 5 : y1 - y0 > 6 ? 2 : 1;
    for (let yr = y0 + 1; yr <= y1; yr++) {
        if (yr % every) continue;
        const tick = el('span', 'wayback-year', axis);
        tick.textContent = yr;
        tick.style.left = pos(Date.UTC(yr, 0, 1)) + '%';
    }

    const idx = cur ? items.indexOf(cur) : -1;
    label.textContent = cur ? waybackDateText(cur) : (wayback.status || 'Date unavailable');
    label.title = cur ? waybackItemText(cur) : '';
    steps[0].disabled = idx === 0;
    steps[1].disabled = idx === items.length - 1;
    waybackTrack.setAttribute('aria-valuetext', label.textContent);
}

function waybackDateText(it) {
    return it.capture !== null ? 'Captured ' + WAYBACK_DATE.format(it.capture) : 'Undated imagery';
}

function waybackItemText(it) {
    const extra = [it.source, it.res ? (it.res < 1 ? Math.round(it.res * 100) + ' cm' : it.res.toFixed(1) + ' m') + ' per pixel' : '']
        .filter(Boolean).join(', ');
    return waybackDateText(it) + (extra ? ` (${extra})` : '');
}

function waybackStep(dir) {
    const items = waybackSorted();
    if (!items.length) return;
    const idx = items.indexOf(waybackCurrentItem());
    const next = items[idx < 0 ? (dir > 0 ? items.length - 1 : 0) : Math.max(0, Math.min(items.length - 1, idx + dir))];
    setWaybackRelease(next.release);
}

/* Nearest mark to a pointer position on the track */
function waybackPick(clientX) {
    const items = waybackSorted();
    if (!items.length) return;
    const box = waybackTrack.getBoundingClientRect();
    const t0 = waybackTime(items[0]), t1 = waybackTime(items[items.length - 1]);
    const f = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const t = t0 + f * (t1 - t0);
    const best = items.reduce((a, b) => Math.abs(waybackTime(b) - t) < Math.abs(waybackTime(a) - t) ? b : a);
    setWaybackRelease(best.release);
}

waybackBar.querySelectorAll('.wayback-step').forEach(b => { b.onclick = () => waybackStep(+b.dataset.step); });
waybackTrack.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    waybackTrack.setPointerCapture(e.pointerId);
    waybackTrack.focus({ preventScroll: true });
    waybackPick(e.clientX);
});
waybackTrack.addEventListener('pointermove', (e) => {
    if (waybackTrack.hasPointerCapture(e.pointerId)) waybackPick(e.clientX);
});
waybackBar.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (e.target === waybackTrack && (step || e.key === 'Home' || e.key === 'End')) {
        e.preventDefault();
        if (step) waybackStep(step);
        else { const items = waybackSorted(); if (items.length) setWaybackRelease(items[e.key === 'Home' ? 0 : items.length - 1].release); }
    }
    if (e.key !== 'Escape') e.stopPropagation();   // the map and photo shortcuts stay out of the timeline
});

/* The live map view into a session, when it is left, exported or autosaved */
function saveLiveMap(s) {
    s.mapView = getMapView();
}

/* ---- 3D TERRAIN ---- */
/* Elevation tiles, picked in the map panel (Terrain → Elevation). Both keyless, CORS ok, Terrarium
   encoding. The sources are registered at map load but no tile is requested until terrain or hillshade
   is switched on. Independent of the chosen imagery.
   - AWS: Mapzen Terrarium, 256 px down to zoom 15 everywhere: even, but a mix of older sources.
   - Mapterhorn: 512 px, newer sources (elevation from briatlon's fork). How deep it goes depends on the
     region (checked 2026-11: zoom 17 in the Swiss Alps, 16 around Potsdam, 14 in the Italian Alps, 12 in
     Kenya and Nepal, nothing over open sea). Its tile list names no max zoom; past the regional
     depth the server answers 404 and MapLibre keeps using the coarser tile it has. Those 404s show as
     failed requests in the browser console and are harmless. maxzoom 17 keeps the deepest (Swiss)
     data; a lower one would save some of these requests elsewhere but lose that detail. */
const ELEVATION_SOURCES = {
    aws: {
        label: 'AWS Terrarium',
        source: {
            type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 15,
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
            attribution: 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen Terrarium</a> via AWS'
        }
    },
    mapterhorn: {
        label: 'Mapterhorn',
        source: {
            type: 'raster-dem', encoding: 'terrarium', tileSize: 512, maxzoom: 17,
            tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
            attribution: 'Terrain: <a href="https://mapterhorn.com/attribution/" target="_blank" rel="noopener">© Mapterhorn</a>'
        }
    }
};
let terrainOn = prefGet('tp-terrain') === '1';
let elevationBuilt = null;   // which ELEVATION_SOURCES entry the 'dem' sources were made from

/* (Re)creates the elevation sources and the hillshade layer for the chosen elevation tiles.
   Hillshade gets a DEM source of its own (same tiles): sharing one with the 3D terrain makes MapLibre
   render both from a lower-resolution copy. Hidden layers request nothing. */
function buildElevationSources(id) {
    if (map.getTerrain()) map.setTerrain(null);   // applyMapSettings switches it on again
    if (map.getLayer('hillshade')) map.removeLayer('hillshade');
    ['dem', 'dem-shade'].forEach(sid => { if (map.getSource(sid)) map.removeSource(sid); });
    const src = ELEVATION_SOURCES[id].source;
    map.addSource('dem', { ...src });
    map.addSource('dem-shade', { ...src });
    map.addLayer({
        id: 'hillshade', type: 'hillshade', source: 'dem-shade', layout: { visibility: 'none' },
        paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#000', 'hillshade-highlight-color': '#fff', 'hillshade-accent-color': '#000' }
    }, map.getLayer('buildings') ? 'buildings' : 'ellipse');   // above the basemap, below buildings, rays and ellipse
    elevationBuilt = id;
}

function setTerrain(on) {
    terrainOn = on;
    prefSet('tp-terrain', on ? '1' : '0');
    applyMapSettings();
    syncMapPanel();   // the Height slider depends on it
}

/* ---- MAP SETTINGS: how the terrain looks and what the camera may do ----
   Kept in this browser, for the map as a whole: not per image and not exported.
   Field of view and camera limits after briatlon's map options. */
const MAP_SETTINGS_KEY = 'tp-map-settings';
const MAP_SETTING_RANGES = {   // [min, max, default]
    exaggeration: [1, 3, 1],
    fov:          [10, 90, 37],     // vertical field of view in degrees; MapLibre's own default is 36.87
    maxPitch:     [0, 85, 85],
    minZoom:      [0, 20, 0],
    maxZoom:      [0, 20, 20],
    buildingsOpacity: [20, 100, 80]   // percent
};

function loadMapSettings() {
    let saved = {};
    try { saved = JSON.parse(prefGet(MAP_SETTINGS_KEY)) || {}; } catch (err) { /* start from the defaults */ }
    const s = {
        hillshade: saved.hillshade === true, buildings: saved.buildings === true, distantDetail: saved.distantDetail === true,
        elevation: ELEVATION_SOURCES[saved.elevation] ? saved.elevation : 'aws',
        haze: saved.haze === true, sky: saved.sky !== false   // the sky is on unless switched off
    };
    Object.entries(MAP_SETTING_RANGES).forEach(([key, [min, max, def]]) => {
        s[key] = finite(saved[key]) ? Math.min(max, Math.max(min, saved[key])) : def;
    });
    if (s.minZoom > s.maxZoom) { s.minZoom = MAP_SETTING_RANGES.minZoom[2]; s.maxZoom = MAP_SETTING_RANGES.maxZoom[2]; }
    return s;
}

let mapSettings = loadMapSettings();

function applyMapSettings() {
    const s = mapSettings;
    map.setVerticalFieldOfView(s.fov);
    map.setMaxPitch(s.maxPitch);
    map.setMinZoom(0);            // out of the way first: a new maximum below the old minimum would be refused
    map.setMaxZoom(s.maxZoom);
    map.setMinZoom(s.minZoom);
    if (!mapReady) return;        // terrain and hillshade need the style; applied again from the map's load handler
    if (elevationBuilt !== s.elevation) buildElevationSources(s.elevation);
    /* This runs on every tick of a map panel slider: terrain and sky are only set again when they
       change, since setting either one makes MapLibre rebuild it, even with the same values. */
    const terrain = map.getTerrain();
    if (terrainOn ? !terrain || terrain.exaggeration !== s.exaggeration : terrain) {
        map.setTerrain(terrainOn ? { source: 'dem', exaggeration: s.exaggeration } : null);
    }
    map.setLayoutProperty('hillshade', 'visibility', s.hillshade ? 'visible' : 'none');
    applyBuildings();
    applyTileDetail();
    const sky = [s.sky && 'sky', s.haze && 'haze'].filter(Boolean).join(' ');
    if (skyApplied !== sky) {
        map.setSky({ ...(s.sky ? SKY_ON : SKY_OFF), ...(s.haze ? SKY_HAZE : SKY_NO_HAZE) });
        skyApplied = sky;
    }
}

/* ---- 3D BUILDINGS ----
   OpenStreetMap buildings as blocks on top of any basemap, to line up rooflines and skylines on the
   tilted map. Vector tiles from OpenFreeMap (keyless, OpenMapTiles schema). Source and layer exist
   only while the switch is on: off removes them, so that server is not contacted at all. */
const BUILDINGS_TILEJSON = 'https://tiles.openfreemap.org/planet';
const BUILDINGS_MIN_ZOOM = 13;   // the tiles carry buildings from here on
const BUILDING_FALLBACK_HEIGHT = 5;   // metres, for the rare building without a height in the tiles

function applyBuildings() {
    const s = mapSettings;
    if (!s.buildings) {
        if (map.getLayer('buildings'))  map.removeLayer('buildings');
        if (map.getSource('buildings')) map.removeSource('buildings');
        return;
    }
    if (!map.getSource('buildings')) map.addSource('buildings', { type: 'vector', url: BUILDINGS_TILEJSON });
    if (!map.getLayer('buildings')) {
        map.addLayer({
            id: 'buildings', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building',
            minzoom: BUILDINGS_MIN_ZOOM,
            filter: ['!=', ['get', 'hide_3d'], true],   // outlines that only repeat the parts of a detailed building
            paint: {
                'fill-extrusion-color':  '#d9d9d6',
                'fill-extrusion-height': ['coalesce', ['get', 'render_height'], BUILDING_FALLBACK_HEIGHT],
                'fill-extrusion-base':   ['coalesce', ['get', 'render_min_height'], 0],
                'fill-extrusion-vertical-gradient': true   // sides a little darker than the roofs
            }
        }, 'ellipse');   // above basemap and hillshade, below rays and ellipse
    }
    map.setPaintProperty('buildings', 'fill-extrusion-opacity', s.buildingsOpacity / 100);
}

function setMapSetting(key, value) {
    mapSettings[key] = value;
    // The zoom limits push each other instead of crossing
    if (key === 'minZoom' && value > mapSettings.maxZoom) mapSettings.maxZoom = value;
    if (key === 'maxZoom' && value < mapSettings.minZoom) mapSettings.minZoom = value;
    prefSet(MAP_SETTINGS_KEY, JSON.stringify(mapSettings));
    applyMapSettings();
    syncMapPanel();
}

/* Full-frame focal length with the same vertical field of view (24 mm sensor height, landscape):
   set it to the lens in a photo's EXIF and the tilted map shows the scene with that perspective. */
function fovToFocal(fov) { return 12 / Math.tan(fov * DEG / 2); }

/* ---- MAP PANEL: terrain, buildings and camera in one place ---- */
/* Opens from the ☰ button in the map bar under the map header. It stays open while its controls are
   used; a click on the map or outside it, Esc or the button closes it.
   The basemap has a dropdown of its own in the map header (see BASEMAP DROPDOWN). */
let layerMenu = null;      // the panel
let layerList = null;      // the basemap dropdown's list, redrawn by renderLayerMenu
const mapPanelSync = [];   // one function per control: bring it in line with the settings

function syncMapPanel() { mapPanelSync.forEach(fn => fn()); }

function buildLayerSwitcher() {
    const wrap = document.getElementById('layer-switcher-wrap');

    const btn = el('button', 'layer-burger', wrap);
    btn.type = 'button';
    btn.title = 'Terrain, buildings and camera';
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <line x1="1.5" y1="5" x2="14.5" y2="5"/><line x1="1.5" y1="11" x2="14.5" y2="11"/>
        <circle cx="5.5" cy="5" r="2" fill="#151515"/><circle cx="10.5" cy="11" r="2" fill="#151515"/>
    </svg>`;

    const menu = el('div', 'layer-menu map-panel', wrap);
    menu.style.display = 'none';
    layerMenu = menu;

    const section = (title) => {
        el('div', 'map-panel-title', menu).textContent = title;
        return el('div', 'map-panel-body', menu);
    };
    const row = (parent, label, title) => {
        const r = el('div', 'adjust-row', parent);
        if (title) r.title = title;
        const id = `map-opt-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const l = el('label', '', r);
        l.textContent = label;
        l.htmlFor = id;
        return { r, id };
    };
    const addSwitch = (parent, label, title, get, set) => {
        const { r, id } = row(parent, label, title);
        const input = el('input', 'adjust-switch', r);
        input.type = 'checkbox'; input.id = id; input.setAttribute('role', 'switch');
        const val = el('span', 'adjust-val', r);
        input.onchange = () => set(input.checked);
        mapPanelSync.push(() => { input.checked = get(); val.textContent = get() ? 'On' : 'Off'; });
    };
    /* A slider for one map setting; double-click puts it back to its default */
    const addSlider = (parent, label, title, key, step, fmt, enabled = () => true) => {
        const [min, max, def] = MAP_SETTING_RANGES[key];
        const { r, id } = row(parent, label, title);
        const input = el('input', '', r);
        input.type = 'range'; input.id = id; input.min = min; input.max = max; input.step = step;
        const val = el('span', 'adjust-val', r);
        input.oninput    = () => setMapSetting(key, +input.value);
        input.ondblclick = () => { input.blur(); setMapSetting(key, def); };
        mapPanelSync.push(() => {
            if (document.activeElement !== input) input.value = mapSettings[key];   // not under the dragging thumb
            val.textContent = fmt(mapSettings[key]);
            input.disabled = !enabled();
            r.classList.toggle('disabled', !enabled());
        });
    };

    // Terrain
    const terrain = section('Terrain');
    addSwitch(terrain, '3D terrain', 'Relief from the elevation tiles picked under Elevation. Tilt the map (Ctrl+drag) to see it.',
        () => terrainOn, setTerrain);
    addSlider(terrain, 'Height', 'How much the relief is exaggerated. Needs 3D terrain.',
        'exaggeration', 0.1, v => `${v.toFixed(1)}×`, () => terrainOn);
    addSwitch(terrain, 'Hillshade', 'Shades the slopes on top of the basemap, with or without 3D terrain. Uses the same elevation tiles.',
        () => mapSettings.hillshade, on => setMapSetting('hillshade', on));
    addSwitch(terrain, 'Sky', 'The blue sky above the horizon of a tilted map. Off: the dark background shows there instead, with stars on the globe.',
        () => mapSettings.sky, on => setMapSetting('sky', on));
    addSwitch(terrain, 'Haze', 'A light blue veil over the farthest ground of a tilted map, like the air in a real view. Hides distant ranges.',
        () => mapSettings.haze, on => setMapSetting('haze', on));
    {   // Which elevation tiles 3D terrain and hillshade use
        const { r, id } = row(terrain, 'Elevation', 'Elevation tiles for 3D terrain and hillshade. AWS Terrarium: even detail everywhere. Mapterhorn: newer data, finer in parts of Europe (Alps, Germany), coarser in other places.');
        const select = el('select', 'map-panel-select', r);
        select.id = id;
        Object.entries(ELEVATION_SOURCES).forEach(([key, e]) => {
            const o = el('option', '', select);
            o.value = key; o.textContent = e.label;
        });
        select.onchange = () => setMapSetting('elevation', select.value);
        mapPanelSync.push(() => { select.value = mapSettings.elevation; });
    }

    // Buildings
    const buildings = section('Buildings');
    addSwitch(buildings, '3D buildings', `OpenStreetMap buildings as 3D blocks, from zoom ${BUILDINGS_MIN_ZOOM}. Loaded from OpenFreeMap while this is on. Tilt the map (Ctrl+drag) to see them rise.`,
        () => mapSettings.buildings, on => setMapSetting('buildings', on));
    addSlider(buildings, 'Opacity', 'How much of the basemap shows through the blocks',
        'buildingsOpacity', 5, v => `${v}%`, () => mapSettings.buildings);

    // Camera
    const camera = section('Camera');
    addSlider(camera, 'Field of view', 'Strength of the perspective when the map is tilted. The focal length is the full-frame lens with the same vertical angle.',
        'fov', 1, v => `${v}° · ${Math.round(fovToFocal(v))} mm`);
    addSlider(camera, 'Max tilt', 'How far the map can be tilted', 'maxPitch', 1, v => `${v}°`);
    addSlider(camera, 'Min zoom', 'How far out the map can zoom', 'minZoom', 1, v => `${v}`);
    addSlider(camera, 'Max zoom', 'How far in the map can zoom', 'maxZoom', 1, v => `${v}`);

    const actions = el('div', 'map-panel-actions', camera);
    const action = (label, title, fn) => {
        const b = el('button', '', actions);
        b.type = 'button'; b.textContent = label; b.title = title;
        b.onclick = fn;
        return b;
    };
    action('North up', 'Turn the map to north; the tilt stays',  () => map.easeTo({ bearing: 0 }));
    action('Top down', 'Look straight down; the bearing stays', () => map.easeTo({ pitch: 0 }));
    action('Reset', 'All sliders back to their defaults: terrain height, buildings opacity, field of view and the camera limits', () => {
        Object.keys(MAP_SETTING_RANGES).forEach(key => { mapSettings[key] = MAP_SETTING_RANGES[key][2]; });
        setMapSetting('fov', mapSettings.fov);
    }).classList.add('map-panel-reset');

    renderLayerMenu();
    syncMapPanel();

    const close = () => { menu.style.display = 'none'; };
    btn.onclick = () => {
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
        if (menu.style.display !== 'none') { hideHelp(); closeBasemapMenu(); closeGoogleKeyMenu(); closeGisMenu(); }   // only one of them is open
    };
    map.on('click', close);
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target) && e.target.isConnected) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    menu.addEventListener('wheel', (e) => e.stopPropagation());   // scrolling the panel must not zoom anything under it
}

/* ---- BASEMAP DROPDOWN ----
   In the map header, where the title used to be: the button shows the active basemap, the list has
   the built-in layers, then the custom ones with edit and remove, then "add". Picking one closes it. */
const basemapBtn = document.getElementById('btn-basemap');
layerList = document.getElementById('basemap-menu');

function closeBasemapMenu() {
    layerList.style.display = 'none';
    basemapBtn.setAttribute('aria-expanded', 'false');
}

basemapBtn.onclick = () => {
    if (layerList.style.display !== 'none') { closeBasemapMenu(); return; }
    layerList.style.display = 'block';
    basemapBtn.setAttribute('aria-expanded', 'true');
    hideHelp();
    closeGoogleKeyMenu();
    closeGisMenu();
    if (layerMenu) layerMenu.style.display = 'none';
};
document.addEventListener('click', (e) => {
    if (!document.getElementById('basemap-wrap').contains(e.target) && e.target.isConnected) closeBasemapMenu();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBasemapMenu(); });
layerList.addEventListener('wheel', (e) => e.stopPropagation());

function renderLayerMenu() {
    const list = layerList;
    list.innerHTML = '';
    const active = allTileSets().find(s => s.id === activeTileSetId) || TILE_SETS[0];
    document.getElementById('basemap-name').textContent = active.label;
    basemapBtn.title = `Basemap: ${active.label}`;

    // Entries are reachable with Tab and picked with Enter or Space, like buttons
    const focusable = (item) => {
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.addEventListener('keydown', (e) => {
            if (e.target !== item || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            e.stopPropagation();   // not a shortcut, and Space does not pan the photo
            item.click();
        });
    };
    const addItem = (set) => {
        const item = el('div', 'layer-item', list);
        item.dataset.id = set.id;
        focusable(item);
        if (set.id === activeTileSetId) { item.classList.add('active'); item.setAttribute('aria-current', 'true'); }
        item.onclick = (e) => {
            closeGoogle(); setTileSet(set.id); renderLayerMenu(); closeBasemapMenu();
            // Picked with the keyboard (no mouse click count): focus goes back to the button, not lost.
            // A mouse pick leaves focus alone, so Space keeps panning the photo.
            if (e.detail === 0) basemapBtn.focus();
        };
        if (!set.custom) { item.textContent = set.label; return; }

        item.classList.add('layer-item-custom');
        const label = el('span', 'layer-label', item);
        label.textContent = set.label;
        const edit = el('button', 'layer-action', item);
        edit.title = 'Edit layer';
        edit.textContent = '✎';
        edit.onclick = (e) => { e.stopPropagation(); closeBasemapMenu(); openLayerModal(set.id); };
        const del = el('button', 'layer-action layer-action-delete', item);
        del.title = 'Remove layer';
        del.textContent = '×';
        del.onclick = (e) => { e.stopPropagation(); removeCustomLayer(set.id); };
    };

    // A small heading per group; the first one needs no line above it
    const heading = (text) => {
        const h = el('div', 'layer-group' + (list.children.length ? '' : ' first'), list);
        h.textContent = text;
    };
    BASEMAP_GROUPS.forEach(g => {
        const sets = TILE_SETS.filter(s => s.group === g);
        if (!sets.length) return;
        heading(g);
        sets.forEach(addItem);
    });
    const custom = allTileSets().filter(s => s.custom);
    if (custom.length) heading('Custom');
    else el('div', 'layer-divider', list);
    custom.forEach(addItem);

    const add = el('div', 'layer-item layer-add', list);
    el('span', 'layer-label', add).textContent = '＋ Add custom layer…';
    focusable(add);
    add.onclick = () => { closeBasemapMenu(); openLayerModal(null); };
    // ⓘ at the end of the row: the docs on custom layers, with tile URLs to try
    const info = el('a', 'info-link', add);
    info.href = LAYER_DOCS_URL;
    info.target = '_blank';
    info.rel = 'noopener';
    info.title = 'Custom layers: how they work, and tile URLs to try';
    info.setAttribute('aria-label', info.title);
    info.innerHTML = INFO_ICON;
    info.onclick = (e) => { e.stopPropagation(); closeBasemapMenu(); };   // only the link, not "add"

    // How sharp the imagery stays toward the horizon (see applyTileDetail); the list stays open
    el('div', 'layer-divider', list);
    const detail = el('div', 'layer-option', list);
    detail.innerHTML =
        `<label for="distant-detail-switch" title="Sharper imagery toward the horizon of a tilted map, for every basemap. Loads more tiles, so the map can fill in more slowly.">
             Distant detail</label>
         <input type="checkbox" id="distant-detail-switch" class="adjust-switch" role="switch" aria-label="Distant detail" ${mapSettings.distantDetail ? 'checked' : ''}>`;
    detail.querySelector('input').onchange = (e) => setMapSetting('distantDetail', e.target.checked);
}

function removeCustomLayer(id) {
    customLayers = customLayers.filter(c => c.id !== id);
    saveCustomLayers();
    if (activeTileSetId === id) setTileSet('esri-sat');
    renderLayerMenu();
}

buildLayerSwitcher();
applyMapSettings();   // camera settings now; terrain and hillshade follow when the style has loaded

/* ---- CUSTOM LAYER POPUP ---- */
const layerModal      = document.getElementById('layer-modal');
const layerForm       = document.getElementById('layer-form');
const layerNameInput  = document.getElementById('layer-name');
const layerUrlInput   = document.getElementById('layer-url');
const layerUrlHint    = document.getElementById('layer-url-hint');
const btnLayerSave    = document.getElementById('btn-layer-save');
let editingLayerId    = null;

function openLayerModal(id) {
    editingLayerId = id;
    const existing = customLayers.find(c => c.id === id);
    document.getElementById('layer-modal-title').textContent = existing ? 'Edit custom layer' : 'Add custom layer';
    btnLayerSave.textContent = existing ? 'Save' : 'Add';
    layerNameInput.value = existing ? existing.name : '';
    layerUrlInput.value  = existing ? existing.url  : '';
    validateLayerForm();
    layerModal.style.display = 'flex';
    layerNameInput.focus();
}

function closeLayerModal() {
    layerModal.style.display = 'none';
    editingLayerId = null;
}

function validateLayerForm() {
    const url = layerUrlInput.value.trim();
    const urlOk = isValidTileUrl(url);
    layerUrlHint.classList.toggle('field-error', url !== '' && !urlOk);
    btnLayerSave.disabled = !(urlOk && layerNameInput.value.trim());
}

layerNameInput.addEventListener('input', validateLayerForm);
layerUrlInput.addEventListener('input', validateLayerForm);

layerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (btnLayerSave.disabled) return;
    const name = layerNameInput.value.trim();
    const url  = layerUrlInput.value.trim();
    const existing = customLayers.find(c => c.id === editingLayerId);
    let id;
    if (existing) {
        existing.name = name;
        existing.url  = url;
        id = existing.id;
    } else {
        id = 'custom-' + Date.now().toString(36);
        customLayers.push({ id, name, url });
    }
    saveCustomLayers();
    if (!existing || activeTileSetId === id) setTileSet(id);
    renderLayerMenu();
    closeLayerModal();
});

document.getElementById('btn-layer-cancel').onclick = closeLayerModal;
document.getElementById('btn-layer-modal-close').onclick = closeLayerModal;
layerModal.addEventListener('mousedown', (e) => { if (e.target === layerModal) closeLayerModal(); });
layerModal.addEventListener('keydown', (e) => {
    e.stopPropagation();   // keep app shortcuts (E, R, Space, …) from firing behind the popup
    if (e.key === 'Escape') closeLayerModal();
});

/* ============================================================
   COORDINATE SEARCH – paste or type coordinates → numbered pin
   Pins live only in memory: not saved, not part of any session.
   ============================================================ */

/* Parse "52.40, 13.06", "52.4012° N, 13.0645° E", "52°24'04.4"N 13°03'52.4"E"
   and Google Maps links. Returns { lat, lng } or null. */
function parseCoordinates(text) {
    const s = String(text || '').trim();
    if (!s || s.length > 2000) return null;

    if (/^https?:\/\//i.test(s)) {
        const known = parseCoordinateUrl(s);   // Apple, Bing, Yandex, OpenStreetMap, Lookmap, Baidu, Google Earth search, lat=/lon=
        if (known !== undefined) return known;
        // A Google Maps place link: "@" is only the middle of the map, the place itself follows as
        // !3dLAT!4dLNG. With several places the map decides. "@…,3a" is Street View: the photo's own spot
        if (/^https?:\/\/([a-z0-9-]+\.)*google\.[a-z.]+\//i.test(s) && !/@[-\d.,]+,3a,/.test(s)) {
            const places = new Map([...s.replace(/%21/g, '!').matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)].map(p => [p[0], p]));
            if (places.size === 1) { const [p] = places.values(); return validLatLng(+p[1], +p[2]); }
            // Coordinates that were searched for ("/search/52.1,+13.2"): only with the comma, "12+34" is any text
            const text = !places.size && /\/maps\/(?:search|place)\/([^/?#]+)/.exec(s)?.[1];
            if (text) {
                let typed = '';
                try { typed = decodeURIComponent(text.replace(/\+/g, ' ')); } catch (err) { /* a broken address */ }
                const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(typed);
                if (pair) return validLatLng(+pair[1], +pair[2]);
            }
        }
        const m = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) ||
                  s.match(/[?&](?:q|ll|query|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i);
        return m ? validLatLng(+m[1], +m[2]) : null;
    }

    const plain = s.replace(/[‐-–−]/g, '-')                           // typographic minus signs
                   .replace(/[​-‏‪-‮⁠﻿]/g, '');        // invisible characters that come along when copying
    return parseWebMercator(plain) || parseCoordinateText(plain);
}

/* Two numbers with their letters (N S E W) or labels (lat, lon), before or after the number.
   The text is read piece by piece, and anything that has no place in coordinates rejects all of it:
   a wrong pin is worse than none. */
const COORD_NUMBER = /([-+]?\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*'\s*)?(?:(\d+(?:\.\d+)?)\s*"\s*)?/y;
const COORD_LETTER = /(north|south|east|west|[nsew])(?![a-z])\.?(?:\s*[:=])?/iy;
const COORD_LABEL  = /(latitude|lat|longitude|long|lon|lng)(?![a-z])\.?(?:\s*[:=])?/iy;
const COORD_FILLER = /(?:coordinates?|coords?|gps|geo|location|position)(?![a-z])(?:\s*:)?|[\s,;|~&@()[\]{}/]/iy;

function parseCoordinateText(text) {
    const s = text.replace(/[′‘’´]/g, "'").replace(/[″“”]|''/g, '"')
        .replace(/[º˚]|(?<![a-z])deg(?:rees?)?(?![a-z])/gi, '°')
        .replace(/lat(?=l(?:on|ng))/gi, 'lat ')                                      // "LatLng(…)"
        .replace(/^(["'])([^"']*|.*[NSEW])\1$/is, '$2')                              // the whole text in quotes
        .replace(/(["'])(lat(?:itude)?|lng|lon(?:g|gitude)?|[-+]?\d+\.\d+)\1/gi, '$2')   // JSON: "lat": "52.40"
        .replace(/[\s.,;]+$/, '');

    const numbers = [], letters = [], labels = [];
    for (let pos = 0; pos < s.length;) {
        const read = (re) => { re.lastIndex = pos; return re.exec(s); };
        let m;
        if ((m = read(COORD_NUMBER))) {
            const [, deg, min, sec] = m;
            if ((min && +min >= 60) || (sec && +sec >= 60)) return null;
            const raw = m[0].trimEnd();   // the space behind it is a separator, see below
            numbers.push({ raw, start: pos, end: pos + raw.length, negative: deg.startsWith('-'),
                           v: Math.abs(+deg) + (min ? +min / 60 : 0) + (sec ? +sec / 3600 : 0) });
            pos += raw.length;
            continue;
        }
        if ((m = read(COORD_LETTER))) letters.push({ is: m[1][0].toUpperCase(), start: pos, end: pos + m[0].length });
        else if ((m = read(COORD_LABEL))) labels.push({ is: /^lat/i.test(m[1]) ? 'lat' : 'lng', start: pos, end: pos + m[0].length });
        else if (!(m = read(COORD_FILLER))) return null;
        pos += m[0].length;
    }
    if (numbers.length !== 2 || letters.length > 2 || labels.length > 2) return null;

    let [a, b] = numbers;
    const gap = s.slice(a.end, b.start);
    // Side by side, only a sign ("+40.71-074.00") or unit signs keep two numbers apart; "5-12" is a range
    if (!gap && !(/^[-+]/.test(a.raw) && /^[-+]/.test(b.raw)) && !(/[°'"]$/.test(a.raw) && /[°'"]$/.test(b.raw))) return null;
    if (gap.includes('/') && !(a.raw.includes('.') && b.raw.includes('.')) && !letters.length && !labels.length) return null;   // a date

    // Two letters (or labels) belong to the numbers in their order, whichever side they are on. A single one
    // between the numbers belongs to the first, unless it is a label, follows a comma or touches the second.
    const assign = (marks, key) => {
        if (marks.length === 2) { a[key] = marks[0].is; b[key] = marks[1].is; return; }
        const [m] = marks;
        if (!m) return;
        const before = s.slice(a.end, m.start), after = s.slice(m.end, b.start);
        const second = m.start > b.start ||
                       (m.start > a.start && (key === 'label' || /[,;]/.test(before) || (before && !after)));
        (second ? b : a)[key] = m.is;
    };
    assign(letters, 'letter');
    assign(labels, 'label');

    for (const n of numbers) {
        const axis = n.letter && (/[NS]/.test(n.letter) ? 'lat' : 'lng');
        if (axis && n.label && axis !== n.label) return null;
        n.axis = axis || n.label;
        if (n.negative || n.letter === 'S' || n.letter === 'W') n.v = -n.v;
    }
    if (a.axis && a.axis === b.axis) return null;
    if (a.axis === 'lng' || b.axis === 'lat') [a, b] = [b, a];                                       // letters and labels decide
    else if (!a.axis && !b.axis && Math.abs(a.v) > 90 && Math.abs(b.v) <= 90) [a, b] = [b, a];       // lng first
    return validLatLng(a.v, b.v);
}

/* ---- LINKS FROM OTHER MAP SERVICES ----
   Formats after briatlon's coordinatePaste.js. A known service is read by its own rules and the answer
   is final (Yandex writes longitude first, so a generic rule would get it wrong); undefined means
   "not a service known here", and the generic rules in parseCoordinates get their turn. */
function parseCoordinateUrl(s) {
    let url;
    try { url = new URL(s.replace(/\\&/g, '&')); } catch (err) { return null; }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const q = url.searchParams, hash = new URLSearchParams(url.hash.slice(1));
    const NUM = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
    const pair = (text, sep = ',', lngFirst = false) => {
        const m = (text || '').match(new RegExp(`^\\s*(${NUM})\\s*${sep}\\s*(${NUM})\\s*$`));
        return m ? validLatLng(+m[lngFirst ? 2 : 1], +m[lngFirst ? 1 : 2]) : null;
    };

    if (host === 'maps.apple.com') return pair(q.get('coordinate') ?? q.get('ll') ?? q.get('q'));
    if (host === 'bing.com')       return pair(q.get('cp'), '~');
    if (/^yandex\.[a-z.]+$/.test(host)) return pair(q.get('ll'), ',', true);
    if (host === 'openstreetmap.org' || host === 'osm.org') {
        if (q.has('mlat') && q.has('mlon')) return pair(`${q.get('mlat')},${q.get('mlon')}`);
        const view = hash.get('map')?.split('/');             // #map=zoom/lat/lng
        return view?.length === 3 ? pair(`${view[1]},${view[2]}`) : null;
    }
    if (host === 'lookmap.skzk.dev') {
        const view  = hash.get('c')?.split('/');              // #c=zoom/lat/lng, optional p=lat/lng
        const point = hash.get('p')?.split('/') ?? view?.slice(1);
        return point?.length === 2 ? pair(point.join(',')) : null;
    }
    if (host === 'map.baidu.com') {
        const m  = url.pathname.match(new RegExp(`^/@(${NUM}),(${NUM})`));   // Baidu's own projected metres
        const ll = m && baiduMercatorToWgs84(+m[1], +m[2]);
        return ll ? validLatLng(ll.lat, ll.lng) : null;
    }
    if (host === 'earth.google.com') {
        const m = url.pathname.match(/^\/web\/search\/([^/]+)/);
        if (m) { try { const p = pair(decodeURIComponent(m[1])); if (p) return p; } catch (err) { /* not a pair */ } }
    }
    if (q.has('lat') && (q.has('lon') || q.has('lng'))) return pair(`${q.get('lat')},${q.get('lon') ?? q.get('lng')}`);
    return undefined;
}

/* Short links carry no coordinates; reading them would mean asking their server where they lead */
function isShortMapLink(text) {
    const m = String(text || '').trim().match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?/i);
    if (!m) return false;
    const host = m[1].toLowerCase().replace(/^www\./, '');
    return ['maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.apple', 'binged.it', 'bit.ly', 't.co', 'tinyurl.com'].includes(host) ||
           (/^yandex\./.test(host) && /^\/maps\/-\//.test(m[2] || ''));
}
const SHORT_LINK_NOTE = "Short links can't be read here. Open it and copy the full address.";

/* Web Mercator metres (EPSG:3857) as "x, y", with or without a leading @. Only taken when a number is
   far too large for degrees, so it cannot be mistaken for latitude and longitude. */
function parseWebMercator(s) {
    const m = s.match(/^@?\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const x = +m[1], y = +m[2], RADIUS = 6378137, MAX = Math.PI * RADIUS;
    if (Math.max(Math.abs(x), Math.abs(y)) <= 1000 || Math.abs(x) > MAX || Math.abs(y) > MAX) return null;
    return validLatLng(Math.atan(Math.sinh(y / RADIUS)) * RAD, x / RADIUS * RAD);
}

/* ---- BAIDU ----
   Baidu Maps shows its own projected coordinates (BD-09 Mercator). This turns them into an approximate
   WGS84 position, in the browser: good to some metres, enough to land on the right spot.
   BD09 conversion adapted from https://github.com/46319943/BD09Convertor (via briatlon's baiduCoordinates.js):

   Copyright (c) 2018 The Python Packaging Authority

   Permission is hereby granted, free of charge, to any person obtaining a copy
   of this software and associated documentation files (the "Software"), to deal
   in the Software without restriction, including without limitation the rights
   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   copies of the Software, and to permit persons to whom the Software is
   furnished to do so, subject to the following conditions:

   The above copyright notice and this permission notice shall be included in all
   copies or substantial portions of the Software.

   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   SOFTWARE. */
const baiduMercatorBands = [12890594.86, 8362377.87, 5591021, 3481989.83, 1678043.12, 0];
const baiduMercatorCoefficients = [[1.410526172116255e-08, 8.98305509648872e-06, -1.9939833816331, 200.9824383106796, -187.2403703815547, 91.6087516669843, -23.38765649603339, 2.57121317296198, -0.03801003308653, 17337981.2], [-7.435856389565537e-09, 8.983055097726239e-06, -0.78625201886289, 96.32687599759846, -1.85204757529826, -59.36935905485877, 47.40033549296737, -16.50741931063887, 2.28786674699375, 10260144.86], [-3.030883460898826e-08, 8.98305509983578e-06, 0.30071316287616, 59.74293618442277, 7.357984074871, -25.38371002664745, 13.45380521110908, -3.29883767235584, 0.32710905363475, 6856817.37], [-1.981981304930552e-08, 8.983055099779535e-06, 0.03278182852591, 40.31678527705744, 0.65659298677277, -4.44255534477492, 0.85341911805263, 0.12923347998204, -0.04625736007561, 4482777.06], [3.09191371068437e-09, 8.983055096812155e-06, 6.995724062e-05, 23.10934304144901, -0.00023663490511, -0.6321817810242, -0.00663494467273, 0.03430082397953, -0.00466043876332, 2555164.4], [2.890871144776878e-09, 8.983055095805407e-06, -3.068298e-08, 7.47137025468032, -3.53937994e-06, -0.02145144861037, -1.234426596e-05, 0.00010322952773, -3.23890364e-06, 826088.5]];

// Convert Baidu's projected coordinates to an approximate WGS84 location locally.
function baiduMercatorToWgs84(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 20037726.38 || Math.abs(y) > 12474104.17) return null;
    const index = baiduMercatorBands.findIndex(band => Math.abs(y) >= band);
    const c = baiduMercatorCoefficients[index];
    const t = Math.abs(y) / c[9];
    let lat = 0;
    for (let power = 0; power <= 6; power++) lat += c[power + 2] * t ** power;
    lat *= y < 0 ? -1 : 1;
    let lng = (c[0] + c[1] * Math.abs(x)) * (x < 0 ? -1 : 1);
    // Remove BD09's offset to obtain GCJ02.
    const pi = Math.PI, xPi = pi * 3000 / 180;
    const bx = lng - 0.0065, by = lat - 0.006;
    const distance = Math.hypot(bx, by) - 0.00002 * Math.sin(by * xPi);
    const angle = Math.atan2(by, bx) - 0.000003 * Math.cos(bx * xPi);
    lng = distance * Math.cos(angle);
    lat = distance * Math.sin(angle);
    if (lng <= 73.66 || lng >= 135.05 || lat <= 3.86 || lat >= 53.55) return { lat, lng };
    // Approximate the inverse GCJ02 offset; accuracy is suitable for viewport navigation.
    const dx = lng - 105, dy = lat - 35;
    const wave = (a, b) => (20 * Math.sin(6 * a * pi) + 20 * Math.sin(2 * a * pi) +
        20 * Math.sin(b * pi) + 40 * Math.sin(b / 3 * pi)) * 2 / 3;
    let dlat = -100 + 2 * dx + 3 * dy + 0.2 * dy ** 2 + 0.1 * dx * dy + 0.2 * Math.sqrt(Math.abs(dx));
    dlat += wave(dx, dy) + (160 * Math.sin(dy / 12 * pi) + 320 * Math.sin(dy / 30 * pi)) * 2 / 3;
    let dlng = 300 + dx + 2 * dy + 0.1 * dx ** 2 + 0.1 * dx * dy + 0.1 * Math.sqrt(Math.abs(dx));
    dlng += wave(dx, dx) + (150 * Math.sin(dx / 12 * pi) + 300 * Math.sin(dx / 30 * pi)) * 2 / 3;
    const radians = lat * pi / 180;
    const magic = 1 - 0.00669342162296594323 * Math.sin(radians) ** 2;
    const root = Math.sqrt(magic);
    dlat = dlat * 180 / (6378245 * (1 - 0.00669342162296594323) / (magic * root) * pi);
    dlng = dlng * 180 / (6378245 / root * Math.cos(radians) * pi);
    return { lat: lat - dlat, lng: lng - dlng };
}

function validLatLng(lat, lng) {
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
}

const fmtCoords = (p) => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;

let searchPins = [];          // { lat, lng, marker }
let searchList = null;
let searchInput = null;

/* Gentle flight: keep the user's zoom unless they are zoomed out further than town level */
function flyToPin(p) {
    const z = map.getZoom() >= 11 ? map.getZoom() : 13;
    const c = map.getContainer();
    if (!c.clientWidth || !c.clientHeight) return jumpTo(p, z);   // flyTo can't animate a hidden map
    map.flyTo({ center: [p.lng, p.lat], zoom: z, duration: 1200 });
}

function addSearchPin(coords) {
    const key = fmtCoords(coords);
    const existing = searchPins.find(p => fmtCoords(p) === key);
    if (existing) { flyToPin(existing); return; }

    const pin = { lat: coords.lat, lng: coords.lng, marker: null };
    const node = el('div', 'search-pin');
    node.textContent = searchPins.length + 1;
    node.onclick = () => flyToPin(pin);
    pin.marker = new maplibregl.Marker({ element: node }).setLngLat([pin.lng, pin.lat]).addTo(map);
    searchPins.push(pin);
    renderSearchList();
    flyToPin(pin);
}

function removeSearchPin(i) {
    searchPins[i].marker.remove();
    searchPins.splice(i, 1);
    searchPins.forEach((p, n) => { p.marker.getElement().textContent = n + 1; });   // keep numbers in step with the list
    renderSearchList();
}

function renderSearchList() {
    searchList.innerHTML = '';
    searchPins.forEach((p, i) => {
        const row = el('div', 'search-row', searchList);
        row.title = 'Go to this location';
        row.innerHTML = `<span class="search-num">${i + 1}</span><span class="search-coords">${fmtCoords(p)}</span>`;
        row.onclick = () => flyToPin(p);
        const del = el('button', 'search-del', row);
        del.title = 'Remove pin';
        del.textContent = '×';
        del.onclick = (e) => { e.stopPropagation(); removeSearchPin(i); };
    });
    if (searchPins.length > 1) {
        const clear = el('div', 'search-clear', searchList);
        clear.textContent = 'Clear all';
        clear.onclick = () => { searchPins.forEach(p => p.marker.remove()); searchPins = []; renderSearchList(); };
    }
    searchList.style.display = searchPins.length ? 'block' : 'none';
    map.fire('tp-work');
}

/* A bad entry is cleared and the message takes the placeholder's place, in red, until the next keystroke */
const SEARCH_PLACEHOLDER = 'Paste coordinates…';
const SEARCH_ERROR       = 'Not recognised — try 52.40, 13.06';
const SEARCH_TITLE       = 'Paste or type coordinates or a map link, then press Enter. Ctrl+V anywhere works too.';
function setSearchError(on, message = SEARCH_ERROR) {
    searchInput.classList.toggle('search-input-error', on);
    if (on) searchInput.value = '';
    searchInput.placeholder = on ? message : SEARCH_PLACEHOLDER;
    searchInput.title = on ? message : SEARCH_TITLE;   // the box may be too narrow for the whole message
}

/* Lives in the map bar; the pin list floats top-left on the map */
function buildCoordSearch() {
    const wrap = document.getElementById('coord-search');

    searchInput = el('input', 'coord-search-input', wrap);
    searchInput.type = 'text';
    searchInput.placeholder = SEARCH_PLACEHOLDER;
    searchInput.spellcheck = false;
    searchInput.autocomplete = 'off';
    searchInput.title = SEARCH_TITLE;

    searchList = el('div', 'search-list', document.getElementById('map-container'));
    searchList.style.display = 'none';

    const submit = (text) => {
        const c = parseCoordinates(text);
        if (!c) { setSearchError(true, isShortMapLink(text) ? SHORT_LINK_NOTE : SEARCH_ERROR); return false; }
        setSearchError(false);
        searchInput.value = '';
        searchInput.blur();
        addSearchPin(c);
        return true;
    };

    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter')  { e.preventDefault(); submit(searchInput.value); }
        if (e.key === 'Escape') { searchInput.value = ''; setSearchError(false); searchInput.blur(); }
    });
    searchInput.addEventListener('input', () => setSearchError(false));
    searchInput.addEventListener('paste', (e) => {
        // a clean paste into an empty box jumps straight away; otherwise let it paste for editing
        const text = e.clipboardData && e.clipboardData.getData('text');
        if (searchInput.value === '' && parseCoordinates(text)) { e.preventDefault(); submit(text); }
    });
}
buildCoordSearch();

/* Ctrl+V anywhere on the page: an image in the clipboard opens as a photo, text does the same as the
   search box. An image wins over text ("Copy image" on a web page carries both). In a text field, text
   is pasted as usual and only an image without text opens; sliders and switches take no text.
   Only what is pasted is read, on the paste itself — the page never reads the clipboard on its own. */
document.addEventListener('paste', (e) => {
    const t = e.target;
    const textField = (t.tagName === 'INPUT' && !['range', 'checkbox'].includes(t.type)) ||
                      t.tagName === 'TEXTAREA' || t.isContentEditable;
    const text  = e.clipboardData && e.clipboardData.getData('text');
    const image = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (textField && (text || !image)) return;
    if (image) { e.preventDefault(); openPastedImage(image); return; }
    if (!text || !text.trim()) return;
    const c = parseCoordinates(text);
    if (!c) return showToast(isShortMapLink(text) ? SHORT_LINK_NOTE : 'No coordinates found in clipboard.');
    e.preventDefault();
    setSearchError(false);
    addSearchPin(c);
});

/* ============================================================
   COLOUR PALETTE
   Sessions each get a base colour; lines within a session step
   through the same palette offset by the session's position.
   ============================================================ */
const LINE_COLOURS = [
    '#ffe135', '#ff6b35', '#7fff6b', '#ff35c8',
    '#35ffe1', '#00aaff', '#b535ff', '#ff3535'
];

/* The lowest colour slot no session has yet; with all slots taken, the lowest of the least used ones
   (a loop that waited for a free slot never ended from the ninth image on) */
function nextFreeColourIndex() {
    const count = new Array(LINE_COLOURS.length).fill(0);
    (sessions || []).forEach(s => { if (count[s.colourIndex] !== undefined) count[s.colourIndex]++; });
    return count.indexOf(Math.min(...count));
}

function sessionColourIndex(sessionIdx) {
    return sessions[sessionIdx]?.colourIndex ?? sessionIdx % LINE_COLOURS.length;
}

function lineColour(lineIdx, sessionIdx = activeSessionIndex) {
    return LINE_COLOURS[(sessionColourIndex(sessionIdx) * 2 + lineIdx) % LINE_COLOURS.length];
}

/* Colour of a line of the active session: its own (the EXIF ray) or the palette's */
function activeLineColour(lIdx) {
    const line = sess().lines[lIdx];
    return (line && line.colour) || lineColour(lIdx, activeSessionIndex);
}

/* Now both map and LINE_COLOURS exist — safe to create the first session */
sessions = [createSession('Image 1')];

/* ============================================================
   UI HELPERS
   ============================================================ */
function updateUI() {
    map.getCanvas().style.cursor = (state.mode === 'map-point' || measuring()) ? 'crosshair' : '';
    updatePlacingTag();
    syncMarkerSelection();

    if (state.mode === 'horizon') {
        btnHorizon.classList.add('active-mode');
        btnHorizon.title = 'Click two points on the image to define the horizon. ESC to cancel.';
    } else if (sess().view.rotation !== 0) {
        btnHorizon.classList.add('horizon-active');
        btnHorizon.classList.remove('active-mode');
        btnHorizon.title = `Rotation: ${sess().view.rotation.toFixed(1)}° — click to reset`;
    } else {
        btnHorizon.classList.remove('active-mode', 'horizon-active');
        btnHorizon.title = sess().imgElement ? 'Set horizon correction' : LOAD_FIRST;
    }
    btnHorizon.disabled = !sess().imgElement;
    btnAddLine.disabled = !sess().imgElement;

    historyCommit();
    updateLineManager();
    updateGuide();
    scheduleAutosave();
}

/* ============================================================
   STEP GUIDE – vertical icon column on the image, next step glows,
   a one-line hint in a bar at the bottom of the image. Derived from state on every updateUI.
   ============================================================ */
const GUIDE_STEPS = [
    { title: 'Load an image',            key: '',    icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>' },
    { title: 'Add a line',               key: 'newLine', icon: '<line x1="12" y1="3" x2="12" y2="21"/>' },
    { title: 'Drag the line onto a feature', key: '', icon: '<line x1="12" y1="3" x2="12" y2="21"/><path d="M4 12h5M15 12h5"/><path d="M6 9l-3 3 3 3M18 9l3 3-3 3"/>' },
    { title: 'Click the line to place P1 and P2', key: '', icon: '<line x1="12" y1="3" x2="12" y2="21"/><circle cx="12" cy="8" r="2.5"/><circle cx="12" cy="16" r="2.5"/>' },
    { title: 'Mark the points on the map', key: 'nextPoint', icon: '<path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z"/><circle cx="12" cy="11" r="2"/>' },
    { title: 'Add a second line',         key: 'newLine', icon: '<line x1="8" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="16" y2="21"/>' },
    { title: 'Position found',            key: '',    icon: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>' }
];

const guideEl   = document.getElementById('guide');
const imageHint = document.getElementById('image-hint');

/* The first line that still needs work. The EXIF ray does not count: the position is found without it. */
function guideLine(s) {
    return s.lines.findIndex(l => l.source !== 'exif' && (l.points.length < 2 || l.points.some(p => !p.geo)));
}

/* Which step is next, the hint for the bottom bar, and overall progress 0–1.
   Progress counts finished work (image, then per line: created, aligned, 2 points, 2 map points,
   for the two lines a position needs), so the rail only ever grows while steps 2–5 repeat. */
function guideStatus() {
    const s = sess();
    const own = s.lines.filter(l => l.source !== 'exif');
    const UNITS_PER_LINE = 6, TOTAL = 1 + 2 * UNITS_PER_LINE;
    let done = s.imgElement ? 1 : 0;
    own.slice(0, 2).forEach(l => {
        done += 1 + (l.pristine ? 0 : 1) + Math.min(l.points.length, 2) + l.points.filter(p => p.geo).length;
    });
    const progress = Math.min(done / TOTAL, 1);

    if (!s.imgElement) return { idx: 0, progress, hint: 'Drop or paste an image, or browse' };
    if (own.length === 0) return { idx: 1, progress, hint: `Press ${keyFor('newLine')} for a new line` };

    // The first line that still needs work drives the guide
    const lIdx = guideLine(s);
    if (lIdx !== -1) {
        const line = s.lines[lIdx], L = `L${lIdx + 1}`;
        if (line.pristine) return { idx: 2, progress, hint: `Drag ${L} onto a road, shadow or edge` };
        if (line.points.length < 2) {
            return state.activeLineIndex === lIdx
                ? { idx: 3, progress, hint: `Click ${L} to place P${line.points.length + 1}` }
                : { idx: 3, progress, hint: `Click ${L} to select it` };
        }
        const pIdx = line.points.findIndex(p => !p.geo);
        if (state.mode === 'map-point' && state.mapPointTarget) {
            const t = state.mapPointTarget;
            return { idx: 4, progress, pressed: true, hint: `Click the map to place L${t.lineIndex + 1} · P${t.pointIndex + 1}` };
        }
        return { idx: 4, progress, hint: `Press ${keyFor('nextPoint')} to place ${L} · P${pIdx + 1} on the map` };
    }
    if (own.length < 2) return { idx: 5, progress, hint: `Press ${keyFor('newLine')} for a second line` };
    if (!s.mapObjects.intersectionLatLng) {
        return { idx: 5, progress: Math.min(progress, (TOTAL - 1) / TOTAL), hint: 'No usable crossing · try a line at another angle' };
    }
    if (own.length === 2) return { idx: 6, progress, hint: 'Position found · a third line adds an ellipse' };
    return { idx: 6, progress, hint: 'Done · more lines tighten the ellipse' };
}

function buildGuide() {
    guideEl.innerHTML = '';
    const rail = el('div', 'guide-rail', guideEl);
    el('div', 'guide-rail-fill', rail);
    GUIDE_STEPS.forEach((st, i) => {
        const key = st.key ? keyFor(st.key) : '';   // the step's action, as a key of the active layout
        const b = el('button', 'guide-step' + (key ? '' : ' no-key'), guideEl);
        b.type = 'button';
        b.title = st.title + (key ? ` (${key})` : '');
        b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${st.icon}</svg>` +
                      (key ? `<span class="guide-key">${key}</span>` : '');
        b.onclick = () => guideAction(i);
    });
}

/* Clicking the current step does what its key does */
function guideAction(i) {
    const { idx } = guideStatus();
    if (i !== idx) return;
    if (i === 1 || i === 5) { btnAddLine.click(); return; }
    const s = sess();
    if (i === 3) {   // select the line that still needs points; the points themselves are clicks on the line
        const lIdx = guideLine(s);
        if (lIdx !== -1) selectLine(lIdx);
        return;
    }
    if (i === 4) {
        const lIdx = guideLine(s);
        if (lIdx !== -1) startMapPoint(lIdx, s.lines[lIdx].points.findIndex(p => !p.geo));
    }
}

function updateGuide() {
    if (!guideEl.querySelector('.guide-rail-fill')) return;   // not built yet
    const { idx, hint, progress, pressed } = guideStatus();
    guideEl.querySelectorAll('.guide-step').forEach((b, i) => {
        b.classList.toggle('done',    i < idx || (progress >= 1 && i !== idx));   // a third line repeats 2–5 but the goal is reached
        b.classList.toggle('current', i === idx);
        b.classList.toggle('pressed', i === idx && !!pressed);                    // key already pressed, step still running
    });
    guideEl.querySelector('.guide-rail-fill').style.height = `${progress * 100}%`;
    imageHint.textContent = hint;
}

buildGuide();
updateGuide();

function updateLineManager() {
    lineBar.querySelectorAll('.line-item, .map-hint').forEach(node => node.remove());

    sess().lines.forEach((line, lIdx) => {
        const colour = line.colour || lineColour(lIdx, activeSessionIndex);
        const active = lIdx === state.activeLineIndex;

        const deg = lineBearing(sess(), line);
        const bearingLabel = deg !== null ? `<span class="line-bearing">${String(deg).padStart(3, '0')}°</span>` : '';

        const item = document.createElement('div');
        item.className = 'line-item' + (active ? ' active-line' : '');
        item.style.setProperty('--lc', colour);

        const header = document.createElement('div');
        header.className = 'line-header';
        header.innerHTML =
            `<span class="line-dot"></span>` +
            `<span class="line-label">L${lIdx + 1}</span>` +
            bearingLabel +
            `<button class="btn-delete" title="Delete line" data-action="delete-line" data-idx="${lIdx}">×</button>`;
        header.onclick = () => selectLine(lIdx);
        item.appendChild(header);

        if (active && line.points.length > 0) {
            const ptBox = document.createElement('div');
            ptBox.className = 'point-manager';

            line.points.forEach((pt, pIdx) => {
                const hasGeo = !!(pt.geo);
                const ptItem = document.createElement('div');
                const sel = state.selectedPoint;
                ptItem.className = 'point-item' + (hasGeo ? ' has-geo' : '') +
                                   (sel && sel.lineIndex === lIdx && sel.pointIndex === pIdx ? ' selected' : '');

                const isTarget = state.mode === 'map-point'
                    && state.mapPointTarget
                    && state.mapPointTarget.lineIndex === lIdx
                    && state.mapPointTarget.pointIndex === pIdx;

                ptItem.title = hasGeo ? 'Re-place on map' : 'Place on map';
                const iconStyle = isTarget ? `style="color:${escHtml(colour)}"` : '';
                const geoIcon = hasGeo
                    ? `<svg class="pt-geo-icon ${isTarget ? 'geo-active' : ''}" ${iconStyle} viewBox="0 0 24 24" fill="currentColor">
                           <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5S10.62 6.5 12 6.5s2.5 1.12 2.5 2.5S13.38 11.5 12 11.5z"/>
                       </svg>`
                    : `<svg class="pt-geo-icon ${isTarget ? 'geo-active' : ''}" ${iconStyle} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                           <circle cx="12" cy="12" r="10"/>
                           <line x1="2" y1="12" x2="22" y2="12"/>
                           <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                       </svg>`;
                ptItem.innerHTML =
                    `<span class="pt-label">P${pIdx + 1}</span>` +
                    geoIcon +
                    `<button class="btn-delete" data-action="delete-point" data-lidx="${lIdx}" data-pidx="${pIdx}">×</button>`;
                ptItem.onclick = () => { state.selectedPoint = { lineIndex: lIdx, pointIndex: pIdx }; startMapPoint(lIdx, pIdx); };
                ptBox.appendChild(ptItem);
            });

            item.appendChild(ptBox);
        }

        lineBar.insertBefore(item, document.getElementById('line-bar-end'));
    });

    if (state.mode === 'map-point' && state.mapPointTarget) {
        const { lineIndex, pointIndex } = state.mapPointTarget;
        const c = activeLineColour(lineIndex);
        const hint = document.createElement('div');
        hint.className = 'map-hint';
        hint.style.cssText = `color:${c}; border-color:${c}55; background:${c}18;`;
        hint.textContent = `Click map → L${lineIndex + 1} P${pointIndex + 1}`;
        lineBar.insertBefore(hint, document.getElementById('line-bar-end'));
    }
}

/* ============================================================
   LINE / POINT LOGIC
   ============================================================ */
function deleteLine(idx) {
    dropPhotoDrag();
    clearMapObjectsForLine(idx);
    sess().lines.splice(idx, 1);
    sess().mapObjects.geoMarkers.splice(idx, 1);
    // The line numbers shift: a pending map point would land on another line, so it is dropped
    if (state.mapPointTarget) {
        state.mapPointTarget = null;
        if (state.mode === 'map-point') state.mode = 'drag-line';
    }
    state.selectedPoint = null;
    if (idx < state.activeLineIndex) state.activeLineIndex--;   // keep the same line active
    state.activeLineIndex = Math.min(state.activeLineIndex, sess().lines.length - 1);
    if (state.activeLineIndex === -1 && state.mode !== 'horizon') state.mode = 'idle';
    sess().lines.forEach((_, lIdx) => rebuildMapForLine(lIdx));
    recomputeIntersection();
    render(); updateUI();
}

function deletePoint(lIdx, pIdx) {
    dropPhotoDrag();
    sess().lines[lIdx].points.splice(pIdx, 1);
    if (state.mode === 'map-point' && state.mapPointTarget &&
        state.mapPointTarget.lineIndex === lIdx) {
        state.mode = 'drag-line';
        state.mapPointTarget = null;
    }
    state.selectedPoint = null;
    rebuildMapForLine(lIdx);
    recomputeIntersection();
    render(); updateUI();
}

/* Work moves on to another line: the point selected or waiting on the one before is let go, or Del
   would delete that one instead of what is being worked on now */
function leavePoints() {
    state.selectedPoint  = null;
    state.mapPointTarget = null;
}

/* The next map click places this point. Runs by itself once a line has its second point,
   and from F, the point pills and the step guide. */
function startMapPoint(lIdx, pIdx) {
    clearMeasure();   // the next map click belongs to the point, not to a measurement
    if (state.selectedPoint?.lineIndex !== lIdx) leavePoints();
    state.activeLineIndex = lIdx;
    state.mode = 'map-point';
    state.mapPointTarget = { lineIndex: lIdx, pointIndex: pIdx };
    render(); updateUI();
}

/* Work on the line whose point is waiting for its map click keeps the placement going;
   turning to another line, or clicking the photo next to the lines, cancels it. */
function keepPlacement(lIdx) {
    if (state.mode === 'map-point' && state.mapPointTarget && state.mapPointTarget.lineIndex === lIdx) return;
    state.mapPointTarget = null;
    if (state.mode === 'map-point') state.mode = 'drag-line';
}

function selectLine(lIdx) {
    keepPlacement(lIdx);
    state.activeLineIndex = lIdx;
    state.selectedPoint = null;
    if (state.mode !== 'map-point') state.mode = 'drag-line';
    render(); updateUI();
}

/* A click on the active line: P1, then P2. With P2 the map placement starts by itself. */
function addPhotoPoint(lIdx, y) {
    const line = sess().lines[lIdx];
    if (!line || line.points.length >= 2) return;
    line.points.push({ y: Math.max(0, Math.min(canvas.height, y)), geo: null });
    line.pristine = false;
    const unplaced = line.points.findIndex(p => !p.geo);
    if (line.points.length === 2 && unplaced !== -1) return startMapPoint(lIdx, unplaced);
    render(); updateUI();
}

/* Where the mouse is over the photo panel, or null when it is elsewhere (see addLine) */
let photoCursor = null;
container.addEventListener('mousemove',  (e) => { photoCursor = { clientX: e.clientX, clientY: e.clientY }; });
container.addEventListener('mouseleave', () => { photoCursor = null; });

/* atCursor: the E key puts the line under the mouse when that is over the photo.
   Otherwise, and for the button and the step guide, it goes to the centre of the visible photo. */
function addLine(atCursor = false) {
    if (photoCollapsed()) return;   // nowhere to put it while the photo side is hidden
    if (!sess().imgElement) return showToast("Drop an image first.");
    if (sess().lines.length >= MAX_LINES) return showToast(`Maximum of ${MAX_LINES} lines per image.`);
    const v  = sess().view;
    const cr = container.getBoundingClientRect();
    const x  = (atCursor && photoCursor) ? clientToImage(photoCursor).x : (cr.width / 2 - v.tx) / v.scale;
    sess().lines.push({ x: Math.max(0, Math.min(canvas.width, x)), points: [], pristine: true });
    leavePoints();
    state.activeLineIndex = sess().lines.length - 1;
    state.mode = 'drag-line';
    render(); updateUI();
}

btnAddLine.onclick = () => addLine();

btnHorizon.onclick = () => {
    if (!sess().imgElement) return;
    state.mapPointTarget = null;
    state.selectedPoint  = null;
    sess().horizonPoints = [];
    if (sess().view.rotation !== 0) {
        sess().view.rotation = 0;
        state.mode = state.activeLineIndex !== -1 ? 'drag-line' : 'idle';
    } else {
        state.mode = 'horizon';
        state.activeLineIndex = -1;   // no line is active while levelling, so the mode button reads Idle
    }
    render(); updateUI();
};

/* Esc with a menu or card open closes just that, and leaves the selection or point placement alone.
   Runs before every other key handler (capture on window). */
window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = [layerMenu, layerList, googleUi.menu, adjustCard, ctxMenu, gisUi.menu,
                  document.getElementById('session-menu'), document.getElementById('exif-card')]
        .filter(node => node && node.style.display !== 'none');
    if (!open.length) return;
    if (layerMenu) layerMenu.style.display = 'none';
    closeBasemapMenu();
    closeGoogleKeyMenu();
    closeGisMenu();
    adjustCard.style.display = 'none';
    hideCtxMenu();
    document.getElementById('session-menu').style.display = 'none';
    document.getElementById('exif-card').style.display = 'none';
    e.stopPropagation();
}, true);

/* Keyboard shortcuts */
document.addEventListener('keydown', (e) => {
    // Ignore when typing in an actual text input
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // F2 — rename the active image in the ☰ list
    if (e.key === 'F2') { e.preventDefault(); renameSession(activeSessionIndex); return; }

    // Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes (text fields returned above and keep the browser's own undo)
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
        if (k === 'y' && !e.shiftKey) { e.preventDefault(); redo(); return; }
        // Ctrl+S exports all images, with or without photos as set in the ☰ menu (never the browser's "save page")
        if (k === 's' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) exportAllSessions(); return; }
    }
    // Browser shortcuts (Ctrl+R reload, Ctrl+F find, ...) are not ours; Ctrl+V arrives as a paste event
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Escape — cancel / deselect
    if (e.key === 'Escape') {
        // A drag in progress snaps back instead of deselecting
        if (cancelMarkerDrag()) return;
        if (measure.active) { clearMeasure(); return; }
        if (state.pointDrag) {
            const { line, pt, origY } = state.pointDrag;
            pt.y = origY; state.pointDrag = null; line.pristine = false;
            render(); updateUI();
            return;
        }
        if (state.mode === 'map-point') {
            state.mode = 'drag-line';
            state.mapPointTarget = null;
        } else if (state.mode === 'horizon') {
            state.mode = 'idle';
            sess().horizonPoints = [];
        } else {
            state.activeLineIndex = -1;
            state.selectedPoint = null;
            state.mode = 'idle';
        }
        render(); updateUI();
        return;
    }

    // Delete / Backspace — the selected point (or the one waiting for its map click), else the active line
    if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (e.repeat || state.mode === 'horizon') return;   // one press, one deletion
        const pt = state.selectedPoint || (state.mode === 'map-point' ? state.mapPointTarget : null);
        if (pt && sess().lines[pt.lineIndex]?.points[pt.pointIndex]) deletePoint(pt.lineIndex, pt.pointIndex);
        else if (state.activeLineIndex !== -1) deleteLine(state.activeLineIndex);
        return;
    }

    // 1–5 (number row or keypad) — jump to line
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (digit) {
        const lineNum = Number(digit[1]);
        if (lineNum > MAX_LINES) return;
        e.preventDefault();
        if (lineNum - 1 < sess().lines.length && state.mode !== 'horizon') selectLine(lineNum - 1);
        return;
    }

    // Letter keys: what they do depends on the key layout chosen in the help card
    const action = actionForKey(e.code);
    if (!action) return;
    e.preventDefault();
    if (MOVE_ACTIONS.has(action)) { holdMapMove(action); return; }
    if (!e.repeat) KEY_ACTIONS[action]?.();   // holding a key down does its action once
});

/* What each action of a key layout does */
const KEY_ACTIONS = {
    newLine() {
        if (!sess().imgElement) return;   // like the greyed-out button
        addLine(true);
    },
    removeLine() {
        if (state.activeLineIndex !== -1) deleteLine(state.activeLineIndex);
    },
    // Map placement for the next unmapped point: of the active line, else of the first line that has one
    nextPoint() {
        const s = sess();
        const hasUnmapped = (l) => !!l && l.points.some(p => !p.geo);
        const lIdx = hasUnmapped(s.lines[state.activeLineIndex]) ? state.activeLineIndex : s.lines.findIndex(hasUnmapped);
        if (lIdx !== -1) startMapPoint(lIdx, s.lines[lIdx].points.findIndex(p => !p.geo));
    },
    // Level tool (toggle / reset)
    level() {
        if (!sess().imgElement) return;   // like the greyed-out button
        btnHorizon.click();
    },
    help() {
        const card = document.getElementById('help-card');
        if (card.style.display === 'none') showHelp(false); else hideHelp();
    },
    // Measure a distance on the map (again to clear)
    measure() {
        if (measure.active) clearMeasure(); else startMeasure();
    },
    // Same as clicking the compass: reset bearing and tilt
    north() { map.resetNorthPitch(); },
    // Look straight down; the bearing stays
    topDown() { map.easeTo({ pitch: 0 }); }
};

/* Map layout: while W A S D are held the map glides in screen directions, so "up" stays up on a turned map;
   Q and E turn it. Several keys at once combine. Everything stops when the window loses focus. */
const MOVE_ACTIONS = new Set(['panUp', 'panLeft', 'panDown', 'panRight', 'turnLeft', 'turnRight']);
const MOVE_SPEED = 380;   // screen pixels per second
const TURN_SPEED = 70;    // degrees per second
const mapMove = { held: new Set(), frame: null, last: 0 };

function holdMapMove(action) {
    mapMove.held.add(action);
    if (mapMove.frame !== null) return;
    mapMove.last = performance.now();
    mapMove.frame = requestAnimationFrame(mapMoveStep);
}

function mapMoveStep(now) {
    const h = mapMove.held;
    if (!h.size) { mapMove.frame = null; return; }
    const dt = Math.min(0.05, (now - mapMove.last) / 1000);   // a stalled frame does not jump the map
    mapMove.last = now;
    mapMove.frame = requestAnimationFrame(mapMoveStep);   // first, so an error below cannot leave the keys dead
    const dx = (h.has('panRight') ? 1 : 0) - (h.has('panLeft') ? 1 : 0);
    const dy = (h.has('panDown') ? 1 : 0) - (h.has('panUp') ? 1 : 0);
    const turn = (h.has('turnRight') ? 1 : 0) - (h.has('turnLeft') ? 1 : 0);
    if (dx || dy) map.panBy([dx * MOVE_SPEED * dt, dy * MOVE_SPEED * dt], { animate: false });
    if (turn) map.setBearing(map.getBearing() + turn * TURN_SPEED * dt);
}

function stopMapMove() { mapMove.held.clear(); }

document.addEventListener('keyup', (e) => {
    const action = actionForKey(e.code);
    if (action) mapMove.held.delete(action);
});
window.addEventListener('blur', stopMapMove);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopMapMove(); });

/* Switch the key layout: saved in this browser; the help card, guide and tooltips follow */
function setKeyLayout(name) {
    keyLayout = name === 'map' ? 'map' : 'photo';
    prefSet(KEY_LAYOUT_STORE, keyLayout);
    stopMapMove();
    showKeyLayout();
}

/* Everything that names a key of the active layout */
function showKeyLayout() {
    renderHelpKeys();
    buildGuide();
    updateGuide();
    const add = document.getElementById('btn-add-line');
    add.dataset.title = `New line (${keyFor('newLine')})`;
    if (!add.disabled) add.title = add.dataset.title;
    if (measure.button) measure.button.title = `Measure distance (${keyFor('measure')})`;
}

/* The key list of the help card, for the active layout. Fixed keys are the same in both. */
function renderHelpKeys() {
    const k = keyFor;
    const rows = keyLayout === 'map' ? [
        [k('panUp') + k('panLeft') + k('panDown') + k('panRight'), 'Move the map'],
        [`${k('turnLeft')} / ${k('turnRight')}`, 'Turn the map'],
        [k('newLine'), 'New line'],
        ['1–5', 'Jump to line'],
        [k('nextPoint'), 'Map next point'],
        ['Del', 'Delete point or line'],
        [k('level'), 'Level tool'],
        [k('topDown'), 'Look straight down'],
        [k('north'), 'Map north and flat'],
        [k('measure'), 'Measure distance'],
        ['Ctrl+Z', 'Undo; Ctrl+Y redo'],
        ['Esc', 'Cancel'],
        ['Ctrl+V', 'Paste photo / coordinates'],
        ['Ctrl+S', 'Export all'],
        ['F2', 'Rename image'],
        [k('help'), 'This help']
    ] : [
        [k('newLine'), 'New line'],
        [k('removeLine'), 'Delete line'],
        ['1–5', 'Jump to line'],
        [k('nextPoint'), 'Map next point'],
        ['Del', 'Delete point or line'],
        [k('level'), 'Level tool'],
        ['Ctrl+Z', 'Undo; Ctrl+Y redo'],
        ['Esc', 'Cancel'],
        ['Ctrl+V', 'Paste photo / coordinates'],
        ['Ctrl+S', 'Export all'],
        ['F2', 'Rename image'],
        [k('north'), 'Map north and flat'],
        [k('measure'), 'Measure distance'],
        [k('help'), 'This help']
    ];
    const grid = document.getElementById('help-keys');
    grid.innerHTML = '';
    for (const [key, text] of rows) {
        el('span', 'help-key', grid).textContent = key;
        el('span', '', grid).textContent = text;
    }
    document.querySelectorAll('#key-layout-switch button').forEach(b => {
        const on = b.dataset.layout === keyLayout;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on);
    });
}

document.querySelectorAll('#key-layout-switch button').forEach(b => { b.onclick = () => setKeyLayout(b.dataset.layout); });
// Chrome and Edge tell which letter each key carries on this keyboard; the labels follow once they know
navigator.keyboard?.getLayoutMap?.().then(m => { keyNames = m; showKeyLayout(); }).catch(() => {});

/* ============================================================
   SESSION MANAGEMENT
   ============================================================ */
/* The images as tabs in the photo header: colour dot, name, × to remove; "+" adds an image.
   A click switches, a double-click on the name (or F2) renames. Redrawn together with the ☰ menu. */
function renderImageTabs() {
    const bar = document.getElementById('image-tabs');
    if (!bar) return;
    bar.innerHTML = '';
    sessions.forEach((s, idx) => {
        const tab = el('div', 'image-tab' + (idx === activeSessionIndex ? ' active' : ''), bar);
        tab.style.setProperty('--sc', LINE_COLOURS[(sessionColourIndex(idx) * 2) % LINE_COLOURS.length]);
        tab.title = s.name;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', idx === activeSessionIndex ? 'true' : 'false');
        el('span', 'session-dot', tab);
        const name = el('span', 'session-name', tab);
        name.textContent = s.name;
        const close = el('button', 'image-tab-close', tab);
        close.type = 'button';
        close.title = 'Remove image';
        close.setAttribute('aria-label', `Remove ${s.name}`);
        close.textContent = '×';
        close.onclick = (e) => {
            e.stopPropagation();
            // Removing takes the photo, lines and points with it, and there is no undo for that
            if (sessionHasWork(s) && !confirm(`Remove "${s.name}" with its lines and points? This cannot be undone.`)) return;
            removeSession(idx);
        };
        tab.onclick = (e) => {
            if (e.target.closest('input')) return;   // the name being edited
            if (idx !== activeSessionIndex) switchToSession(idx);
        };
        tab.ondblclick = (e) => { if (!e.target.closest('button, input')) renameSession(idx); };
    });
    const add = el('button', 'image-tab-add', bar);
    add.type = 'button';
    add.title = 'Add image';
    add.setAttribute('aria-label', 'Add image');
    add.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';   // the same plus as New line
    add.onclick = () => addSession();
    bar.querySelector('.image-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/* The ☰ menu of the photo side, in sections like the map panel:
   File (import, export, with or without photos) · This browser (autosave) · Demo.
   The images themselves are the tabs in the header (renderImageTabs). */
function renderSessionMenu() {
    renderImageTabs();
    const menu = document.getElementById('session-menu');
    if (!menu) return;
    menu.innerHTML = '';
    const close   = () => { menu.style.display = 'none'; };
    const section = (title) => { el('div', 'map-panel-title session-title', menu).textContent = title; };
    const arrow   = (up) => `<span class="export-icon">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            ${up ? '<line x1="5" y1="9" x2="5" y2="2"/><polyline points="2,4.5 5,1.5 8,4.5"/>'
                 : '<line x1="5" y1="1" x2="5" y2="8"/><polyline points="2,5.5 5,8.5 8,5.5"/>'}
        </svg></span>`;
    // An entry that stays in place, greyed out, while it cannot be used: the menu keeps its shape
    const entry = (cls, html, title, enabled, action) => {
        const item = el('div', `session-add ${cls}` + (enabled ? '' : ' disabled'), menu);
        item.innerHTML = html;
        item.title = enabled ? title : 'Load a photo first';
        if (enabled) item.onclick = () => { action(); close(); };
        return item;
    };

    // ---- File ----
    section('File');
    entry('session-import', `${arrow(true)} Import…`, 'Open a TracePoint session file (.json)', true, () => jsonPicker.click());
    entry('session-export-all', `${arrow(false)} Export this image`, 'Save the image on screen with its lines and points',
        !!sess() && sessionHasWork(sess()), () => exportSession(activeSessionIndex));
    entry('session-export-all', `${arrow(false)} Export all <span class="session-key">Ctrl+S</span>`,
        'Save all images with their lines and points as one file', sessionsHaveWork(), () => exportAllSessions());

    // Export with or without the photos themselves; the note is there only while it is on
    const photoRow = el('div', 'session-autosave session-export-photos', menu);
    photoRow.innerHTML =
        `<label class="autosave-switch" for="export-photos-switch" title="Store each photo inside the exported file, unchanged, with its GPS and camera data, so an import restores it without asking for the image. The file gets about a third bigger than the photo. Off: the file holds neither the photos nor their metadata. Applies to every export, also Ctrl+S.">
             Include photos</label>
         <input type="checkbox" id="export-photos-switch" class="adjust-switch" role="switch" aria-label="Include photos" ${exportPhotos ? 'checked' : ''}>`;
    photoRow.querySelector('input').onchange = (e) => { setExportPhotos(e.target.checked); renderSessionMenu(); };
    if (exportPhotos) {
        el('div', 'session-note', menu).textContent = 'Photos go into the file with their GPS data; it gets much bigger.';
    }

    // ---- This browser: the autosave switch ----
    section('This browser');
    const saveRow = el('div', 'session-autosave', menu);
    saveRow.innerHTML =
        `<label class="autosave-switch" for="autosave-switch" title="Keep the work in this browser so a refresh does not lose it. Off deletes the saved copy.">
             Autosave</label>
         <input type="checkbox" id="autosave-switch" class="adjust-switch" role="switch" aria-label="Autosave" ${autosaveOn ? 'checked' : ''}>`;
    saveRow.querySelector('input').onchange = (e) => { setAutosave(e.target.checked); renderSessionMenu(); };
    const note = el('div', 'session-note', menu);   // stays after the message is gone (see showAutosaveTrouble)
    note.id = 'autosave-note';
    note.textContent = AUTOSAVE_NOTE;
    note.hidden = !(autosaveOn && autosaveTrouble());

    // ---- Demo: a photo to try the method on ----
    section('Demo');
    entry('session-demo', 'Potsdam, Germany', 'Load the demo photo', true, () => loadDemoImage());

    // ---- Start fresh: a button at the foot of the menu, apart from the autosave switch, since it throws work away ----
    const freshRow = el('div', 'session-fresh-row', menu);
    const fresh = el('button', 'session-fresh-btn', freshRow);
    fresh.type = 'button';
    fresh.textContent = 'Start fresh';
    fresh.title = 'Back to a first visit: all images, pins, the measurement, the saved copy and the view in the address go, the map shows the whole world. Settings stay.';
    fresh.onclick = () => { close(); startFresh(); };
}

/* Rename an image: the name on its tab becomes a text field. Enter or a click elsewhere saves,
   Esc cancels, an empty name keeps the old one. From a double-click on the tab and from F2 (active image).
   After renameSessionTab in briatlon's sessionTabs.js. */
const SESSION_NAME_MAX = 60;

function renameSession(idx) {
    const s = sessions[idx];
    if (!s) return;
    renderImageTabs();
    const span = document.querySelectorAll('#image-tabs .image-tab .session-name')[idx];
    if (!span) return;
    const input = document.createElement('input');
    input.className = 'session-name-input';
    input.value = s.name;
    input.maxLength = SESSION_NAME_MAX;
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Image name');
    let finished = false;
    const finish = (cancel) => {
        if (finished) return;
        finished = true;
        const name = input.value.trim().slice(0, SESSION_NAME_MAX);
        if (!cancel && name && name !== s.name) {
            s.name = name;
            s.renamed = true;   // a photo loaded into this image later no longer names it (see loadImage)
            scheduleAutosave();
        }
        renderSessionMenu();
    };
    input.onkeydown = (e) => {
        e.stopPropagation();   // typing a name is not a shortcut
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        finish(e.key === 'Escape');
    };
    input.onblur = () => finish(false);
    span.replaceWith(input);
    input.focus();
    input.select();
}

function switchToSession(idx) {
    hideHelp();
    state.mode           = 'idle';
    state.activeLineIndex = -1;
    state.mapPointTarget  = null;
    state.selectedPoint   = null;
    state.showOriginal    = false;
    state._horizonMouse   = null;
    dropPhotoDrag();
    cancelMarkerDrag();   // its image is left: the marker goes back, as with Esc

    // Save outgoing session's map position (guard: session may already be gone if called from removeSession)
    if (sessions[activeSessionIndex]) {
        saveLiveMap(sessions[activeSessionIndex]);
        setMarkersDraggable(sessions[activeSessionIndex], false);
    }
    if (sessions[idx]) setMarkersDraggable(sessions[idx], true);

    activeSessionIndex = idx;
    const s = sess();

    if (s.mapView) {
        applyMapView(s.mapView);
    } else {
        const hasGeoWork = s.lines.some(l => l.points.some(p => p.geo));
        if (!hasGeoWork) goHome();
    }

    const exifCard = document.getElementById('exif-card');
    exifCard.style.display = 'none';
    adjustCard.style.display = 'none';
    updateAdjustUI();

    if (s.imgElement) {
        sizePhotoCanvas(s.imgElement);
        canvas.style.display = 'block';
        overlay.style.display = 'none';
        applyTransform();
        render();
    } else {
        canvas.style.display  = 'none';
        overlay.style.display = 'flex';
        updateDropOverlay();
        render();   // clears the lines of the image before
    }

    updateUI();
    renderSessionMenu();
}

function nextSessionName() {
    const used = new Set(sessions.map(s => s.name.match(/^Image (\d+)$/)?.[1]).filter(Boolean).map(Number));
    let n = 1;
    while (used.has(n)) n++;
    return `Image ${n}`;
}

function addSession() {
    sessions.push(createSession(nextSessionName()));
    switchToSession(sessions.length - 1);
}

function removeSession(idx) {
    removeSessionMarkers(sessions[idx]);
    if (sessions[idx].currentObjectURL) URL.revokeObjectURL(sessions[idx].currentObjectURL);
    const wasActive = idx === activeSessionIndex;
    sessions.splice(idx, 1);
    rebuildWorkSource();   // drops the removed session's rays and ellipse

    if (!wasActive) {
        // Another session went: stay on the one being worked on, only its index may have shifted
        if (idx < activeSessionIndex) activeSessionIndex--;
        renderSessionMenu();
        scheduleAutosave();
        return;
    }

    hideHelp();
    const wasLast = sessions.length === 0;
    if (wasLast) sessions.push(createSession('Image 1'));
    activeSessionIndex = sessions.length; // out of range → switchToSession skips its save step
    switchToSession(Math.min(idx, sessions.length - 1));
    if (wasLast) goHome();
}

/* ============================================================
   HELP CARD
   ============================================================ */
function showHelp(isDemo = false) {
    document.getElementById('help-card').style.display = 'block';
    if (layerMenu) layerMenu.style.display = 'none';   // the map panel would sit behind the card
    closeBasemapMenu();
    closeGoogleKeyMenu();
    document.getElementById('help-demo-note').style.display = isDemo ? 'block' : 'none';
}

function hideHelp() {
    document.getElementById('help-card').style.display = 'none';
}

document.getElementById('btn-help').onclick       = () => {
    const card = document.getElementById('help-card');
    if (card.style.display === 'none') showHelp(false); else hideHelp();
};
document.getElementById('btn-help-close').onclick = hideHelp;

/* ============================================================
   DEMO IMAGE
   ============================================================ */
function loadDemoImage() {
    fetch('assets/Potsdam_Germany.jpg')
        .then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then(blob => {
            const file = new File([blob], 'Potsdam_Germany.jpg', { type: 'image/jpeg' });
            openImageFile(file, () => {
                jumpTo({ lat: 52.3899735750511, lng: 13.060147762298586 }, 15);
                showHelp(true);
            });
        })
        .catch(() => showToast('Could not load the demo image.'));
}

/* Wire up session burger button */
document.getElementById('btn-session-burger').onclick = () => {
    const menu = document.getElementById('session-menu');
    const open = menu.style.display !== 'none';
    renderSessionMenu();
    menu.style.display = open ? 'none' : 'block';
};

/* Close session menu on outside click */
document.addEventListener('click', (e) => {
    const wrap = document.getElementById('session-manager-wrap');
    if (wrap && !wrap.contains(e.target)) {
        document.getElementById('session-menu').style.display = 'none';
    }
});

/* ============================================================
   IMAGE HANDLING
   ============================================================ */
function updateDropOverlay() {
    const s = sess();
    if (s.pendingImageFilename) {
        overlay.innerHTML =
            `<span class="drop-restored-title">Session restored</span>` +
            `<span class="drop-restore">reload <strong>${escHtml(s.pendingImageFilename)}</strong> to continue</span>` +
            `<button id="btn-browse" type="button">Browse</button>`;
    } else {
        overlay.innerHTML =
            `Drop / Paste image here` +
            `<button id="btn-browse" type="button">Browse</button>` +
            `<span class="drop-or">or</span><button id="btn-demo-link" type="button">Try the Demo</button>`;
    }
}

/* s: the session that gets the image; null = a new session, created once the image has loaded.
   fromStore: the file comes out of the autosave store, so it is not written back.
   Nothing in the session changes until the browser has decoded the image, so a file it cannot
   show (HEIC, a broken download) leaves the session as it was. */
function loadImage(file, s = sess(), fromStore = false, onReady = null) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
        URL.revokeObjectURL(url);
        showToast(`Could not open ${file.name || 'the image'}: this browser cannot display it.`);
    };
    img.onload = () => {
        if (!s) { addSession(); s = sess(); }
        else if (!sessions.includes(s)) { URL.revokeObjectURL(url); return; }   // removed while loading
        const isRestore = fromStore || !!s.pendingImageFilename;
        if (idleSpin) stopSpin();   // work has begun: the globe holds still
        if (s.currentObjectURL) URL.revokeObjectURL(s.currentObjectURL);
        s.currentObjectURL = url;
        s.imgElement = img;
        s.imageFile = file;
        s.photoSaveFailed = false;
        s.imageFilename = file.name || s.imageFilename;
        s.pendingImageFilename = null;
        if (!isRestore && file.name && !s.renamed) s.name = file.name.replace(/\.[^.]+$/, '');
        if (!fromStore) autosavePutImage(s);
        if (!isRestore) fitPhoto(s);
        if (img.width > MAX_CANVAS_SIDE || img.height > MAX_CANVAS_SIDE || img.width * img.height > MAX_CANVAS_AREA) {
            showToast(`This photo (${img.width} × ${img.height} px) is larger than a browser canvas can hold and may stay blank. Scale it down first.`);
        }
        if (s === sess()) {
            sizePhotoCanvas(img);
            canvas.style.display = 'block';
            overlay.style.display = 'none';
            applyTransform();
            render();
            updateGuide();
            updateAdjustUI();
        }
        renderSessionMenu();
        scheduleAutosave();
        if (onReady) onReady();

        readMetadata(file)
            .then(exif => { s.exif = exif || null; })
            .catch(() => { s.exif = null; })
            .finally(() => {
                scheduleAutosave();
                if (s !== sess()) return;
                updateLineBarTools();
                document.getElementById('exif-card').style.display = 'none';
            });
    };
    img.src = url;
}

/* An image the user picked: into the active session, or into a new one when that already has a photo
   (its lines belong to the old photo). */
function openImageFile(file, onReady) {
    if (!file.type.startsWith('image/')) return showToast('That is not an image file.');
    loadImage(file, sess().imgElement ? null : sess(), false, onReady);
}

/* The clipboard calls every image "image.png" and hands over pixels only, without EXIF.
   Pasted photos are numbered instead: pasted_image_01, pasted_image_02, … */
function openPastedImage(file) {
    const used = sessions.map(s => +(s.name.match(/^pasted_image_(\d+)$/)?.[1] || 0));
    const name = `pasted_image_${String(Math.max(0, ...used) + 1).padStart(2, '0')}`;
    const ext  = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[file.type] || file.type.slice(6) || 'png';
    if (photoCollapsed()) btnPaneCollapse.click();   // the photo side comes back before the photo is fitted into it
    openImageFile(new File([file], `${name}.${ext}`, { type: file.type }),
        () => showToast('Photo pasted. Clipboard images carry no EXIF data.', 'success'));
}

container.addEventListener('dragover',  (e) => { e.preventDefault(); container.classList.add('drag-active'); });
container.addEventListener('dragleave', ()  => container.classList.remove('drag-active'));
container.addEventListener('drop', (e) => {
    e.preventDefault(); container.classList.remove('drag-active');
    const file = e.dataTransfer.files[0];
    if (file) openImageFile(file);
});
/* A file dropped anywhere else would make the browser open it and leave the app */
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop',     (e) => e.preventDefault());

const filePicker = document.getElementById('file-picker');
overlay.addEventListener('click', (e) => {
    if (e.target.id === 'btn-browse') filePicker.click();
    if (e.target.id === 'btn-demo-link') loadDemoImage();
});
filePicker.addEventListener('change', () => {
    const file = filePicker.files[0];
    if (file) { openImageFile(file); filePicker.value = ''; }
});

/* ============================================================
   EXIF CARD
   ============================================================ */
function escHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatExifDate(val) {
    if (!val) return null;
    const fmt = d => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
    if (val instanceof Date) return fmt(val);
    // exifr sometimes returns a string "YYYY:MM:DD HH:MM:SS"
    if (typeof val === 'string') {
        // XMP dates can name their time zone: the time stays as recorded, with the zone behind it.
        // Not "….000Z", see below
        const z = val.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/);
        if (z && !/\.\d{3}Z$/.test(val) && !isNaN(Date.parse(z[1]))) {
            return `${fmt(new Date(z[1]))} (UTC${z[2] === 'Z' ? '' : z[2]})`;
        }
        // A date that went through a session file or the autosave is an ISO string
        if (/^\d{4}-\d{2}-\d{2}T/.test(val) && !isNaN(Date.parse(val))) return fmt(new Date(val));
        const m = val.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
        if (m) return fmt(new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]));
        return val;
    }
    return String(val);
}

/* When the file was last changed. Cameras fill this in too, with the time the photo was taken:
   the same time (with or without a zone behind it) is not an edit. */
function formatEditedDate(modified, taken) {
    const edited = formatExifDate(modified);
    const plain  = s => s && s.replace(/ \(UTC.*\)$/, '');
    return plain(edited) === plain(formatExifDate(taken)) ? null : edited;
}

/* exifr hands most coded fields over already translated to text ("Flash did not fire", "Auto",
   "Rotate 90 CW"); the raw numbers are handled too, for files read with other settings. */
function formatExposure(val) {
    if (!finite(val) || val <= 0) return null;
    if (val > 0.25) return `${+val.toFixed(1)}s`;   // 0.3 s, 0.8 s, 2 s: as a fraction they would be rounded off
    const denom = Math.round(1 / val);
    return `1/${denom}s`;
}

/* ShutterSpeedValue and ApertureValue are APEX values, not seconds and f-numbers */
function apexToSeconds(v) { return finite(v) ? Math.pow(2, -v) : null; }
function apexToFNumber(v) { return finite(v) ? +Math.pow(2, v / 2).toFixed(1) : null; }

function formatFlash(val) {
    if (val == null) return null;
    if (typeof val === 'string') return /fired/i.test(val) && !/not fire/i.test(val) ? 'Fired' : 'No flash';
    return (val & 0x01) ? 'Fired' : 'No flash';
}

function formatOrientation(val) {
    if (typeof val === 'string') return val || null;
    const names = { 1:'Normal', 2:'Mirrored', 3:'180°', 4:'Mirrored 180°',
                    5:'90° CCW mirrored', 6:'90° CW', 7:'90° CW mirrored', 8:'90° CCW' };
    return names[val] || null;
}

function formatWhiteBalance(val) {
    if (val == null) return null;
    if (typeof val === 'string') return val || null;
    return val === 0 ? 'Auto' : val === 1 ? 'Manual' : null;
}

function formatExposureMode(val) {
    if (val == null) return null;
    if (typeof val === 'string') return val || null;
    return (['Auto', 'Manual', 'Auto bracket'][val]) ?? null;
}

function formatGPSSpeed(speed, ref) {
    if (!finite(speed)) return null;
    const r = String(ref || '');
    const unit = /^m/i.test(r) ? 'mph' : /^(n|kn)/i.test(r) ? 'kn' : 'km/h';
    return `${speed.toFixed(1)} ${unit}`;
}

function formatGPSTimestamp(ts, dateStamp) {
    if (ts == null) return null;
    let time;
    if (Array.isArray(ts) && ts.length === 3) {
        time = ts.map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
    } else if (typeof ts === 'string' && /^\d{1,2}:\d{1,2}:\d{1,2}/.test(ts)) {
        time = ts.split(':').map(n => String(Math.floor(+n)).padStart(2, '0')).join(':');
    } else if (ts instanceof Date) {
        time = ts.toISOString().slice(11, 19);
    } else return null;
    const date = dateStamp ? String(dateStamp).replace(/:/g, '-') + ' ' : '';
    return `${date}${time} UTC`;
}

/* All segments, so XMP and IPTC fields are included. exifr calls EXIF's DateTimeDigitized "CreateDate",
   and XMP has a CreateDate too: when the file was made, not when the photo was taken. They arrive as one
   field, so without a capture date a second read of EXIF alone tells whether it is the digitized date. */
async function readMetadata(file) {
    const e = await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, iptc: true });
    if (e && e.CreateDate != null && e.DateTimeOriginal == null && e.DateTimeDigitized == null) {
        const own = await exifr.parse(file, ['CreateDate']).catch(() => null);
        if (own?.CreateDate != null) e.DateTimeDigitized = own.CreateDate;
    }
    return e;
}

/* Return the first non-null value found across multiple possible field names */
function pick(e, ...keys) {
    for (const k of keys) { if (e[k] != null) return e[k]; }
    return null;
}

/* The first field with text in it. XMP fields can be lists, and { lang, value } or a list of those,
   one per language: then the default language, else the first. */
function pickText(e, ...keys) {
    const str = (v) => typeof v === 'string' || finite(v) ? String(v).trim() : '';
    const one = (v) => str(v && typeof v === 'object' ? v.value : v);
    for (const k of keys) {
        const v = e[k];
        const text = !Array.isArray(v) ? one(v)
            : v.some(x => x?.lang) ? one(v.find(x => x?.lang === 'x-default') || v[0])
            : v.map(one).filter(Boolean).join(', ');
        if (text) return text;
    }
    return null;
}

/* Convert DMS array [deg, min, sec] or plain decimal to decimal degrees */
function dmsToDecimal(val) {
    if (val == null) return null;
    if (typeof val === 'number') return val;
    if (Array.isArray(val) && val.length === 3 && val.every(finite)) return val[0] + val[1] / 60 + val[2] / 3600;
    return null;
}

/* Signed position of the photo, or null. exifr adds latitude/longitude with the hemisphere applied;
   the raw GPSLatitude/GPSLongitude arrays carry no sign, so without those two the Ref letters decide. */
function exifLatLng(e) {
    if (!e) return null;
    let lat = finite(e.latitude)  ? e.latitude  : dmsToDecimal(e.GPSLatitude);
    let lng = finite(e.longitude) ? e.longitude : dmsToDecimal(e.GPSLongitude);
    if (!finite(lat) || !finite(lng)) return null;
    if (!finite(e.latitude)  && /^S/i.test(String(e.GPSLatitudeRef  || ''))) lat = -Math.abs(lat);
    if (!finite(e.longitude) && /^W/i.test(String(e.GPSLongitudeRef || ''))) lng = -Math.abs(lng);
    return validLatLng(lat, lng);
}

/* Altitude in metres. The number itself has no sign: GPSAltitudeRef 1 (or 3) says it is below sea level.
   That byte may come as a number or a one-element array, which a session file turns into { "0": 1 }. */
function exifAltitude(e) {
    const alt = dmsToDecimal(e.GPSAltitude);
    if (!finite(alt)) return null;
    const ref = e.GPSAltitudeRef;
    const below = [1, 3].includes(Number(ref && typeof ref === 'object' ? ref[0] : ref));
    return below ? -Math.abs(alt) : alt;
}

/* GPSImgDirectionRef "M": the camera direction is measured from magnetic north, not true north */
function magneticDirection(e) {
    return /^m/i.test(String(e?.GPSImgDirectionRef || ''));
}

function cardinalDir(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
}

/* The rows of the metadata card as [name, value]; the dot on its button goes by them too (exifMark) */
function exifRows(e) {
    const pos = exifLatLng(e);
    const lat = pos ? pos.lat : null;
    const lng = pos ? pos.lng : null;
    const alt = exifAltitude(e);
    const dir = finite(e.GPSImgDirection) ? e.GPSImgDirection : null;
    const trk = finite(e.GPSTrack)        ? e.GPSTrack        : null;
    const fNumber  = finite(e.FNumber) ? e.FNumber : apexToFNumber(e.ApertureValue);
    const exposure = finite(e.ExposureTime) ? e.ExposureTime : apexToSeconds(e.ShutterSpeedValue);

    const cameraStr = [e.Make, e.Model].filter(Boolean).join(' ') || null;
    const lensStr   = e.LensModel && e.LensModel !== e.Model ? e.LensModel : null;
    const imgW      = pick(e, 'ImageWidth',  'ExifImageWidth',  'PixelXDimension');
    const imgH      = pick(e, 'ImageHeight', 'ExifImageHeight', 'PixelYDimension');
    // exifr's names: EXIF and IPTC fields start with a capital, XMP's creator, description, subject and rights do not
    const date      = pick(e, 'DateTimeOriginal', 'DateTimeDigitized');   // not DateTime: that is the change date
    const focal35   = Number(pick(e, 'FocalLengthIn35mmFormat', 'FocalLengthIn35mmFilm'));   // 0 = unknown
    const software  = pick(e, 'Software', 'CreatorTool');
    const creator   = pickText(e, 'Creator', 'creator', 'Byline', 'Artist');
    const desc      = pickText(e, 'Description', 'description', 'Caption', 'ImageDescription');
    const keywords  = pickText(e, 'Keywords', 'Subject', 'subject');
    const copyright = pickText(e, 'Copyright', 'Rights', 'rights', 'CopyrightNotice');

    return [
        // — Camera —
        ['Camera',        cameraStr],
        ['Lens',          lensStr],
        ['Software',      software],
        // — Exposure —
        ['Date',          formatExifDate(date)],
        ['Edited',        formatEditedDate(pick(e, 'ModifyDate'), date)],
        ['Focal length',  pick(e, 'FocalLength')         != null ? `${e.FocalLength} mm` : null],
        ['35mm equiv',    focal35 > 0 ? `${focal35} mm` : null],
        ['Aperture',      fNumber != null ? `f/${fNumber}` : null],
        ['Shutter',       formatExposure(exposure)],
        ['ISO',           pick(e, 'ISO', 'ISOSpeedRatings', 'PhotographicSensitivity') != null ? `${pick(e, 'ISO', 'ISOSpeedRatings', 'PhotographicSensitivity')}` : null],
        ['Flash',         formatFlash(pick(e, 'Flash'))],
        ['Exposure',      formatExposureMode(pick(e, 'ExposureMode'))],
        ['White balance', formatWhiteBalance(pick(e, 'WhiteBalance'))],
        // — Image —
        ['Resolution',    imgW && imgH ? `${imgW} × ${imgH}` : null],
        ['Orientation',   formatOrientation(pick(e, 'Orientation'))],
        // — Location —
        ['GPS',           lat != null && lng != null ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : null],
        ['Altitude',      alt != null ? `${Math.round(alt)} m` : null],
        ['Cam direction', dir != null ? `${Math.round(dir)}° ${cardinalDir(dir)}${magneticDirection(e) ? ' (magnetic)' : ''}` : null],
        ['Travel dir',    trk != null ? `${Math.round(trk)}° ${cardinalDir(trk)}` : null],
        ['Speed',         formatGPSSpeed(pick(e, 'GPSSpeed'), pick(e, 'GPSSpeedRef'))],
        ['GPS time',      formatGPSTimestamp(pick(e, 'GPSTimeStamp'), pick(e, 'GPSDateStamp'))],
        // — Attribution —
        ['Creator',       creator],
        ['Description',   desc],
        ['Keywords',      keywords],
        ['Copyright',     copyright]
    ].filter(r => r[1] != null && String(r[1]).trim());   // some cameras fill a field with spaces
}

/* What the dot on the metadata button tells: 'gps' for a position, 'data' for anything else worth a
   look, '' for nothing. Size and orientation are left in stripped files too, so they do not count. */
function exifMark(e) {
    if (!e) return '';
    try {
        const names = exifRows(e).map(([k]) => k);
        if (names.includes('GPS')) return 'gps';
        return names.some(k => k !== 'Resolution' && k !== 'Orientation') ? 'data' : '';
    } catch (err) {
        return '';   // the card says "Could not read metadata"
    }
}

function renderExifCard() {
    const s    = sess();
    const card = document.getElementById('exif-card');
    if (!s.exif) {
        card.innerHTML = '<p class="exif-empty">No metadata found</p>';
        return;
    }
    try {
        const e   = s.exif;
        const pos = exifLatLng(e);
        const lat = pos ? pos.lat : null;
        const lng = pos ? pos.lng : null;
        const dir = finite(e.GPSImgDirection) ? e.GPSImgDirection : null;
        const rows = exifRows(e);

        if (!rows.length) {
            card.innerHTML = '<p class="exif-empty">No metadata found</p>';
            return;
        }
        const crosshair = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <circle cx="8" cy="8" r="3"/>
            <line x1="8" y1="1" x2="8" y2="4.5"/>
            <line x1="8" y1="11.5" x2="8" y2="15"/>
            <line x1="1" y1="8" x2="4.5" y2="8"/>
            <line x1="11.5" y1="8" x2="15" y2="8"/>
        </svg>`;
        const gpsBtn = (lat != null && lng != null)
            ? `<button class="exif-gps-btn" data-action="exif-gps">${crosshair}${sess().exifGpsMarker ? 'Remove from map' : 'Show on map'}</button>`
            : '';
        const rayBtn = (lat != null && lng != null && dir != null)
            ? `<button class="exif-gps-btn exif-ray-btn" data-action="exif-ray">${crosshair}Add direction ray</button>`
            : '';
        card.innerHTML =
            '<div class="exif-card-header">Image metadata</div>' +
            '<table class="exif-table">' +
            rows.map(([k, v]) => k === 'GPS'
                ? `<tr><td>${escHtml(k)}</td><td><div class="exif-value">${escHtml(v)}<button class="exif-copy-btn" data-action="copy-coords" data-coords="${escHtml(v)}" title="Copy coordinates"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="9" height="9" rx="1"/><path d="M2 11V2h9"/></svg></button></div></td></tr>`
                : `<tr><td>${escHtml(k)}</td><td><div class="exif-value">${escHtml(v)}</div></td></tr>`
            ).join('') +
            '</table>' + gpsBtn + rayBtn;
    } catch (err) {
        card.innerHTML = '<p class="exif-empty">Could not read metadata</p>';
    }
}

/* "Show on map" puts the photo's GPS position on the map; with the marker there, the same button
   reads "Remove from map" and takes it away again. */
function goToExifGps() {
    const s   = sess();
    if (s.exifGpsMarker) {
        s.exifGpsMarker.remove();
        s.exifGpsMarker = null;
        map.fire('tp-work');
        renderExifCard();
        return;
    }
    const pos = exifLatLng(s.exif);
    if (!pos) return;
    const { lat, lng } = pos;

    const exifCoords = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    s.exifGpsMarker = new maplibregl.Marker({ element: el('div', 'exif-gps-marker') })
        .setLngLat([lng, lat])
        .setPopup(coordPopup('EXIF GPS Position', exifCoords, 'tp-popup tp-popup-exif', 12))
        .addTo(map);

    jumpTo({ lat, lng }, Math.max(map.getZoom(), 15));
    s.exifGpsMarker.togglePopup();
    map.fire('tp-work');
    renderExifCard();
}

/* Popup with a header, the coordinates and a copy button (intersection + EXIF markers) */
function coordPopup(title, coords, className, offset) {
    return new maplibregl.Popup({ className, offset, closeOnClick: false })
        .setHTML(
            `<div class="tp-popup-header">${title}</div>` +
            `<div class="tp-popup-body">` +
            `<span>${coords}</span>` +
            `<button class="tp-copy-btn" data-action="copy-coords" data-coords="${coords}" title="Copy coordinates">` +
            `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
            `<rect x="5" y="5" width="9" height="9" rx="1"/><path d="M2 11V2h9"/>` +
            `</svg></button>` +
            `</div>`
        );
}

function addExifRay() {
    const s   = sess();
    const pos = exifLatLng(s.exif);
    const dir = finite(s.exif?.GPSImgDirection) ? s.exif.GPSImgDirection : null;
    if (!pos) return showToast('No GPS coordinates in image metadata.');
    if (dir == null) return showToast('No camera direction in image metadata.');
    if (!s.imgElement) return showToast('Load the image before adding a ray.');
    if (s.lines.some(l => l.source === 'exif' || l.colour === '#e03c3c')) return showToast('EXIF direction ray already added.');
    if (s.lines.length >= MAX_LINES) return showToast(`Maximum of ${MAX_LINES} lines per image.`);
    const { lat, lng } = pos;

    // Canvas line centred horizontally, points at top and bottom of image
    const v  = sess().view;
    const cr = container.getBoundingClientRect();
    const viewCenterX = (cr.width / 2 - v.tx) / v.scale;
    const clampedX    = Math.max(0, Math.min(canvas.width, viewCenterX));
    const p2 = destinationPoint({ lat, lng }, dir, 1); // 1 km along bearing

    s.lines.push({
        x:      clampedX,
        colour: '#e03c3c',
        source: 'exif',
        pristine: false,
        points: [
            { y: 0,             geo: { lat, lng } },
            { y: canvas.height, geo: { lat: p2.lat, lng: p2.lng } }
        ]
    });

    const lIdx = s.lines.length - 1;
    leavePoints();
    state.activeLineIndex = lIdx;
    state.mode = 'drag-line';
    rebuildMapForLine(lIdx);
    recomputeIntersection();
    render(); updateUI();
    showToast('EXIF direction ray added.', 'success');
    // The magnetic declination (a few degrees in most places) is not corrected: it needs a world magnetic model
    if (magneticDirection(s.exif)) showToast('The camera recorded a magnetic bearing: the ray can be off true north by the local declination.');
}

/* Keeps the open card inside the photo panel: never wider than it, moved right where its left edge
   would be cut off, and scrolling where it would run past the bottom */
function fitExifCard() {
    const card = document.getElementById('exif-card');
    if (card.style.display === 'none') return;
    const gap   = 12;
    const panel = document.getElementById('image-panel').getBoundingClientRect();
    const wrap  = document.getElementById('exif-wrap').getBoundingClientRect();
    card.style.setProperty('--room', `${Math.max(0, panel.width - 2 * gap)}px`);
    card.style.maxHeight = `${Math.max(0, panel.bottom - card.getBoundingClientRect().top - gap)}px`;
    const cut = panel.left + gap - (wrap.right - card.getBoundingClientRect().width);
    card.style.right = cut > 0 ? `${-cut}px` : '';
}
/* The panel follows the divider and the window; the line bar gets taller when its lines wrap */
const exifCardFit = new ResizeObserver(fitExifCard);
exifCardFit.observe(document.getElementById('image-panel'));
exifCardFit.observe(document.getElementById('line-bar'));

/* Button toggle */
document.getElementById('btn-exif').addEventListener('click', (e) => {
    e.stopPropagation();
    const card = document.getElementById('exif-card');
    const open = card.style.display !== 'none';
    if (open) {
        card.style.display = 'none';
    } else {
        renderExifCard();
        card.style.display = 'block';
        fitExifCard();
    }
});

/* Close on outside click */
document.addEventListener('click', (e) => {
    const wrap = document.getElementById('exif-wrap');
    const card = document.getElementById('exif-card');
    if (!wrap.contains(e.target)) card.style.display = 'none';
});

/* ============================================================
   CONTRAST / BRIGHTNESS  (#16)
   A CSS filter on the photo canvas (see drawPhoto), so lines and points
   stay crisp and the pixels used for measuring are untouched.
   ============================================================ */
const adjustWrap   = document.getElementById('adjust-wrap');
const adjustCard   = document.getElementById('adjust-card');
const btnAdjust    = document.getElementById('btn-adjust');
const adjustInvert = document.getElementById('adjust-invert');
const btnFit          = document.getElementById('btn-fit');
const btnOriginal     = document.getElementById('btn-original');
const btnCardOriginal = document.getElementById('btn-adjust-original');
const originalBadge   = document.getElementById('original-badge');

/* Each slider runs 0–200 with 100 % in the middle: the left half covers lo–100 %, the right half
   100–hi %. So "normal" stays centred and small corrections stay easy although the range is wide.
   Ranges after briatlon's imageAdjustments.js (25–300 %). */
const ADJUST_SLIDERS = [['contrast', 25, 300], ['brightness', 25, 300], ['saturation', 0, 300]].map(([key, lo, hi]) => ({
    key, input: document.getElementById(`adjust-${key}`), val: document.getElementById(`adjust-${key}-val`),
    toValue: (pos) => Math.round(pos <= 100 ? lo + pos * (100 - lo) / 100 : 100 + (pos - 100) * (hi - 100) / 100),
    toPos:   (v)   => v <= 100 ? (v - lo) * 100 / (100 - lo) : 100 + (v - 100) * 100 / (hi - 100)
}));

function isAdjusted(s) { return ADJUST_SLIDERS.some(sl => s.adjust[sl.key] !== 100) || s.adjust.invert; }

function imageFilter(s) {
    const a = s.adjust;
    return isAdjusted(s) && !state.showOriginal
        ? `contrast(${a.contrast}%) brightness(${a.brightness}%) saturate(${a.saturation}%)` + (a.invert ? ' invert(1)' : '')
        : 'none';
}

/* The photo with its rotation, drawn into the photo canvas only when the image or the rotation
   changes. The adjustments are a CSS filter on that canvas: the browser applies it when it puts the
   picture on screen, so a slider never redraws the full-resolution photo. Lines and points have a
   canvas of their own at screen size (drawLines), out of reach of the filter; the pulse animation and
   every drag frame leave the photo alone too. */
const photoCache = { img: null, key: '' };

/* The largest canvas Chrome and Firefox draw; a bigger photo stays blank (Safari's limits are lower) */
const MAX_CANVAS_SIDE = 32767, MAX_CANVAS_AREA = 268435456;

/* The photo canvas has the photo's own pixel size: lines and points are stored in those pixels.
   Setting the size wipes the canvas, so it is only set when it changes, and the photo is redrawn then. */
function sizePhotoCanvas(img) {
    if (canvas.width === img.width && canvas.height === img.height) return;
    canvas.width  = img.width;
    canvas.height = img.height;
    photoCache.key = '';
}

function drawPhoto(s) {
    const img = s.imgElement;
    canvas.style.filter = imageFilter(s);
    sizePhotoCanvas(img);
    const key = String(s.view.rotation);
    if (photoCache.img === img && photoCache.key === key) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const cx = canvas.width / 2, cy = canvas.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(s.view.rotation * Math.PI / 180);
    ctx.translate(-cx, -cy);
    ctx.drawImage(img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    photoCache.img = img; photoCache.key = key;
}

/* Tooltip of the metadata button, by its dot (exifMark) */
const EXIF_TITLES = {
    '':   'Image metadata: nothing useful found',
    data: 'Image metadata found',
    gps:  'Image metadata found, with GPS position'
};

/* The tools of the line bar are always there; without a photo they are greyed out and do nothing.
   The metadata button also works for an image whose metadata came back from a session file. */
function updateLineBarTools() {
    const s = sess();
    const set = (id, on) => {
        const btn = document.getElementById(id);
        if (!btn.dataset.title) btn.dataset.title = btn.title;
        btn.disabled = !on;
        btn.title = on ? btn.dataset.title : LOAD_FIRST;
    };
    set('btn-exif', !!(s.imgElement || s.exif));
    const btnExif = document.getElementById('btn-exif');
    btnExif.dataset.mark = exifMark(s.exif);
    if (!btnExif.disabled) btnExif.title = EXIF_TITLES[btnExif.dataset.mark];
    set('btn-adjust', !!s.imgElement);
    set('btn-fit', !!s.imgElement);
    set('btn-add-line', !!s.imgElement);
    // Level: its tooltip also tells the rotation, which updateUI keeps; only its state changes here
    btnHorizon.disabled = !s.imgElement;
    if (!s.imgElement) btnHorizon.title = LOAD_FIRST;
    else if (btnHorizon.title === LOAD_FIRST) btnHorizon.title = 'Set horizon correction';
}

function updateAdjustUI() {
    const s = sess();
    const adjusted = !!s.imgElement && isAdjusted(s);
    if (!adjusted) state.showOriginal = false;   // nothing to compare with
    updateLineBarTools();
    ADJUST_SLIDERS.forEach(sl => {
        if (document.activeElement !== sl.input) sl.input.value = sl.toPos(s.adjust[sl.key]);   // not under the dragging thumb
        sl.val.textContent = `${s.adjust[sl.key]}%`;
    });
    adjustInvert.checked = !!s.adjust.invert;
    document.getElementById('adjust-invert-val').textContent = s.adjust.invert ? 'On' : 'Off';
    btnAdjust.classList.toggle('active', adjusted);
    // Show original: always in the row, clickable only while the photo is adjusted, yellow while it is on
    btnOriginal.disabled = !adjusted;
    if (!btnOriginal.dataset.title) btnOriginal.dataset.title = btnOriginal.title;
    btnOriginal.title = adjusted ? btnOriginal.dataset.title : (s.imgElement ? 'Adjust the photo first' : LOAD_FIRST);
    btnOriginal.classList.toggle('active', state.showOriginal);
    btnCardOriginal.disabled = !adjusted;
    btnCardOriginal.classList.toggle('active-mode', state.showOriginal);
    btnCardOriginal.textContent = state.showOriginal ? 'Show adjusted' : 'Show original';
    originalBadge.hidden = !state.showOriginal;
}

/* Changing an adjustment switches back to the adjusted photo: that is what is being tuned.
   A slider fires many times per frame while dragged: the view follows once per frame. */
let adjustFrame = null;
function setAdjust(change) {
    change(sess().adjust);
    state.showOriginal = false;
    updateAdjustUI();
    if (adjustFrame === null) adjustFrame = requestAnimationFrame(() => { adjustFrame = null; render(); });
}

ADJUST_SLIDERS.forEach(sl => {
    sl.input.addEventListener('input',    () => setAdjust(a => { a[sl.key] = sl.toValue(+sl.input.value); }));
    sl.input.addEventListener('dblclick', () => { sl.input.blur(); setAdjust(a => { a[sl.key] = 100; }); });   // this slider back to normal
});
adjustInvert.addEventListener('change', () => setAdjust(a => { a.invert = adjustInvert.checked; }));
document.getElementById('btn-adjust-reset').addEventListener('click', () => {
    sess().adjust = { ...ADJUST_DEFAULTS };
    setAdjust(() => {});
});

/* Show original: a switch, on both buttons. Only the adjustments are dropped; the level rotation
   stays, so lines and points keep matching the picture. */
function toggleOriginal() {
    if (!isAdjusted(sess())) return;
    state.showOriginal = !state.showOriginal;
    render(); updateAdjustUI();
}
btnOriginal.addEventListener('click', toggleOriginal);
btnCardOriginal.addEventListener('click', toggleOriginal);

/* Fit: the whole photo, centred in the panel, as right after loading (never enlarged past 100 %) */
function fitScale(img) {
    const cr = container.getBoundingClientRect();
    return Math.min(cr.width / img.width, cr.height / img.height, 1);
}

function fitPhoto(s = sess()) {
    const img = s.imgElement;
    if (!img) return;
    const cr = container.getBoundingClientRect();
    s.view.scale = fitScale(img);
    s.view.tx = (cr.width  - img.width  * s.view.scale) / 2;
    s.view.ty = (cr.height - img.height * s.view.scale) / 2;
}
btnFit.addEventListener('click', () => { fitPhoto(); applyTransform(); render(); scheduleAutosave(); });

btnAdjust.addEventListener('click', (e) => {
    e.stopPropagation();
    adjustCard.style.display = adjustCard.style.display === 'none' ? 'block' : 'none';
});
document.addEventListener('click', (e) => {
    if (!adjustWrap.contains(e.target)) adjustCard.style.display = 'none';
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') adjustCard.style.display = 'none';
});

/* ============================================================
   JSON PICKER  (import trigger)
   ============================================================ */
const jsonPicker = document.getElementById('json-picker');
jsonPicker.addEventListener('change', () => {
    const file = jsonPicker.files[0];
    if (file) { importSessions(file); jsonPicker.value = ''; }
});

/* ============================================================
   EXPORT / IMPORT
   json_version 2: mapView.zoom is a MapLibre zoom (one less than the
   Leaflet zoom of v1 files) and mapView carries bearing and pitch.
   ============================================================ */
const JSON_VERSION = 2;

function sessionToData(s) {
    return {
        name:              s.name,
        imageFilename:     s.imageFilename || null,
        lines:             s.lines.map((l, lIdx) => ({
            label:   `L${lIdx + 1}`,
            x:       l.x,
            colour:  l.colour || null,
            source:  l.source || null,
            bearing: lineBearing(s, l),
            points:  l.points.map((pt, pIdx) => ({
                label: `L${lIdx + 1}P${pIdx + 1}`,
                y:     pt.y,
                geo:   pt.geo || null
            }))
        })),
        view:              { ...s.view },
        mapView:           s.mapView
            ? { center: { lat: s.mapView.center.lat, lng: s.mapView.center.lng }, zoom: s.mapView.zoom,
                bearing: s.mapView.bearing ?? 0, pitch: s.mapView.pitch ?? 0 }
            : null,
        intersection:      s.mapObjects.intersectionLatLng || null,
        exif:              s.exif || null,
        colourIndex:       s.colourIndex ?? null
    };
}

/* Bearing from the estimated position to the middle of a line's two map points: the number on the
   line's pill, in the session file and in the GIS export. null until both exist. */
function lineBearing(s, line) {
    const placed = line.points.filter(p => p.geo);
    const pos = s.mapObjects.intersectionLatLng;
    if (placed.length < 2 || !pos) return null;
    const a = toVec(placed[0].geo), b = toVec(placed[1].geo);
    const mid = fromVec(a.map((c, k) => c + b[k]));   // halfway, also across the antimeridian
    return Math.round(bearingDeg(pos, mid)) % 360;    // 359.7° is 000°, not 360°
}

function downloadJSON(data, filename) {
    downloadText(JSON.stringify(data, null, 2), filename, 'application/json');
}

function downloadText(text, filename, type) {
    const blob = new Blob([text], { type });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);   // some browsers read the file after click() returns
}

/* An image name as part of a file name: the characters Windows refuses become "_".
   The name inside the JSON stays as typed. */
function fileSafe(name) {
    return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
}

/* ---- EXPORT WITH PHOTOS ----
   Off by default and remembered in this browser. With it on, each session of an exported file
   carries its photo as `image: { name, type, dataUrl }` (base64, the file's own bytes: EXIF and GPS
   included), and the import restores it without asking for the image. The autosave never uses
   this: it keeps the photos as files next to the JSON.
   After sessionToProject in briatlon's build; the field layout is the same, so his files import too. */
function setExportPhotos(on) {
    exportPhotos = on;
    prefSet(EXPORT_PHOTOS_KEY, on ? '1' : '0');
}

const blobToDataURL = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

/* sessionToData plus the photo, when the switch is on and the session has one. The photo's metadata
   (GPS position, camera serial numbers, creator) goes along only with the photo itself: a session file
   shared without photos tells nothing about where they were taken. The autosave keeps it, since it
   never leaves the browser. The EXIF ray does not need it: it is saved as an ordinary line. */
async function sessionToExport(s) {
    const data = sessionToData(s);
    if (!exportPhotos) data.exif = null;
    if (exportPhotos && s.imageFile) {
        data.image = {
            name:    s.imageFilename || s.imageFile.name || 'photo',
            type:    s.imageFile.type || 'image/jpeg',
            dataUrl: await blobToDataURL(s.imageFile)
        };
    }
    return data;
}

/* The photo of a session file as a File, or null when the entry is not a base64 image.
   Whether it really is a picture is decided by loadImage: what the browser cannot decode is rejected. */
const IMAGE_DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,/i;

function embeddedImageFile(image) {
    if (!image || typeof image !== 'object' || typeof image.dataUrl !== 'string') return null;
    const head = IMAGE_DATA_URL.exec(image.dataUrl.slice(0, 80));
    if (!head) return null;
    try {
        const bin   = atob(image.dataUrl.slice(head[0].length));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const name = typeof image.name === 'string' && image.name ? image.name.slice(0, 255) : 'photo';
        return new File([bytes], name, { type: head[1].toLowerCase() });
    } catch (err) {
        return null;   // broken base64: the session asks for its image as before
    }
}

async function exportSessions(list, filename, doneText) {
    if (!list.length) return showToast('Nothing to export yet: load a photo first.');
    try {
        const data = [];
        for (const s of list) data.push(await sessionToExport(s));
        downloadJSON({ json_version: JSON_VERSION, exported: new Date().toISOString(), sessions: data }, filename);
    } catch (err) {
        // A string the browser cannot hold, or a photo it could not read back
        return showToast(exportPhotos
            ? 'Export failed: the photos are too large for one file. Export the images one by one, or switch off "Include photos".'
            : 'Export failed.');
    }
    const withPhotos = exportPhotos && list.some(s => s.imageFile);
    showToast(doneText + (withPhotos ? ' Photos included.' : ''), 'success');
}

const exportStamp = () => new Date().toISOString().slice(0, 16).replace('T', '_').replace(/:/g, '-');

function exportSession(idx) {
    const s = sessions[idx];
    if (idx === activeSessionIndex) saveLiveMap(s);
    return exportSessions([s], `tracepoint_${fileSafe(s.name)}_${exportStamp()}.json`, 'Session exported.');
}

function exportAllSessions() {
    if (sessions[activeSessionIndex]) {
        saveLiveMap(sessions[activeSessionIndex]);
    }
    // Images still waiting for their photo go too: their lines and map points are work
    return exportSessions(sessions.filter(sessionHasWork), `tracepoint_all_${exportStamp()}.json`, 'All sessions exported.');
}

/* ============================================================
   GIS EXPORT – the map work of every image as KML (Google Earth) or GeoJSON (QGIS, ArcGIS, …)
   The download button in the map bar, as in ShadowFinder Web. Grouped by image, and within an
   image by line: its ray and its map points. Built in the browser, nothing is uploaded. Export only:
   the session file (☰) stays the one to import again. Format notes: docs/export.md.
   ============================================================ */
const gisUi = {
    wrap:   document.getElementById('gis-export-wrap'),
    button: document.getElementById('btn-gis-export'),
    menu:   document.getElementById('gis-export-menu')
};
const RAY_KM      = 50;   // each way from P1
const RAY_STEP_KM = 5;    // a vertex every 5 km keeps the ray on its great circle, on the map and in other software

function hasRay(line) { return line.points.filter(p => p.geo).length >= 2; }

/* The ray through a line's two map points as [lng, lat]: from 50 km behind P1 to 50 km ahead, or to P2
   where that is farther. Through P1 and P2 exactly. Used on the map and in the export. */
function rayCoords(line) {
    if (!hasRay(line)) return null;
    const [a, b] = line.points.filter(p => p.geo).map(p => p.geo);
    const bearing = bearingDeg(a, b), toB = distanceMetres(a, b) / 1000, end = Math.max(RAY_KM, toB);
    const stops = new Set([toB, end]);
    for (let d = -RAY_KM; d <= end; d += RAY_STEP_KM) stops.add(d);
    return [...stops].sort((m, n) => m - n).map(d => {
        if (d === toB) return [nearLng(b.lng, a.lng), b.lat];
        const p = destinationPoint(a, d < 0 ? bearing + 180 : bearing, Math.abs(d));
        return [p.lng, p.lat];
    });
}

/* What goes out: per image its name, position, ellipse and lines; images with nothing on the map are left out */
function gisGroups() {
    return sessions.map((s, sIdx) => ({
        name:     s.name,
        position: s.mapObjects.intersectionLatLng,
        ellipse:  s.mapObjects.ellipseRing,
        lines:    s.lines.map((line, lIdx) => ({
            label:   `L${lIdx + 1}`,
            colour:  line.colour || lineColour(lIdx, sIdx),
            source:  line.source || null,
            bearing: lineBearing(s, line),
            ray:     rayCoords(line),
            points:  line.points.map((p, pIdx) => p.geo && { point: `P${pIdx + 1}`, lat: p.geo.lat, lng: p.geo.lng }).filter(Boolean)
        })).filter(l => l.ray || l.points.length)
    })).filter(g => g.lines.length);
}

/* Longitudes into −180…180. MapLibre keeps them unwrapped past the antimeridian; a line or ring is
   moved as a whole, so one that crosses it stays in one piece. */
const lngShift = (lng) => 360 * Math.round(lng / 360);
const gisNum   = (n) => +n.toFixed(7);
function gisCoords(list) {
    const shift = lngShift(list[0][0]);
    return list.map(([lng, lat]) => [gisNum(lng - shift), gisNum(lat)]);
}
const gisPoint = (lat, lng) => gisCoords([[lng, lat]])[0];

function gisGeoJson(groups) {
    const features = [];
    const add = (geometry, properties) => features.push({ type: 'Feature', properties, geometry });
    groups.forEach(g => {
        if (g.position) {
            add({ type: 'Point', coordinates: gisPoint(g.position.lat, g.position.lng) },
                { image: g.name, kind: 'position', label: 'Estimated position' });
        }
        if (g.ellipse) {
            add({ type: 'Polygon', coordinates: [gisCoords(g.ellipse)] },   // counter-clockwise, as RFC 7946 asks
                { image: g.name, kind: 'ellipse', label: 'Error ellipse' });
        }
        g.lines.forEach(l => {
            const common = { image: g.name, line: l.label, colour: l.colour, source: l.source };
            if (l.ray) add({ type: 'LineString', coordinates: gisCoords(l.ray) },
                           { ...common, kind: 'ray', label: `${l.label} ray`, bearing: l.bearing });
            l.points.forEach(p => add({ type: 'Point', coordinates: gisPoint(p.lat, p.lng) },
                                      { ...common, kind: 'point', point: p.point, label: `${l.label} ${p.point}` }));
        });
    });
    return JSON.stringify({ type: 'FeatureCollection', name: 'TracePoint export', exported: new Date().toISOString(),
                            tracepoint_geojson_version: 1, features }, null, 2);
}

/* KML colours are aabbggrr */
const kmlColour = (hex, alpha = 'ff') => alpha + hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3);

function gisKml(groups) {
    // XML takes no control characters, not even escaped: one in an image name would spoil the whole file
    const x = (str) => escHtml(String(str).replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ''));
    const coords = (list) => gisCoords(list).map(([lng, lat]) => `${lng},${lat},0`).join(' ');
    const point  = (lat, lng) => coords([[lng, lat]]);
    const styleId = (hex) => 'c' + hex.slice(1).toLowerCase();
    const colours = new Set(groups.flatMap(g => g.lines.map(l => l.colour.toLowerCase())));
    const placemark = (name, style, geometry, description = '') =>
        `<Placemark><name>${x(name)}</name>${description ? `<description>${x(description)}</description>` : ''}` +
        `<styleUrl>#${style}</styleUrl>${geometry}</Placemark>`;

    const styles = [...colours].map(c =>
        `<Style id="${styleId(c)}"><IconStyle><color>${kmlColour(c)}</color><scale>0.8</scale></IconStyle>` +
        `<LabelStyle><scale>0.8</scale></LabelStyle><LineStyle><color>${kmlColour(c)}</color><width>2</width></LineStyle></Style>`
    ).join('') +
        `<Style id="position"><IconStyle><color>${kmlColour('#ffdc32')}</color><scale>1.2</scale></IconStyle></Style>` +
        `<Style id="ellipse"><LineStyle><color>${kmlColour('#ffdc32')}</color><width>1.5</width></LineStyle>` +
        `<PolyStyle><color>${kmlColour('#ffdc32', '33')}</color></PolyStyle></Style>`;

    const folders = groups.map(g => {
        const parts = [];
        if (g.position) {
            parts.push(placemark('Estimated position', 'position', `<Point><coordinates>${point(g.position.lat, g.position.lng)}</coordinates></Point>`,
                                 fmtCoords(g.position)));
        }
        if (g.ellipse) {
            parts.push(placemark('Error ellipse', 'ellipse',
                `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(g.ellipse)}</coordinates></LinearRing></outerBoundaryIs></Polygon>`));
        }
        g.lines.forEach(l => {
            const name = l.label + (l.source === 'exif' ? ' · EXIF direction' : l.bearing !== null ? ` · ${String(l.bearing).padStart(3, '0')}°` : '');
            const items = [];
            if (l.ray) items.push(placemark(`${l.label} ray`, styleId(l.colour), `<LineString><tessellate>1</tessellate><coordinates>${coords(l.ray)}</coordinates></LineString>`));
            l.points.forEach(p => items.push(placemark(`${l.label} ${p.point}`, styleId(l.colour),
                `<Point><coordinates>${point(p.lat, p.lng)}</coordinates></Point>`, fmtCoords(p))));
            parts.push(`<Folder><name>${x(name)}</name>${items.join('')}</Folder>`);
        });
        return `<Folder><name>${x(g.name)}</name><open>1</open>${parts.join('')}</Folder>`;
    });

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>TracePoint export</name><open>1</open>' +
        styles + folders.join('') + '</Document></kml>\n';
}

function exportGis(kind) {
    closeGisMenu();
    const groups = gisGroups();
    if (!groups.length) return showToast('Nothing on the map to export yet.');
    const stamp = exportStamp();
    if (kind === 'kml') downloadText(gisKml(groups), `tracepoint_${stamp}.kml`, 'application/vnd.google-earth.kml+xml');
    else downloadText(gisGeoJson(groups), `tracepoint_${stamp}.geojson`, 'application/geo+json');
    showToast(`Exported ${groups.length} image${groups.length > 1 ? 's' : ''} as ${kind === 'kml' ? 'KML' : 'GeoJSON'}.`, 'success');
}

function renderGisMenu() {
    const menu = gisUi.menu;
    menu.innerHTML = '';
    el('div', 'map-panel-title', menu).textContent = 'Export for other software';
    const entry = (label, ext, hint, kind) => {
        const item = el('div', 'gis-export-item', menu);
        item.innerHTML =
            `<span class="export-icon"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="1" x2="5" y2="8"/><polyline points="2,5.5 5,8.5 8,5.5"/></svg></span>` +
            `<span class="gis-export-text"><span><b>${label}</b> <i>${ext}</i></span><small>${hint}</small></span>`;
        item.onclick = () => exportGis(kind);
    };
    entry('Google Earth', '.kml', 'A folder per image, inside it a folder per line with its ray and points', 'kml');
    entry('GIS', '.geojson', 'For QGIS, ArcGIS or geojson.io: every ray and point, labelled by image and line', 'geojson');
    el('div', 'gis-export-note', menu).textContent =
        'All images, with the estimated position and the error ellipse. To open the work in TracePoint again, use Export in the ☰ menu.';
}

function closeGisMenu() {
    gisUi.menu.style.display = 'none';
    gisUi.button.setAttribute('aria-expanded', 'false');
}

/* Greyed out until some image has a ray on the map; runs with every change of the rays (rebuildWorkSource) */
function updateGisButton() {
    const on = sessions.some(s => s.lines.some(hasRay));
    gisUi.button.disabled = !on;
    gisUi.button.title = on ? 'Export the rays and points for Google Earth or GIS' : 'Export for Google Earth or GIS: place a line on the map first';
    if (!on) closeGisMenu();
}

gisUi.button.addEventListener('click', () => {
    const open = gisUi.menu.style.display === 'none';
    if (!open) { closeGisMenu(); return; }
    renderGisMenu();
    gisUi.menu.style.display = 'block';
    gisUi.button.setAttribute('aria-expanded', 'true');
    hideHelp(); closeBasemapMenu(); closeGoogleKeyMenu();
    if (layerMenu) layerMenu.style.display = 'none';
});
document.addEventListener('click', (e) => { if (!gisUi.wrap.contains(e.target) && e.target.isConnected) closeGisMenu(); });
gisUi.menu.addEventListener('wheel', (e) => e.stopPropagation());
updateGisButton();

/* Builds sessions from the `sessions` array of a session file; every field is type-checked.
   Used by the JSON import and by the autosave restore. Returns the sessions it filled.
   keepView: the saved map view wins over the automatic zoom to the intersection. */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;   // the only colour form a session file may carry: it ends up in styles

/* A map position from a file: plain numbers in range, nothing else carried over. Longitude may run
   past ±180 on purpose: MapLibre does not wrap a click on the next world copy, and a ray across the
   antimeridian only stays straight with its points unwrapped. altitude: metres above sea level, only for a
   point placed on Google Maps 3D. */
function cleanGeo(g) {
    if (!g || !finite(g.lat) || !finite(g.lng) || Math.abs(g.lat) > 90 || Math.abs(g.lng) > 360) return null;
    const high = finite(g.altitude) && Math.abs(g.altitude) < 10000;
    return { lat: g.lat, lng: g.lng, ...(high && { altitude: g.altitude }) };
}

function applySessionData(list, keepView = false) {
    return list.filter(sd => sd && typeof sd === 'object').map((sd, i) => {
        // Only the first session of a file may take over the current slot, and only if that is completely
        // empty. A session waiting for its image has no image and maybe no lines yet, but it is not empty.
        const cur = sess();
        const name = typeof sd.name === 'string' && sd.name ? sd.name : 'Imported session';
        let s;
        if (i === 0 && !cur.imgElement && cur.lines.length === 0 && !cur.pendingImageFilename) {
            s = cur;
            s.name = name;
        } else {
            s = createSession(name);
            sessions.push(s);
        }

        if (Number.isInteger(sd.colourIndex) && sd.colourIndex >= 0 && sd.colourIndex < LINE_COLOURS.length) {
            s.colourIndex = sd.colourIndex;
        }
        if ('exif' in sd) s.exif = (sd.exif && typeof sd.exif === 'object') ? sd.exif : null;
        const filename = typeof sd.imageFilename === 'string' && sd.imageFilename ? sd.imageFilename : null;
        s.imageFilename        = filename;
        s.pendingImageFilename = filename;
        s.lines = (Array.isArray(sd.lines) ? sd.lines : [])
            .filter(l => l && finite(l.x))
            .slice(0, MAX_LINES)
            .map(l => ({
                x:      l.x,
                colour: typeof l.colour === 'string' && HEX_COLOUR.test(l.colour) ? l.colour : null,
                source: l.source === 'exif' ? 'exif' : null,
                points: (Array.isArray(l.points) ? l.points : [])
                    .filter(pt => pt && finite(pt.y))
                    .slice(0, 2)
                    .map(pt => ({ y: pt.y, geo: cleanGeo(pt.geo) }))
            }));
        if (sd.view && typeof sd.view === 'object') {
            const { scale, tx, ty, rotation } = sd.view;
            if (finite(scale) && scale > 0) {
                s.view.scale = Math.min(MAX_SCALE, Math.max(MIN_FILE_SCALE, scale));
                if (finite(tx)) s.view.tx = tx;
                if (finite(ty)) s.view.ty = ty;
            }
            if (finite(rotation)) s.view.rotation = rotation;
        }

        // Switch first — switchToSession saves the outgoing session's live map
        // position; setting s.mapView before the call would get overwritten when
        // s === sessions[activeSessionIndex] (reused empty slot case).
        switchToSession(sessions.indexOf(s));

        // Restore imported mapView after the switch so it can't be clobbered
        const centre = cleanGeo(sd.mapView?.center);
        if (centre && finite(sd.mapView.zoom)) {
            const num = (v) => finite(v) ? v : 0;
            s.mapView = {
                center:  centre,
                zoom:    Math.min(20, Math.max(0, sd.mapView.zoom)),
                bearing: num(sd.mapView.bearing),
                pitch:   Math.min(90, Math.max(0, num(sd.mapView.pitch)))
            };
            applyMapView(s.mapView);
        }

        if (keepView) s.hasAutoZoomed = true;
        s.lines.forEach((_, lIdx) => rebuildMapForLine(lIdx));
        recomputeIntersection();
        // A session that had not found its position yet may still zoom to it later
        if (keepView) s.hasAutoZoomed = !!s.mapObjects.intersectionLatLng;
        updateUI();
        historyReset(s);
        // A file exported with its photo brings it along: no "reload the image" step
        const photo = embeddedImageFile(sd.image);
        if (photo) loadImage(photo, s);
        return s;
    });
}

function importSessions(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);
            const list = data.sessions;
            if (!Array.isArray(list) || list.length === 0) return showToast('No sessions found in file.');
            const n = applySessionData(list).length;
            renderSessionMenu();
            if (!n) return showToast('No sessions found in file.');
            showToast(`${n} session${n > 1 ? 's' : ''} imported.`, 'success');
        } catch (err) {
            showToast('Invalid TracePoint session file.');
        }
    };
    reader.onerror = () => showToast(`Could not read ${file.name || 'the file'}.`);
    reader.readAsText(file);
}

/* ============================================================
   AUTOSAVE
   The work is kept in IndexedDB (database "tracepoint") so a refresh does not lose it:
   key "session" holds the same JSON the export writes (all sessions, plus each session's
   id and the active index), key "img:<session id>" holds the image file of a session.
   Nothing leaves the browser. A hard reload does not clear it; the Autosave switch and
   Start fresh in the session menu do.

   One tab at a time: the newest tab takes over the saved work, and the one before is covered
   until it is reloaded. So there is only ever one version of the work. With autosave off,
   tabs have nothing to do with each other.
   ============================================================ */
const AUTOSAVE_STORE = 'autosave';
const AUTOSAVE_NOTE = "Autosave isn't working. Export your work (Ctrl+S).";
let autosaveDb = null;        // Promise<IDBDatabase>, opened on first use
let autosaveSince = 0;        // when the first change still waiting for its save was made

/* localStorage: the tab that saves. Without localStorage there is nothing to tell tabs apart by. */
const TAB_KEY = 'tp-tab';
const TAB_ID  = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
function claimAutosave()    { prefSet(TAB_KEY, TAB_ID); }
function ownsAutosave()     { return (prefGet(TAB_KEY) ?? TAB_ID) === TAB_ID; }
function autosaveIsOff()    { return prefGet(AUTOSAVE_KEY) === '0'; }   // switched off, in whichever tab

/* Looked up before every write, so a tab can never write over the work of a newer one */
function canAutosave() {
    return autosaveOn && autosaveReady && !autosaveBlocked && ownsAutosave() && !autosaveIsOff();
}

/* Another tab was opened, or switched autosave off */
function checkOtherTabs() {
    if (!autosaveOn) return;
    if (autosaveIsOff()) {
        autosaveOn = false;   // also if it is switched on again elsewhere: that is for the work there
        renderSessionMenu();
    } else if (!ownsAutosave()) {
        // Work that is not saved would be lost with Use here: this tab stays open, and no longer saves
        if (autosaveTrouble()) autosaveBlocked = true;
        else coverTab();
    }
}
window.addEventListener('storage', checkOtherTabs);

function coverTab() {
    if (document.getElementById('other-tab')) return;
    const cover = el('div', '', document.body);
    cover.id = 'other-tab';
    cover.setAttribute('role', 'alert');
    el('span', '', cover).textContent = 'TracePoint is open in another tab.';
    const use = el('button', 'btn-primary', cover);
    use.type = 'button';
    use.textContent = 'Use here';
    use.onclick = () => location.reload();   // this is the newest tab then
    use.focus();
}

/* Is there work that is not saved? One message when it starts, and a note in the ☰ menu until it is over.
   Only the note is changed: drawing the whole menu again would end the renaming of an image. */
function autosaveTrouble() {
    return autosaveBlocked || autosaveFailed || sessions.some(s => s.photoSaveFailed);
}
function showAutosaveTrouble() {
    const trouble = autosaveOn && autosaveTrouble();
    if (trouble && !autosaveWarned) showToast(AUTOSAVE_NOTE);
    autosaveWarned = trouble;
    const note = document.getElementById('autosave-note');
    if (note) note.hidden = !trouble;
}

function openAutosaveDb() {
    if (!autosaveDb) autosaveDb = new Promise((resolve, reject) => {
        const req = indexedDB.open('tracepoint', 1);
        req.onupgradeneeded = () => req.result.createObjectStore(AUTOSAVE_STORE);
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = () => { autosaveDb = null; };   // closed by the browser: opened again on the next use
            db.onversionchange = () => { db.close(); autosaveDb = null; };
            resolve(db);
        };
        req.onerror = () => { autosaveDb = null; reject(req.error); };
    });
    return autosaveDb;
}

/* One transaction on the store; resolves with the result of the request fn returns (if any).
   commit: fn makes all its requests at once, so the transaction is committed right away. Without that,
   it waits for the page to handle their results, and a page that is being closed no longer does:
   the browser then drops the transaction. */
function autosaveTx(mode, fn, commit = false) {
    const open = () => openAutosaveDb().then(db => db.transaction(AUTOSAVE_STORE, mode));
    return open().catch(err => {
        if (err?.name !== 'InvalidStateError') throw err;
        autosaveDb = null;   // the connection was closed without a word
        return open();
    }).then(tx => new Promise((resolve, reject) => {
        const req = fn(tx.objectStore(AUTOSAVE_STORE));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
        if (commit) tx.commit?.();
    }));
}

/* A photo, lines, or a session that waits for its photo (imported or restored without it) */
function sessionHasWork(s) {
    return !!(s.imgElement || s.lines.length > 0 || s.pendingImageFilename);
}

function sessionsHaveWork() {
    return sessions.some(sessionHasWork);
}

/* Saves after a pause of 400 ms, but at the latest 2 s after the first change: dragging or zooming the
   photo calls this all the time */
function scheduleAutosave() {
    if (!autosaveOn || !autosaveReady || autosaveBlocked) return;
    const now = performance.now();
    if (autosaveTimer === null) autosaveSince = now;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(autosaveWrite, Math.max(0, Math.min(400, autosaveSince + 2000 - now)));
}

function autosaveWrite() {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    if (!canAutosave()) return;
    if (sessions[activeSessionIndex]) saveLiveMap(sessions[activeSessionIndex]);
    const json = sessionsHaveWork()
        ? JSON.stringify({ json_version: JSON_VERSION, exported: new Date().toISOString(), active: activeSessionIndex,
                           sessions: sessions.map(s => ({ ...sessionToData(s), id: s.id })) })
        : null;
    const savedIds = sessions.map(s => s.id);
    // The session has a transaction of its own, so that it is kept when the page is being closed.
    // Photos of removed images go only once it is saved: until then, the older saved copy still needs them.
    autosaveTx('readwrite', store => {
        if (json) store.put(json, 'session'); else store.delete('session');
    }, true).then(() => {
        autosaveFailed = false;
        autosaveTidyPhotos(savedIds);
    }, () => { autosaveFailed = true; }).then(showAutosaveTrouble);
}

/* Photos of removed images go. savedIds: the images in the session just saved. Those open now stay too:
   one may have been added since. If this fails, the next save tries again. */
function autosaveTidyPhotos(savedIds) {
    if (!canAutosave()) return;
    autosaveTx('readwrite', store => {
        const keep = new Set([...savedIds, ...sessions.map(s => s.id)].map(id => 'img:' + id));
        store.getAllKeys().onsuccess = (e) => {
            e.target.result.forEach(k => { if (k !== 'session' && !keep.has(k)) store.delete(k); });
        };
    }).catch(() => {});
}

/* One photo, in a transaction of its own: one the browser cannot store must not take the lines and
   points down with it */
function autosavePutImage(s) {
    if (!canAutosave() || !s.imageFile) return;
    const file = s.imageFile;
    autosaveTx('readwrite', store => { store.put(file, 'img:' + s.id); }, true)
        .then(() => false, () => true)
        .then(failed => {
            if (s.imageFile !== file) return;
            s.photoSaveFailed = failed;
            showAutosaveTrouble();
        });
}

/* Resolves with whether the saved copy is really gone; then there is nothing left to protect either */
function autosaveClearStore() {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    return autosaveTx('readwrite', store => { store.clear(); }, true).then(() => {
        autosaveBlocked = autosaveFailed = false;
        sessions.forEach(s => { s.photoSaveFailed = false; });
        showAutosaveTrouble();
        return true;
    }, () => false);
}
const CLEAR_FAILED_NOTE = "The saved copy couldn't be deleted. Clear this site's data in the browser settings.";

/* Back to one empty session. The map keeps its view unless resetMap is set. */
function resetWorkspace(resetMap) {
    sessions.forEach(s => {
        removeSessionMarkers(s);
        if (s.currentObjectURL) URL.revokeObjectURL(s.currentObjectURL);
    });
    sessions = [];   // the new image gets the first colour again
    sessions.push(createSession('Image 1'));
    activeSessionIndex = sessions.length;   // out of range → switchToSession skips its save step
    switchToSession(0);
    rebuildWorkSource();
    if (resetMap) goHome();
}

/* Runs once, at the end of this script. A view in the URL hash wins over the saved map view. */
async function autosaveRestore() {
    if (!autosaveOn) {
        await autosaveClearStore();
    } else {
        claimAutosave();
        try {
            const json = await autosaveTx('readonly', store => store.get('session'));
            // the address as it was opened, not as the map has rewritten it since
            if (json != null && await restoreSaved(json) && START_VIEW) applyMapView(START_VIEW);
        } catch (err) { autosaveBlocked = true; }
    }
    autosaveReady = true;
    sessions.forEach(autosavePutImage);   // a photo added meanwhile
    showAutosaveTrouble();
}

/* The saved work back into the workspace; resolves with whether there is any to show. Whatever cannot be
   read or restored is never written over: this tab then saves nothing (autosaveBlocked) until it is
   reloaded, or the saved copy is deleted on purpose. */
async function restoreSaved(json) {
    try {
        const data = JSON.parse(json);
        if (!Array.isArray(data?.sessions) || data.sessions.length === 0) throw new Error('no sessions');
        const saved    = data.sessions.filter(sd => sd && typeof sd === 'object');   // same filter as applySessionData
        const restored = applySessionData(saved, true);
        restored.forEach((s, i) => {
            const id = saved[i].id;
            if (typeof id === 'string' && id) s.id = id;
        });
        for (const s of restored) {
            try {   // a photo that cannot be read: its session asks for it, the others are shown
                const file = await autosaveTx('readonly', store => store.get('img:' + s.id));
                if (file instanceof Blob) loadImage(file, s, true);
            } catch (err) { autosaveBlocked = true; }
        }
        switchToSession(Number.isInteger(data.active) && sessions[data.active] ? data.active : 0);
        return true;
    } catch (err) {
        console.error('TracePoint: the saved work could not be restored.', err);
        autosaveBlocked = true;   // before the reset, which would schedule a write
        resetWorkspace(false);
        return false;
    }
}

/* Off deletes the saved copy and holds in every open tab. On is for the work in this tab only, so not
   while another tab has switched it on: the saved copy is the work there. */
function setAutosave(on) {
    if (on && prefGet(AUTOSAVE_KEY) === '1') {
        showToast('Autosave is already on for another tab. To use it here, export your work (Ctrl+S) and reload.');
        return;
    }
    autosaveOn = on;
    prefSet(AUTOSAVE_KEY, on ? '1' : '0');
    if (on) claimAutosave();
    autosaveClearStore().then(cleared => {
        if (!cleared && !autosaveOn) showToast(CLEAR_FAILED_NOTE);
        if (!cleared && autosaveOn) autosaveBlocked = true;
        sessions.forEach(autosavePutImage);
        autosaveWrite();
        showAutosaveTrouble();
    });
}

/* Start fresh: TracePoint as on a first visit, with or without autosave. Goes: every image with its
   lines and points, pasted pins, a measurement, the street-level panel, the saved copy in this browser
   and the view in the address (so a reload starts fresh too). The map shows the whole world again and
   the globe spins. Stays: the settings (basemap, Globe | 2D, terrain, sky, key layout and the like),
   and a saved copy that belongs to another tab. */
function startFresh() {
    const clears = ownsAutosave() || autosaveIsOff();
    // Blocked: the workspace may be empty, but there is saved work that could not be read
    const hasWork = sessionsHaveWork() || searchPins.length > 0 || (clears && autosaveBlocked);
    if (hasWork && !confirm(`Start fresh? All images with their lines and points${clears ? ', the pins and the saved copy in this browser' : ' and the pins'} are removed. Settings stay. This cannot be undone.`)) return;
    (clears ? autosaveClearStore() : Promise.resolve(true)).then(cleared => {
        clearMeasure();
        if (street.open) setStreetOpen(false);
        searchPins.forEach(p => p.marker.remove());
        searchPins = [];
        renderSearchList();
        hideCtxMenu();
        hideHelp();
        resetWorkspace(true);   // one empty image, the map at the whole world
        clearTimeout(viewHashTimer);
        setAddress(location.pathname + location.search);   // no view in the address
        startIdleSpin(true);
        if (!cleared) showToast(CLEAR_FAILED_NOTE);
    });
}

/* Every edit ends with a mouse or key release; the debounce folds them into one write.
   Leaving or hiding the tab writes what is still pending. */
window.addEventListener('mouseup', scheduleAutosave);
window.addEventListener('keyup',   scheduleAutosave);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkOtherTabs();   // a page the browser had frozen missed the event
    else if (autosaveTimer) autosaveWrite();
});
window.addEventListener('pagehide', () => { if (autosaveTimer) autosaveWrite(); });

/* ============================================================
   ZOOM  (wheel on container)
   ============================================================ */
container.addEventListener('wheel', (e) => {
    if (!sess().imgElement) return;
    e.preventDefault();
    if (!e.deltaY) return;   // a sideways scroll is not a zoom
    const v = sess().view;
    const rect   = container.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    // One wheel notch (about 100 px) zooms 12 %; a trackpad's many small steps add up to the same
    const px     = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1);
    const factor = Math.pow(1.12, -Math.max(-1, Math.min(1, px / 100)));
    // A very large photo fits the panel below MIN_SCALE: zooming out stops there instead, and never jumps in
    const minScale = Math.min(MIN_SCALE, fitScale(sess().imgElement), v.scale);
    const newScale = Math.min(MAX_SCALE, Math.max(minScale, v.scale * factor));
    v.tx = mouseX - (mouseX - v.tx) * (newScale / v.scale);
    v.ty = mouseY - (mouseY - v.ty) * (newScale / v.scale);
    v.scale = newScale;
    applyTransform();   // also redraws the lines: their widths and labels follow the zoom
}, { passive: false });

/* ============================================================
   PAN  (middle-click drag  OR  space + left-drag)
   ============================================================ */
let spaceDown = false;
const CLICK_SLOP = 4;   // screen px the mouse may move between press and release and still count as a click
document.addEventListener('keydown', (e) => {
    const tag = e.target.tagName;
    // Not on a focused button or link: Space presses those
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag)) {
        spaceDown = true; e.preventDefault();
    }
});
document.addEventListener('keyup', (e) => { if (e.code === 'Space') spaceDown = false; });
/* A key or button released while the window is not focused never reports back */
window.addEventListener('blur', () => {
    spaceDown = false;
    panPress = null;
    if (isPanning) { isPanning = false; container.style.cursor = ''; }
});

let panPress = null;   // a left press on empty photo: becomes a pan once the mouse travels, else stays a click
container.addEventListener('mousedown', (e) => {
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
        isPanning = true;
        panStart  = { x: e.clientX, y: e.clientY };
        panOrigin = { tx: sess().view.tx, ty: sess().view.ty };
        container.style.cursor = 'grabbing';
        e.preventDefault();
        return;
    }
    // The photo's own handler runs first: a press on a line or point is its business. The level tool needs its clicks.
    if (e.button !== 0 || !sess().imgElement || state.mode === 'horizon') return;
    if (e.target !== container && !(e.target === canvas && !state.press && !state.pointDrag)) return;
    panPress = { x: e.clientX, y: e.clientY };
    e.preventDefault();   // no text selection while dragging
});
window.addEventListener('mousemove', (e) => {
    if (!panPress) return;
    if (e.buttons !== 1) { panPress = null; return; }   // released outside the window
    if (Math.hypot(e.clientX - panPress.x, e.clientY - panPress.y) <= CLICK_SLOP) return;
    isPanning = true;
    panStart  = panPress;   // from where the press began, so the photo stays under the mouse
    panOrigin = { tx: sess().view.tx, ty: sess().view.ty };
    container.style.cursor = 'grabbing';
    panPress = null;
});
window.addEventListener('mouseup', () => {
    if (isPanning) { isPanning = false; container.style.cursor = ''; }
    panPress = null;
    const wasLineDrag = state.isDragging, press = state.press;
    state.isDragging = false;
    state.dragLine = null;
    state.press = null;
    if (state.pointDrag) { state.pointDrag = null; updateUI(); }
    else if (wasLineDrag) updateUI();   // one undo step, and the guide moves on from "drag the line"
    else if (press && press.wasActive && sess().lines[press.lineIndex] === press.line) addPhotoPoint(press.lineIndex, press.imgY);   // a click on the active line
});
window.addEventListener('mousemove', (e) => {
    if (isPanning && e.buttons === 0) { isPanning = false; container.style.cursor = ''; }   // released outside the window
    if (isPanning) {
        sess().view.tx = panOrigin.tx + (e.clientX - panStart.x);
        sess().view.ty = panOrigin.ty + (e.clientY - panStart.y);
        applyTransform();
    }
    if (state.pointDrag) {
        state.pointDrag.pt.y = Math.max(0, Math.min(canvas.height, clientToImage(e).y));
        render();
        return;
    }
    // A press on a line becomes a drag once the mouse has travelled a little; until then it may still be a click
    if (state.press && Math.hypot(e.clientX - state.press.x, e.clientY - state.press.y) > CLICK_SLOP) {
        const line = state.press.line;
        state.press = null;
        if (sess().lines.includes(line)) { state.isDragging = true; state.dragLine = line; line.pristine = false; }
    }
    // Always the line that was grabbed, also when a key selects another one meanwhile
    if (state.isDragging && state.activeLineIndex !== -1 && sess().lines.includes(state.dragLine)) {
        state.dragLine.x = Math.max(0, Math.min(canvas.width, clientToImage(e).x));   // stays on the image
        render();
    }
});

/* ============================================================
   CANVAS DRAWING
   ============================================================ */
function render() {
    const s = sess();
    if (s.imgElement) drawPhoto(s);
    drawLines();
}

/* The line canvas covers the photo panel at the screen's own resolution */
function sizeLineCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(container.clientWidth * dpr));
    const h = Math.max(1, Math.round(container.clientHeight * dpr));
    if (lineCanvas.width !== w || lineCanvas.height !== h) { lineCanvas.width = w; lineCanvas.height = h; }
    return dpr;
}
new ResizeObserver(() => drawLines()).observe(container);

/* The glow of an untouched line and the ring of a point waiting for its map click are redrawn about
   30 times a second (a timer, then the next frame): smooth enough for a slow pulse, at half the work
   of every frame. They may stay on screen for a long time while nobody is at the computer. */
const PULSE_INTERVAL = 33;   // ms
let pulseTimer = null;

function stopPulse() {
    if (pulseTimer !== null)   { clearTimeout(pulseTimer); pulseTimer = null; }
    if (pulseFrameId !== null) { cancelAnimationFrame(pulseFrameId); pulseFrameId = null; }
}

function schedulePulse() {
    if (pulseTimer !== null || pulseFrameId !== null) return;
    pulseTimer = setTimeout(() => {
        pulseTimer = null;
        pulseFrameId = requestAnimationFrame(() => { pulseFrameId = null; drawLines(); });
    }, PULSE_INTERVAL);
}

/* Lines, points and the level tool's guide line. Drawn in image pixels through the photo's view
   transform, onto a canvas the size of the panel: cheap enough for every animation frame. */
function drawLines() {
    const s = sess();
    const dpr = sizeLineCanvas();
    const ctx = lctx;   // everything below draws on the line canvas, never on the photo
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, lineCanvas.width, lineCanvas.height);
    if (!s || !s.imgElement) { stopPulse(); return; }
    const v = s.view;
    ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, v.tx * dpr, v.ty * dpr);

    /* Lines live in image pixels. Zoomed out, a 1.5 px line on a 12 MP photo would be a fraction of a
       screen pixel, so every size is multiplied by k to keep it constant on screen. Zoomed in past
       100 % the sizes stay in image pixels and grow with the photo. */
    const k = Math.max(1, 1 / v.scale);
    const blurScale = v.scale * dpr;   // shadowBlur ignores the transform: it is in canvas pixels

    let needsRerender = false;
    ctx.font = `bold ${11 * k}px monospace`;
    const sel    = state.selectedPoint;
    const target = state.mode === 'map-point' ? state.mapPointTarget : null;

    s.lines.forEach((line, idx) => {
        const active    = idx === state.activeLineIndex;
        const colour    = line.colour || lineColour(idx, activeSessionIndex);
        const alpha = (active || line.pristine) ? 1.0 : 0.85;

        if (line.pristine) needsRerender = true;

        ctx.globalAlpha = alpha;

        // Pulsing glow for untouched lines — persists until the user grabs and drags
        if (line.pristine) {
            const pulse = Math.sin(Date.now() / 250);   // -1 … +1
            ctx.shadowColor = colour;
            // 10 … 34 screen px when zoomed out; zoomed in it grows with the photo, up to a limit
            // (a blur hundreds of pixels wide costs more than the whole rest of the frame)
            ctx.shadowBlur  = Math.min((22 + 12 * pulse) * k * blurScale, 80 * dpr);
        }

        // The line stops at each point's ring, so the pixel under the point stays visible
        const RING = 7 * k;
        ctx.beginPath();
        let from = 0;
        line.points.map(pt => pt.y).sort((a, b) => a - b).forEach(y => {
            if (y - RING > from) { ctx.moveTo(line.x, from); ctx.lineTo(line.x, y - RING); }
            from = Math.max(from, y + RING);
        });
        if (from < canvas.height) { ctx.moveTo(line.x, from); ctx.lineTo(line.x, canvas.height); }
        ctx.strokeStyle = colour;
        ctx.lineWidth   = (line.pristine ? 3.5 : (active ? 2.5 : 1.75)) * k;
        ctx.setLineDash(active || line.pristine ? [] : [6 * k, 4 * k]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.shadowBlur  = 0;

        line.points.forEach((pt, pIdx) => {
            const hasGeo = !!(pt.geo);

            const isSel    = !!sel && sel.lineIndex === idx && sel.pointIndex === pIdx;
            const isTarget = !!target && target.lineIndex === idx && target.pointIndex === pIdx;
            if (isSel || isTarget) ctx.globalAlpha = 1;

            // Waiting for its map click: the ring breathes (filled, fading in and out) and sends out
            // a second ring that grows and fades, once every 1.2 s
            if (isTarget) {
                needsRerender = true;
                const phase = (Date.now() % 1200) / 1200;   // 0 … 1
                ctx.beginPath();
                ctx.arc(line.x, pt.y, RING, 0, Math.PI * 2);
                ctx.fillStyle   = colour;
                ctx.globalAlpha = 0.25 + 0.25 * Math.sin(phase * 2 * Math.PI);   // 0 … 0.5
                ctx.fill();
                ctx.beginPath();
                ctx.arc(line.x, pt.y, RING + 14 * k * phase, 0, Math.PI * 2);
                ctx.strokeStyle = colour;
                ctx.lineWidth   = 2.5 * k;
                ctx.globalAlpha = 0.9 * (1 - phase);
                ctx.stroke();
                ctx.globalAlpha = 1;
            }

            // Open ring; a point that is placed on the map gets two side arms
            ctx.beginPath();
            ctx.arc(line.x, pt.y, RING, 0, Math.PI * 2);
            if (hasGeo) {
                ctx.moveTo(line.x - 15 * k, pt.y); ctx.lineTo(line.x - RING, pt.y);
                ctx.moveTo(line.x + RING, pt.y);   ctx.lineTo(line.x + 15 * k, pt.y);
            }
            ctx.strokeStyle = colour;
            ctx.lineWidth   = (isSel ? 3.5 : 2) * k;
            ctx.stroke();

            // Selected (here or on the map): a faint second ring around it
            if (isSel) {
                ctx.beginPath();
                ctx.arc(line.x, pt.y, RING + 5 * k, 0, Math.PI * 2);
                ctx.globalAlpha = 0.45;
                ctx.lineWidth   = 1.5 * k;
                ctx.stroke();
            }

            ctx.globalAlpha = 1;
            ctx.fillStyle   = '#fff';
            ctx.fillText(`P${pIdx + 1}`, line.x + (hasGeo ? 19 : 12) * k, pt.y + 4 * k);
            ctx.globalAlpha = alpha;
        });

        ctx.globalAlpha = 1;
    });

    if (needsRerender) {
        schedulePulse();
    } else {
        stopPulse();
    }

    if (state.mode === 'horizon' && s.horizonPoints.length > 0) {
        const p1 = s.horizonPoints[0];
        const p2 = s.horizonPoints[1] || state._horizonMouse;
        ctx.save();
        ctx.strokeStyle = '#ffdc32';
        ctx.lineWidth   = 1.5 * k;
        ctx.setLineDash([5 * k, 4 * k]);
        if (p2) {
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, 5 * k, 0, Math.PI * 2);
        ctx.fillStyle = '#ffdc32';
        ctx.fill();
        ctx.restore();
    }
}

/* ============================================================
   CANVAS INTERACTIONS  (all coords go through clientToImage)
   ============================================================ */
canvas.addEventListener('mousedown', (e) => {
    if (isPanning || spaceDown || e.button !== 0) return;
    if (state.mode === 'horizon') return;
    const { x: mx, y: my } = clientToImage(e);
    const THRESH = 12 / sess().view.scale;

    // A point's ring selects the point and grabs it (slide along its line); otherwise the line itself
    let ptHit = null;
    const PT_THRESH = Math.max(THRESH, 8);   // zoomed in, the ring is 7 image px and larger than the 12 screen px
    sess().lines.forEach((line, idx) => line.points.forEach((pt, pIdx) => {
        if (Math.hypot(line.x - mx, pt.y - my) < PT_THRESH) ptHit = { line, pt, idx, pIdx };
    }));
    if (ptHit) {
        keepPlacement(ptHit.idx);
        state.activeLineIndex = ptHit.idx;
        state.selectedPoint = { lineIndex: ptHit.idx, pointIndex: ptHit.pIdx };
        if (state.mode !== 'map-point') state.mode = 'drag-line';
        state.pointDrag = { line: ptHit.line, pt: ptHit.pt, origY: ptHit.pt.y };
        ptHit.line.pristine = false;
        render(); updateUI();
        return;
    }

    // A line: the active one wins where two lie close together. Whether this press moves the line or,
    // on the active line, places a point is decided by the mouse travel (see mousemove and mouseup).
    let hit = -1;
    sess().lines.forEach((line, idx) => { if (Math.abs(line.x - mx) < THRESH) hit = idx; });
    const active = sess().lines[state.activeLineIndex];
    if (active && Math.abs(active.x - mx) < THRESH) hit = state.activeLineIndex;
    if (hit !== -1) {
        state.press = { line: sess().lines[hit], lineIndex: hit, wasActive: hit === state.activeLineIndex, x: e.clientX, y: e.clientY, imgY: my };
        selectLine(hit);
    } else {
        // Next to the lines: nothing is selected, and a point waiting for its map click stops waiting
        state.mapPointTarget = null;
        state.selectedPoint = null;
        state.activeLineIndex = -1;
        state.mode = 'idle';
        render(); updateUI();
    }
});

canvas.addEventListener('mousemove', (e) => {
    if (state.mode === 'horizon') {
        state._horizonMouse = clientToImage(e);
        render();
    }
});

canvas.addEventListener('click', (e) => {
    if (isPanning || spaceDown) return;

    if (state.mode === 'horizon') {
        const pt = clientToImage(e);
        sess().horizonPoints.push(pt);
        if (sess().horizonPoints.length === 2) {
            const [p1, p2] = sess().horizonPoints;
            let angle = Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180 / Math.PI;
            // Clicked right to left the angle is near ±180°; the horizon is the same line, so the photo
            // must not turn upside down
            if (angle > 90) angle -= 180;
            else if (angle < -90) angle += 180;
            sess().view.rotation = -angle;
            state.mode = 'idle';
            sess().horizonPoints = [];
            state._horizonMouse = null;
        }
        render(); updateUI();
    }
});

/* Copy coordinates button inside intersection popup */
function copyCoords(text) {
    navigator.clipboard.writeText(text)
        .then(() => showToast('Coordinates copied.', 'success'))
        .catch(() => showToast('Could not copy to clipboard.'));
}
document.getElementById('map-container').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="copy-coords"]');
    if (btn) copyCoords(btn.dataset.coords);
});

/* ============================================================
   MAP CONTEXT MENU – right-click: copy coordinates, open in other maps
   MapLibre fires 'contextmenu' only for a right-click without drag (right-drag rotates).
   Links are plain hrefs: nothing is requested until one is clicked.
   ============================================================ */
const ctxMenu = el('div', 'map-ctx-menu', document.getElementById('map-container'));
ctxMenu.style.display = 'none';

/* The other services count zoom in 256px tiles, MapLibre in 512px: one level apart */
const CTX_LINKS = [
    ['Google Maps',  (la, ln, z) => `https://www.google.com/maps/search/?api=1&query=${la},${ln}`],
    ['Street View',  (la, ln, z) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${la},${ln}`],
    ['Google Earth', (la, ln, z) => `https://earth.google.com/web/@${la},${ln},0a,2000d,35y,0h,0t,0r`],
    ['OpenStreetMap', (la, ln, z) => `https://www.openstreetmap.org/?mlat=${la}&mlon=${ln}#map=${z}/${la}/${ln}`]
];
/* The "Open in…" submenu. Formats after briatlon's mapLocationMenu.js. Yandex wants longitude first;
   Baidu is given WGS84 and converts on its side; Mapillary and Lookmap count zoom like MapLibre. */
const CTX_MORE_LINKS = [
    ['Apple Maps',   (la, ln, z) => `https://maps.apple.com/?ll=${la},${ln}&q=${la},${ln}&z=${z}`],
    ['Lookmap',      (la, ln, z) => `https://lookmap.skzk.dev/#c=${z - 1}/${la}/${ln}`],
    ['Bing Maps',    (la, ln, z) => `https://www.bing.com/maps?cp=${la}~${ln}&lvl=${z}&sp=point.${la}_${ln}_Pin`],
    ['Mapillary',    (la, ln, z) => `https://www.mapillary.com/app/?lat=${la}&lng=${ln}&z=${z - 1}`],
    ['Yandex Maps',  (la, ln, z) => `https://yandex.com/maps/?ll=${ln},${la}&z=${z}&pt=${ln},${la}`],
    ['Baidu Maps',   (la, ln, z) => `https://api.map.baidu.com/marker?location=${la},${ln}&coord_type=wgs84&title=TracePoint&content=${la},${ln}&output=html&src=webapp.tracepoint`]
];

/* The submenu is an element of its own next to the menu (the menu clips what it contains) */
const ctxSub = el('div', 'map-ctx-menu map-ctx-sub', document.getElementById('map-container'));
ctxSub.style.display = 'none';
let ctxSubTimer = null;

function hideCtxSub()  { clearTimeout(ctxSubTimer); ctxSub.style.display = 'none'; }
function hideCtxMenu() { ctxMenu.style.display = 'none'; hideCtxSub(); }

/* Right of the menu, level with its "Open in…" row; left of it when the map ends there */
function showCtxSub(trigger) {
    clearTimeout(ctxSubTimer);
    const box = map.getContainer().getBoundingClientRect();
    const m = ctxMenu.getBoundingClientRect(), t = trigger.getBoundingClientRect();
    ctxSub.style.display = 'block';
    const w = ctxSub.offsetWidth, h = ctxSub.offsetHeight;
    const left = m.right - box.left + w > box.width ? m.left - box.left - w + 1 : m.right - box.left - 1;
    ctxSub.style.left = `${Math.max(0, left)}px`;
    ctxSub.style.top  = `${Math.max(0, Math.min(t.top - box.top, box.height - h))}px`;
}
/* Leaving towards the submenu must not close it on the way: closing waits a moment */
function leaveCtxSub() { clearTimeout(ctxSubTimer); ctxSubTimer = setTimeout(hideCtxSub, 250); }
ctxSub.addEventListener('mouseenter', () => clearTimeout(ctxSubTimer));
ctxSub.addEventListener('mouseleave', leaveCtxSub);

map.on('contextmenu', (e) => {
    e.preventDefault();
    const la = e.lngLat.lat.toFixed(6);
    const ln = e.lngLat.wrap().lng.toFixed(6);   // the flat map repeats: 200° there is -160°
    const z  = Math.round(map.getZoom()) + 1;

    ctxMenu.innerHTML = '';
    const head = el('div', 'map-ctx-head', ctxMenu);
    head.textContent = `${la}, ${ln}`;

    const copy = el('button', 'map-ctx-item', ctxMenu);
    copy.type = 'button';
    copy.textContent = 'Copy coordinates';
    copy.onclick = () => {
        hideCtxMenu();
        navigator.clipboard.writeText(`${la}, ${ln}`)
            .then(() => showToast('Coordinates copied.', 'success'))
            .catch(() => showToast('Could not copy to clipboard.'));
    };

    const measureItem = el('button', 'map-ctx-item', ctxMenu);
    measureItem.type = 'button';
    measureItem.textContent = 'Measure distance from here';
    measureItem.onclick = () => { hideCtxMenu(); startMeasure({ lat: e.lngLat.lat, lng: e.lngLat.lng }); };

    const streetItem = el('button', 'map-ctx-item', ctxMenu);
    streetItem.type = 'button';
    streetItem.textContent = 'Street-level imagery here';
    streetItem.onclick = () => {
        hideCtxMenu();
        const spot = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        if (street.open) streetLookAt(spot); else setStreetOpen(true, spot);
    };

    el('div', 'map-ctx-divider', ctxMenu);
    const addLink = (parent, text, href) => {
        const a = el('a', 'map-ctx-item', parent);
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = text;
        a.onclick = hideCtxMenu;
        return a;
    };
    CTX_LINKS.forEach(([label, url]) => addLink(ctxMenu, `Open in ${label}`, url(la, ln, z))
        .addEventListener('mouseenter', leaveCtxSub));

    // "Open in…" opens the submenu on hover and on click
    const more = el('button', 'map-ctx-item map-ctx-more', ctxMenu);
    more.type = 'button';
    more.textContent = 'Open in…';
    more.setAttribute('aria-haspopup', 'true');
    more.addEventListener('mouseenter', () => showCtxSub(more));
    more.addEventListener('mouseleave', leaveCtxSub);
    more.onclick = () => { if (ctxSub.style.display === 'none') showCtxSub(more); else hideCtxSub(); };
    hideCtxSub();
    ctxSub.innerHTML = '';
    CTX_MORE_LINKS.forEach(([label, url]) => addLink(ctxSub, label, url(la, ln, z)));

    // Place at the click, flipped so it stays inside the map
    const box = map.getContainer().getBoundingClientRect();
    ctxMenu.style.display = 'block';
    const w = ctxMenu.offsetWidth, h = ctxMenu.offsetHeight;
    const x = e.point.x + w > box.width  ? e.point.x - w : e.point.x;
    const y = e.point.y + h > box.height ? e.point.y - h : e.point.y;
    ctxMenu.style.left = `${Math.max(0, x)}px`;
    ctxMenu.style.top  = `${Math.max(0, y)}px`;
});

map.on('click',     hideCtxMenu);
map.on('movestart', (e) => { if (!e.spin) hideCtxMenu(); });   // not on every frame of the globe's spin
document.addEventListener('keydown',   (e) => { if (e.key === 'Escape') hideCtxMenu(); });
document.addEventListener('mousedown', (e) => { if (!ctxMenu.contains(e.target) && !ctxSub.contains(e.target)) hideCtxMenu(); });

/* ============================================================
   MAP INTERACTION – place geo points
   ============================================================ */
map.on('click', (e) => {
    if (measure.active) { measureClick(e.lngLat); return; }   // a map click never both measures and places
    if (e.originalEvent?.target?.closest?.('.geo-point')) return;   // clicking an existing marker never places a point
    e.used = placePoint({ lat: e.lngLat.lat, lng: e.lngLat.lng });   // the street-level imagery leaves this click alone
});

/* Puts the waiting point on this spot and moves on to the next one; true if there was one. Also for clicks on Google Maps 3D. */
function placePoint(geo) {
    if (state.mode !== 'map-point' || !state.mapPointTarget) return false;
    const { lineIndex, pointIndex } = state.mapPointTarget;
    const line = sess().lines[lineIndex];
    if (!line || !line.points[pointIndex]) return false;

    line.points[pointIndex].geo = geo;

    rebuildMapForLine(lineIndex);
    recomputeIntersection();

    const nextUnplaced = line.points.findIndex((pt, i) => i > pointIndex && !pt.geo);
    if (nextUnplaced !== -1) {
        state.mapPointTarget = { lineIndex, pointIndex: nextUnplaced };
    } else {
        state.mode = 'drag-line';
        state.mapPointTarget = null;
    }

    render(); updateUI();
    return true;
}

/* ============================================================
   MAP OBJECTS – markers & rays
   ============================================================ */
/* Rays and ellipses of all sessions share one GeoJSON source; markers are DOM elements.
   Everything is visible at once, as before (sessions used to each have a layer group on the map). */
const WORK_MAX_ZOOM = 22;   // rays, ellipse and measurement: cut into tiles at every zoom the map can show

map.on('load', () => {
    /* maxzoom above the map's own limit (20): MapLibre's default of 18 makes it enlarge and slice the
       zoom-18 tiles at zoom 19–20, and a ray placed there could stay invisible until the next zoom */
    map.addSource('work', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: WORK_MAX_ZOOM });
    map.addLayer({
        id: 'ellipse', type: 'fill', source: 'work', filter: ['==', ['get', 'kind'], 'ellipse'],
        paint: { 'fill-color': '#ffdc32', 'fill-opacity': 0.08 }
    });
    map.addLayer({
        id: 'ellipse-line', type: 'line', source: 'work', filter: ['==', ['get', 'kind'], 'ellipse'],
        paint: { 'line-color': '#ffdc32', 'line-width': 1.5, 'line-dasharray': [2, 2] }
    });
    map.addLayer({
        id: 'rays', type: 'line', source: 'work', filter: ['==', ['get', 'kind'], 'ray'],
        paint: { 'line-color': ['get', 'colour'], 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [3, 2] }
    });
    // Distance measurement: on top of everything else drawn on the map
    map.addSource('measure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: WORK_MAX_ZOOM });
    map.addLayer({
        id: 'measure-line', type: 'line', source: 'measure', filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': '#fff', 'line-width': 2, 'line-dasharray': [3, 3] }
    });
    map.addLayer({
        id: 'measure-points', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#111', 'circle-stroke-width': 1.5 }
    });
    buildElevationSources(mapSettings.elevation);   // elevation sources and the hillshade layer
    mapReady = true;
    setTileSet(activeTileSetId);
    applyMapSettings();
    rebuildWorkSource();
});

function rayFeature(line, colour) {
    const coordinates = rayCoords(line);
    return coordinates && { type: 'Feature', properties: { kind: 'ray', colour }, geometry: { type: 'LineString', coordinates } };
}

function rebuildWorkSource() {
    updateGisButton();       // the export follows the rays
    map.fire('tp-work');     // so does Google Maps 3D
    if (!mapReady) return;   // run again from the map's load handler
    const features = [];
    sessions.forEach((s, sIdx) => {
        s.lines.forEach((line, lIdx) => {
            const f = rayFeature(line, line.colour || lineColour(lIdx, sIdx));
            if (f) features.push(f);
        });
        if (s.mapObjects.ellipseRing) {
            features.push({ type: 'Feature', properties: { kind: 'ellipse' },
                            geometry: { type: 'Polygon', coordinates: [s.mapObjects.ellipseRing] } });
        }
    });
    map.getSource('work').setData({ type: 'FeatureCollection', features });
}

function removeSessionMarkers(s) {
    const mo = s.mapObjects;
    mo.geoMarkers.forEach(list => { dropMarkerDrag(list || []); (list || []).forEach(m => m.remove()); });
    mo.geoMarkers = [];
    if (mo.intersectionMarker) { mo.intersectionMarker.remove(); mo.intersectionMarker = null; }
    if (s.exifGpsMarker)       { s.exifGpsMarker.remove();       s.exifGpsMarker = null; }
}

function clearMapObjectsForLine(lIdx) {
    const mo = sess().mapObjects;
    if (mo.geoMarkers[lIdx]) {
        dropMarkerDrag(mo.geoMarkers[lIdx]);
        mo.geoMarkers[lIdx].forEach(m => m.remove());
        mo.geoMarkers[lIdx] = [];
    }
}

function rebuildMapForLine(lIdx) {
    clearMapObjectsForLine(lIdx);
    const s      = sess();
    const line   = s.lines[lIdx];
    const colour = line.colour || lineColour(lIdx, activeSessionIndex);
    const mo     = s.mapObjects;

    if (!mo.geoMarkers[lIdx]) mo.geoMarkers[lIdx] = [];

    line.points.forEach((pt, pIdx) => {
        if (!pt.geo) return;
        const node = el('div', 'geo-point');
        const dot  = el('div', 'geo-point-dot', node);
        dot.style.background  = colour + 'e6';   // 90% fill, solid stroke, as the Leaflet marker had
        dot.style.borderColor = colour;
        dot.style.color       = colour;   // hover halo uses currentColor
        node.title = `L${lIdx + 1} P${pIdx + 1}`;
        node.dataset.line  = lIdx;
        node.dataset.point = pIdx;
        // Pressing a marker selects its point, here and on the photo (another image's markers are fixed)
        node.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || s !== sess() || state.mode === 'horizon') return;
            keepPlacement(lIdx);
            state.activeLineIndex = lIdx;
            state.selectedPoint = { lineIndex: lIdx, pointIndex: pIdx };
            if (state.mode !== 'map-point') state.mode = 'drag-line';
            render(); updateUI();
        });
        const marker = new maplibregl.Marker({ element: node, draggable: true })
            .setLngLat([pt.geo.lng, pt.geo.lat]).addTo(map);
        attachMarkerDrag(marker, pt);
        mo.geoMarkers[lIdx].push(marker);
    });
    // Markers only. The rays are redrawn by recomputeIntersection(), which every caller runs next:
    // once for all lines instead of once per line.
}

/* The selected point's marker gets a halo */
function syncMarkerSelection() {
    const sel = state.selectedPoint;
    sess().mapObjects.geoMarkers.forEach(list => (list || []).forEach(m => {
        const d = m.getElement().dataset;
        m.getElement().classList.toggle('geo-point-selected',
            !!sel && +d.line === sel.lineIndex && +d.point === sel.pointIndex);
    }));
    map.fire('tp-work');
}

/* ---- PLACING TAG ----
   A small tag next to the mouse while a point waits for its map click, so it is obvious that the
   next click on the map places it. After briatlon's placingCursor.js. */
const mapBox     = document.getElementById('map-container');
const placingTag = el('div', '', mapBox);
placingTag.id = 'placing-tag';
placingTag.hidden = true;
const placingMouse = { x: 0, y: 0, inside: false };

function updatePlacingTag() {
    const t = state.mode === 'map-point' ? state.mapPointTarget : null;
    placingTag.hidden = !(t && placingMouse.inside);
    if (placingTag.hidden) return;
    const text = `Place L${t.lineIndex + 1} · P${t.pointIndex + 1}`;
    if (placingTag.textContent !== text) placingTag.textContent = text;
    placingTag.style.borderColor = activeLineColour(t.lineIndex);
    // Level with the pointer, to its right; flips to the left near the right edge
    const box = mapBox.getBoundingClientRect();
    const w = placingTag.offsetWidth, h = placingTag.offsetHeight;
    const left = placingMouse.x + 18 + w > box.width ? placingMouse.x - 14 - w : placingMouse.x + 18;
    const top  = Math.max(0, Math.min(box.height - h, placingMouse.y - h / 2));
    placingTag.style.transform = `translate(${Math.max(0, left)}px, ${top}px)`;
}

mapBox.addEventListener('pointermove', (e) => {
    const box = mapBox.getBoundingClientRect();
    placingMouse.x = e.clientX - box.left;
    placingMouse.y = e.clientY - box.top;
    // Not over the map's own controls, menus or markers
    placingMouse.inside = !e.target.closest?.('button, a, input, label, .maplibregl-ctrl, .map-ctx-menu, .geo-point');
    updatePlacingTag();
}, true);
mapBox.addEventListener('pointerleave', () => { placingMouse.inside = false; updatePlacingTag(); });

/* Dragging a geo marker: the ray follows live, intersection and ellipse recompute on release.
   Esc while dragging snaps the point back (see the keyboard handler). Only the active session's
   markers are draggable (setMarkersDraggable on session switch). A marker that was already pressed
   when its image was left still starts a drag in MapLibre: that one is cancelled from the start. */
function attachMarkerDrag(marker, pt) {
    marker.on('dragstart', () => {
        markerDrag = { marker, pt, origin: { ...pt.geo }, cancelled: !marker.isDraggable() };
        hideCtxMenu();
    });
    marker.on('drag', () => {
        if (!markerDrag) return;
        if (markerDrag.cancelled) { marker.setLngLat([markerDrag.origin.lng, markerDrag.origin.lat]); return; }
        const ll = marker.getLngLat();
        pt.geo = { lat: ll.lat, lng: ll.lng };
        rebuildWorkSource();
    });
    marker.on('dragend', () => {
        if (!markerDrag) return;
        if (markerDrag.cancelled) marker.setLngLat([markerDrag.origin.lng, markerDrag.origin.lat]);
        markerDrag = null;
        recomputeIntersection();
        updateUI();
    });
}

/* A marker that is removed while it is dragged never reports the end of the drag */
function dropMarkerDrag(markers) {
    if (markerDrag && markers.includes(markerDrag.marker)) markerDrag = null;
}

function cancelMarkerDrag() {
    if (!markerDrag) return false;
    markerDrag.cancelled = true;
    markerDrag.pt.geo = { ...markerDrag.origin };
    markerDrag.marker.setLngLat([markerDrag.origin.lng, markerDrag.origin.lat]);
    // A key may have worked out the position during the drag. No image is active while one is being removed
    if (sess()) recomputeIntersection(); else rebuildWorkSource();
    return true;
}

function setMarkersDraggable(s, on) {
    s.mapObjects.geoMarkers.forEach(list => (list || []).forEach(m => {
        m.setDraggable(on);
        m.getElement().classList.toggle('geo-point-fixed', !on);
    }));
}

/* ============================================================
   INTERSECTION
   ============================================================ */
function recomputeIntersection() {
    const s  = sess();
    const mo = s.mapObjects;
    // The popup opens with a newly found position; after that it stays as the user left it
    const popupOpen = mo.intersectionMarker ? !!mo.intersectionMarker.getPopup()?.isOpen() : true;
    if (mo.intersectionMarker) {
        mo.intersectionMarker.remove();
        mo.intersectionMarker = null;
    }
    mo.intersectionLatLng = null;
    mo.ellipseRing = null;

    const rays = [];
    sess().lines.forEach((line) => {
        if (line.source === 'exif') return;
        const placed = line.points.filter(p => p.geo);
        if (placed.length < 2) return;
        rays.push({ p1: placed[0].geo, p2: placed[1].geo });
    });

    const found = estimatePosition(rays);
    if (!found) { rebuildWorkSource(); return; }
    const { lat, lng } = found;

    mo.intersectionLatLng = { lat, lng };

    const shownLng = new maplibregl.LngLat(lng, lat).wrap().lng;   // only the text: the rays need it unwrapped
    mo.intersectionMarker = new maplibregl.Marker({ element: el('div', 'intersection-marker') })
        .setLngLat([lng, lat])
        .setPopup(coordPopup('Estimated Position', `${lat.toFixed(6)}, ${shownLng.toFixed(6)}`, 'tp-popup', 14))
        .addTo(map);

    if (popupOpen) mo.intersectionMarker.togglePopup();

    mo.ellipseRing = found.ellipse;
    rebuildWorkSource();

    if (!s.hasAutoZoomed) {
        const allPointsMapped = s.lines.every(l => l.points.length >= 2 && l.points.every(p => p.geo));
        if (allPointsMapped) {
            jumpTo({ lat, lng }, Math.max(map.getZoom(), 12));
            s.hasAutoZoomed = true;
        }
    }
}

/* ============================================================
   GEO MATHS  (constants DEG, RAD, R: top of the file)
   ============================================================ */

function bearingDeg(p1, p2) {
    const dLng = (p2.lng - p1.lng) * DEG;
    const lat1 = p1.lat * DEG, lat2 = p2.lat * DEG;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (Math.atan2(y, x) * RAD + 360) % 360;
}

function destinationPoint(origin, bearingDegrees, distKm) {
    const d  = distKm / R;
    const br = bearingDegrees * DEG;
    const lat1 = origin.lat * DEG;
    const lng1 = origin.lng * DEG;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
    const lng2 = lng1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lat: lat2 * RAD, lng: lng2 * RAD };
}

/* A position as a unit vector from the Earth's centre, and back */
function toVec(p) {
    const lat = p.lat * DEG, lng = p.lng * DEG;
    return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
}
function fromVec(v) {
    return { lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) * RAD, lng: Math.atan2(v[1], v[0]) * RAD };
}
const vecDot   = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vecCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vecUnit  = (a) => { const l = Math.hypot(...a); return a.map(c => c / l); };

/* The same longitude, on the copy of the world that `ref` is on (190 instead of -170 next to 179) */
const nearLng = (lng, ref) => lng + 360 * Math.round((ref - lng) / 360);

const MIN_CROSSING_DEG = 0.5;    // lines that all cross at less than this are parallel as far as clicks can tell
const MAX_SIGHT_KM     = 1000;   // farther from every map point than anything on the ground can be seen

/* The estimated position: the spot with the smallest sum of squared distances to all lines (least squares).
   Every line runs along the great circle through its two map points, the way it is drawn, so this holds
   at any distance. A great circle is the plane through the Earth's centre with normal n; the distance of
   a spot x to it is R · asin(n · x). Two nearly parallel lines among others need no special care: they say
   little about where along them the camera stood, and least squares gives them little say in that. The
   mean of all crossings, used before, was dragged off by their far-away crossing.
   Returns { lat, lng, ellipse: closed ring of [lng, lat] or null }, or null without a usable crossing. */
function estimatePosition(rays) {
    const normals = [], points = [];
    rays.forEach(({ p1, p2 }) => {
        const a = toVec(p1), b = toVec(p2), n = vecCross(a, b);
        if (Math.hypot(...n) < 1e-12) return;   // both points on one spot: no direction
        normals.push(vecUnit(n));
        points.push(a, b);
    });

    // Start from the crossing with the widest angle: the length of the cross product is its sine
    let x = null, best = Math.sin(MIN_CROSSING_DEG * DEG);
    for (let i = 0; i < normals.length; i++) {
        for (let j = i + 1; j < normals.length; j++) {
            const c = vecCross(normals[i], normals[j]), sine = Math.hypot(...c);
            if (sine >= best) { best = sine; x = vecUnit(c); }
        }
    }
    if (!x) return null;
    // Two great circles cross twice, on opposite sides of the Earth: take the side of the map points
    const middle = points.reduce((sum, p) => sum.map((c, k) => c + p[k]), [0, 0, 0]);
    if (vecDot(x, middle) < 0) x = x.map(c => -c);

    // Least squares on the plane that touches the Earth at x (u east, v north), moved along until it settles
    let see, sen, snn, sumSq;
    const measureAt = () => {
        const lng = Math.atan2(x[1], x[0]);
        const u = [-Math.sin(lng), Math.cos(lng), 0], v = vecCross(x, u);
        let be = 0, bn = 0;
        see = sen = snn = sumSq = 0;
        normals.forEach(n => {
            const e = vecDot(n, u), m = vecDot(n, v), r = vecDot(n, x);
            see += e * e; sen += e * m; snn += m * m;
            be += e * r; bn += m * r; sumSq += r * r;
        });
        return { u, v, be, bn };
    };
    for (let i = 0; i < 5; i++) {
        const { u, v, be, bn } = measureAt();
        const det = see * snn - sen * sen;
        const de = (sen * bn - snn * be) / det, dn = (sen * be - see * bn) / det;
        x = vecUnit(x.map((c, k) => c + de * u[k] + dn * v[k]));
        if (Math.hypot(de, dn) < 1e-13) break;
    }
    measureAt();

    const pos = fromVec(x);
    if (!finite(pos.lat) || !finite(pos.lng)) return null;
    pos.lng = nearLng(pos.lng, rays[0].p1.lng);
    if (Math.min(...points.map(p => distanceMetres(pos, fromVec(p)))) > MAX_SIGHT_KM * 1000) return null;
    return { ...pos, ellipse: normals.length >= 3 ? errorEllipse(pos, normals.length, see, sen, snn, sumSq) : null };
}

/* The area that holds the true position with a probability of ELLIPSE_CONFIDENCE, as long as the lines
   are off by chance (clicks, small alignment errors) and about equally. From three lines on: two always
   meet in one spot and tell nothing about their error. How far the lines miss the position sets its
   size, the angles between them its shape: it stretches along the direction they say least about.
   Few lines say little about their own error, so the scale depends on how many there are (the
   F distribution with 2 and `spare` degrees of freedom, which has this closed form): 4.9 standard
   deviations for three lines, 2.8 for four, 2.4 for five. A fixed 2 would hold it only 55 to 72 % of
   the time. */
const ELLIPSE_CONFIDENCE = 0.8;

function errorEllipse(pos, count, see, sen, snn, sumSq) {
    const det = see * snn - sen * sen;
    const spare = count - 2;
    const variance = R * R * sumSq / spare;   // km²
    const scale = Math.sqrt(spare * ((1 - ELLIPSE_CONFIDENCE) ** (-2 / spare) - 1));
    const cxx = variance * snn / det, cyy = variance * see / det, cxy = -variance * sen / det;
    const half = (cxx + cyy) / 2;
    const disc = Math.hypot((cxx - cyy) / 2, cxy);
    const a = scale * Math.sqrt(Math.max(0, half + disc));
    const b = scale * Math.sqrt(Math.max(0, half - disc));
    const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);   // of the major axis, from east
    const steps = 64, ring = [];
    for (let i = 0; i < steps; i++) {
        const t = 2 * Math.PI * i / steps;
        const e = a * Math.cos(t) * Math.cos(angle) - b * Math.sin(t) * Math.sin(angle);
        const n = a * Math.cos(t) * Math.sin(angle) + b * Math.sin(t) * Math.cos(angle);
        const p = destinationPoint(pos, Math.atan2(e, n) * RAD, Math.hypot(e, n));
        ring.push([p.lng, p.lat]);
    }
    ring.push([...ring[0]]);   // closed: the last point repeats the first
    return ring;
}

/* ============================================================
   DISTANCE MEASUREMENT – two clicks on the map, straight-line ground distance
   After briatlon's distanceMeasure.js. Starts from the ruler button next to the compass, the M key
   or the right-click menu; Esc or M clears it. A third click starts a new measurement. While a
   measurement waits for a click, map clicks belong to it; starting a point placement ends it and
   the other way round. Nothing of it is saved, exported or undone.
   ============================================================ */
const measure = { active: false, points: [], hover: null, label: null, button: null };

/* Waiting for a map click (the first or the second point) */
function measuring() { return measure.active && measure.points.length < 2; }

function formatDistance(metres) {
    return metres >= 1000
        ? `${(metres / 1000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`
        : `${metres.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`;
}

/* Great-circle distance in metres */
function distanceMetres(a, b) {
    const lat1 = a.lat * DEG, lat2 = b.lat * DEG, dLat = lat2 - lat1, dLng = (b.lng - a.lng) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * 1000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function drawMeasure() {
    if (measure.button) measure.button.classList.toggle('active', measure.active);
    if (!mapReady) return;
    const [a, b] = measure.points;
    const end = b || (a ? measure.hover : null);   // the second point, or the mouse while it is still open
    const features = measure.points.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }));
    if (a && end) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[a.lng, a.lat], [end.lng, end.lat]] } });
    map.getSource('measure').setData({ type: 'FeatureCollection', features });

    // While measuring, the distance goes with the mouse (right of and above the pointer, so it does not
    // cover the spot being aimed at); once the second point is set, it sits at the middle of the line
    if (a && end) {
        if (!measure.label) {
            const wrap = el('div', 'measure-label-wrap');   // the marker moves this; the label inside is shifted by CSS
            el('div', 'measure-label', wrap);
            measure.label = new maplibregl.Marker({ element: wrap });
        }
        const wrap = measure.label.getElement();
        wrap.firstChild.textContent = formatDistance(distanceMetres(a, end));
        wrap.classList.toggle('following', !b);
        measure.label.setLngLat(b ? [(a.lng + end.lng) / 2, (a.lat + end.lat) / 2] : [end.lng, end.lat]).addTo(map);
    } else if (measure.label) {
        measure.label.remove();
    }
}

function startMeasure(first = null) {
    if (google3d.open) return showToast('Measuring doesn’t work on Google Maps 3D yet: switch to the normal map.');
    // A point waiting for its map click stops waiting: the next click is the measurement's
    if (state.mode === 'map-point') {
        state.mode = state.activeLineIndex !== -1 ? 'drag-line' : 'idle';
        state.mapPointTarget = null;
    }
    measure.active = true;
    measure.points = first ? [first] : [];
    measure.hover = null;
    drawMeasure();
    render(); updateUI();
}

function clearMeasure() {
    if (!measure.active) return;
    measure.active = false;
    measure.points = [];
    measure.hover = null;
    drawMeasure();
    updateUI();
}

function measureClick(lngLat) {
    if (measure.points.length >= 2) measure.points = [];   // a third click starts a new measurement
    measure.points.push({ lat: lngLat.lat, lng: lngLat.lng });
    measure.hover = null;
    drawMeasure();
    updateUI();
}

/* After the first click the line and the distance follow the mouse */
map.on('mousemove', (e) => {
    if (!measure.active || measure.points.length !== 1) return;
    measure.hover = { lat: e.lngLat.lat, lng: e.lngLat.lng };
    drawMeasure();
});

/* The ruler button sits under the compass, top-right on the map */
map.addControl({
    onAdd() {
        const box = el('div', 'maplibregl-ctrl maplibregl-ctrl-group measure-ctrl');
        const btn = el('button', 'measure-btn', box);
        btn.type = 'button';
        btn.title = 'Measure distance (M)';
        btn.setAttribute('aria-label', 'Measure distance');
        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 17 17 3l4 4L7 21z"/><path d="m7.5 12.5 2 2M10.5 9.5l2 2M13.5 6.5l2 2"/></svg>`;
        btn.onclick = () => { if (measure.active) clearMeasure(); else startMeasure(); };
        measure.button = btn;
        return box;
    },
    onRemove() { measure.button = null; }
}, 'top-right');

/* ============================================================
   GLOBE – stars behind it, the Globe | 2D switch and the spin (as in ShadowFinder Web)
   ============================================================ */
/* A starfield tile for the space behind the globe: seeded, so it is the same on every load */
(() => {
    const S = 600, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    let seed = 20240414;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 260; i++) {
        const x = rnd() * S, y = rnd() * S, big = rnd() < 0.06;
        const r = big ? 0.9 + rnd() * 0.6 : 0.35 + rnd() * 0.45;
        const a = (big ? 0.7 + rnd() * 0.3 : 0.25 + rnd() * 0.45) * 0.82;
        const tint = rnd();
        g.fillStyle = tint < 0.12 ? `rgba(255,220,170,${a})` : tint < 0.24 ? `rgba(180,200,255,${a})` : `rgba(255,255,255,${a})`;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    mapBox.style.setProperty('--stars', `url(${c.toDataURL()})`);
})();

function syncProjectionSwitch() {
    document.querySelectorAll('#projection-switch [data-projection]').forEach(b => {
        const on = !google3d.open && b.dataset.projection === projection;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
        b.disabled = google3d.open;   // Google's map has one shape: a globe
    });
    document.getElementById('basemap-wrap').classList.toggle('map-in-use', !google3d.open);   // the yellow line
    googleUi.wrap.classList.toggle('map-in-use', google3d.open);
    googleUi.button.setAttribute('aria-pressed', String(google3d.open));
    mapBox.classList.toggle('space', projection === 'globe');   // the stars; the spin button shows only here
}

/* ---- HOME VIEW: the whole world, framed for the projection ----
   On the globe: the whole globe in the map with some space around it (as in ShadowFinder Web); in 2D:
   the full map as before (WORLD_VIEW). Used on a fresh start, for a new empty image and after Clear.
   While the map shows this framing (spinning included), a switch of projection frames the world anew
   for the other one, centred as on a fresh start however far the spin has turned it; once the map is
   moved or zoomed by hand, a switch keeps the view as it is. */
let homeFramed = false;

/* The zoom at which the whole globe fits the map with about 40 px to spare, centred on latitude `lat`.
   The globe's radius is 512·2^z / (2π·cos lat) px (MapLibre keeps the scale at the centre as on the
   flat map); seen from the camera, cam px in front of it, its edge appears at cam·tan(asin(R / (cam + R))).
   After ShadowFinder Web, with the field of view of the map panel instead of a fixed one. */
function globeFitZoom(lat = map.getCenter().lat) {
    const box = map.getContainer(), H = box.clientHeight || 600, W = box.clientWidth || 800;
    const target = Math.max(80, Math.min(H - 80, W - 80) / 2);
    const cam = 0.5 * H / Math.tan(mapSettings.fov / 2 * DEG);
    const t = target / cam, k = t / Math.sqrt(1 + t * t);
    const Rg = k * cam / (1 - k);
    const cosLat = Math.cos(Math.min(89, Math.abs(lat)) * DEG);
    return Math.log2(2 * Math.PI * Rg * cosLat / 512);
}

function goHome() {
    const { lat, lng } = WORLD_VIEW.center;
    const zoom = projection === 'globe' ? globeFitZoom(lat) : WORLD_VIEW.zoom;
    map.jumpTo({ center: [lng, lat], zoom, bearing: 0, pitch: 0 }, { frame: true });
    homeFramed = true;
}
/* A move of the map ends the framing and the spin, unless it is the spin itself, the framing, or a
   resize: MapLibre reports a resize (window, splitter, street panel) as a move too. Its 'resize' event
   comes right after 'movestart', in the same task, so the decision waits for a microtask. A resize of
   the framed globe fits it to the new size instead. */
let resizeTick = false;
map.on('resize', () => {
    resizeTick = true;
    queueMicrotask(() => { resizeTick = false; });
    if (homeFramed && projection === 'globe') map.jumpTo({ zoom: globeFitZoom() }, { frame: true });
});
map.on('movestart', (e) => {
    if (e.spin || e.frame) return;
    queueMicrotask(() => {
        if (resizeTick) return;
        homeFramed = false;
        if (spinRaf) stopSpin();
    });
});

/* Switching keeps the view where the user put it; only the untouched world view is framed anew */
function setProjection(type) {
    projection = type === 'mercator' ? 'mercator' : 'globe';
    prefSet(PROJECTION_KEY, projection);
    if (projection !== 'globe') stopSpin();
    syncProjectionSwitch();
    const apply = () => {
        map.setProjection({ type: projection });
        if (homeFramed) goHome();   // the world as on a fresh start, wherever the spin had turned it
    };
    if (mapReady) apply(); else map.once('load', apply);
}
document.querySelectorAll('#projection-switch [data-projection]').forEach(b => {
    b.addEventListener('click', () => { setProjection(b.dataset.projection); b.blur(); });   // Space keeps panning the photo
});

/* ---- SPIN ----
   The globe turns slowly eastward, as the Earth does: seen with north up the surface drifts left to
   right, so the view's centre moves west, along its latitude. Zoomed in, the turn slows with the zoom,
   so the ground crosses the screen about as fast as on the whole globe.
   - Idle: right after loading, on the globe, when nothing was restored, the address does not point
     at a spot (zoom above 3) and the system does not ask for reduced motion. A press, scroll or key on the map, any move of the map
     that is not the spin, or a photo being loaded stops it.
   - "Let it spin" (top left of the map, globe only): from the view as it is; again, or any move, stops it.
   The spin's own moves carry { spin: true }, so the hash, the autosave and Wayback leave them alone. */
const SPIN_DEG_PER_SEC = 2;   // on the whole globe, seen as ShadowFinder Web shows it: one turn in three minutes

/* ShadowFinder Web looks at the globe through a 10° lens, nearly from infinity. TracePoint's field of
   view (37° by default, a slider in the map panel) puts the camera much closer, and the ground in the
   middle of the globe then sweeps across the screen faster at the same turn. This slows the turn by the
   same amount: k is the globe's radius over the camera's distance from its centre, for the framed
   globe, and the middle of the globe moves sqrt((1 + k) / (1 − k)) times as fast as its outline. */
function spinFovFactor() {
    const k = (fov) => {
        const H = map.getContainer().clientHeight || 600, W = map.getContainer().clientWidth || 800;
        const t = Math.max(80, Math.min(H - 80, W - 80) / 2) / (0.5 * H / Math.tan(fov / 2 * DEG));
        return t / Math.sqrt(1 + t * t);
    };
    const speedup = (kk) => Math.sqrt((1 + kk) / (1 - kk));
    return speedup(k(10)) / speedup(k(mapSettings.fov));
}
const SPIN_STOP_EVENTS = ['pointerdown', 'keydown', 'wheel'];
let spinRaf = 0, spinBtn = null, idleSpin = false;
/* A link to a spot holds still. The address always carries the view (see MAP VIEW IN THE URL HASH),
   so a reload of the whole world, zoomed out, still spins. */
const startedWithView = (START_VIEW?.zoom ?? 0) > 3;

const isSpinning = () => !!spinRaf;
function syncSpinButton() {
    if (!spinBtn) return;
    const on = isSpinning();
    spinBtn.classList.toggle('active', on);
    spinBtn.setAttribute('aria-pressed', String(on));
    spinBtn.title = on ? 'Stop the globe' : 'Let it spin: the globe turns like the Earth';
}

/* Idle spin: only a touch of the map itself stops it; its own buttons are left to their click */
function onIdleInput(e) { if (e.target.closest?.('.maplibregl-canvas-container')) stopSpin(); }

function runSpin() {
    let last = performance.now();
    const step = (now) => {
        const dt = Math.min(0.1, (now - last) / 1000);   // no jump after the tab was in the background
        last = now;
        const c = map.getCenter();
        const speed = SPIN_DEG_PER_SEC * spinFovFactor() * Math.min(1, 2 ** (globeFitZoom(c.lat) - map.getZoom()));
        map.jumpTo({ center: [((c.lng - speed * dt + 540) % 360) - 180, c.lat] }, { spin: true });
        spinRaf = requestAnimationFrame(step);
    };
    spinRaf = requestAnimationFrame(step);
    syncSpinButton();
}

function stopSpin() {
    const was = isSpinning();
    cancelAnimationFrame(spinRaf);
    spinRaf = 0;
    idleSpin = false;
    SPIN_STOP_EVENTS.forEach(t => document.removeEventListener(t, onIdleInput, true));
    syncSpinButton();
    if (was) writeViewHash();   // the view where the globe stopped
}

/* fresh: from Start fresh, where a link the page was opened with no longer counts */
function startIdleSpin(fresh = false) {
    if (google3d.open || projection !== 'globe' || (startedWithView && !fresh) || sessionsHaveWork() || isSpinning() ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    SPIN_STOP_EVENTS.forEach(t => document.addEventListener(t, onIdleInput, { capture: true, passive: true }));
    runSpin();
    idleSpin = true;
}

/* Any move that is not the spin itself stops it: a drag, a zoom, the compass, a flight to a pin
   (see HOME VIEW for the handler, which also leaves a resize alone). So does any press on the map or
   on a marker, also of a spin started with the button: a click places a point or measures, a
   right-click opens the menu for a spot, a marker gets dragged, and none of that works on a moving globe. */
document.addEventListener('pointerdown', (e) => {
    if (spinRaf && e.target.closest?.('.maplibregl-canvas-container, .maplibregl-marker')) stopSpin();
}, true);

map.addControl({
    onAdd() {
        const box = el('div', 'maplibregl-ctrl maplibregl-ctrl-group spin-ctrl');
        spinBtn = el('button', 'measure-btn spin-btn', box);
        spinBtn.type = 'button';
        spinBtn.setAttribute('aria-label', 'Let it spin');
        // a globe, and under it an arrow running left to right, the way its surface turns
        spinBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            '<circle cx="12" cy="10.5" r="6"/><ellipse cx="12" cy="10.5" rx="2.6" ry="6"/><path d="M6 10.5h12"/>' +
            '<path d="M4 17.5c4.5 3.2 11.5 3.2 16 0"/><polyline points="16.5 17.8 20 17.5 18.5 20.7"/></svg>';
        spinBtn.onclick = () => {
            if (isSpinning()) stopSpin();
            else if (projection === 'globe') runSpin();
            spinBtn.blur();
        };
        syncSpinButton();
        return box;
    },
    onRemove() { spinBtn = null; }
}, 'top-left');

/* ============================================================
   DIVIDER – drag the handle between two panes to resize them
   After briatlon's paneSplitter.js. The first pane's share is a percentage in a CSS variable on
   `box`, so it scales with the window; each pane keeps `min` pixels. axis 'x': panes side by side,
   'y': one above the other. The share is kept in localStorage under `key`.
   ============================================================ */
function makeSplitter(handle, box, { axis = 'x', cssVar, key, min = 320, start = 50, enabled = () => true }) {
    let pct = start;
    const size  = () => (axis === 'x' ? box.clientWidth : box.clientHeight) || 1;
    const clamp = (p) => {
        const lo = Math.min(50, min / size() * 100);   // a window too small for both minimums splits in half
        return Math.max(lo, Math.min(100 - lo, p));
    };
    // pct is the share that was picked. A small window may show less of it and gives it back when it grows
    function show() {
        const shown = clamp(pct);
        box.style.setProperty(cssVar, `${shown.toFixed(2)}%`);
        handle.setAttribute('aria-valuenow', Math.round(shown));
    }
    function set(p, save) {
        pct = clamp(p);
        show();
        if (save) prefSet(key, pct.toFixed(2));
    }

    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button') || !enabled()) return;
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('dragging');
        document.body.classList.add('pane-resizing');
        if (axis === 'y') document.body.classList.add('pane-resizing-y');
        e.preventDefault();
        handle.focus();
    });
    handle.addEventListener('pointermove', (e) => {
        if (!handle.classList.contains('dragging')) return;
        const r = box.getBoundingClientRect();
        set(axis === 'x' ? (e.clientX - r.left) / r.width * 100 : (e.clientY - r.top) / r.height * 100, false);
    });
    const end = () => {
        if (!handle.classList.contains('dragging')) return;
        handle.classList.remove('dragging');
        document.body.classList.remove('pane-resizing', 'pane-resizing-y');
        set(pct, true);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', (e) => { if (!e.target.closest('button') && enabled()) set(start, true); });
    handle.addEventListener('keydown', (e) => {
        if (e.target !== handle || !enabled()) return;
        const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp', fwd = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== fwd) return;
        e.preventDefault();
        set(clamp(pct) + (e.key === fwd ? 1 : -1) * (e.shiftKey ? 10 : 1), true);
    });
    window.addEventListener('resize', show);   // the pixel minimums follow the window

    const saved = parseFloat(prefGet(key));
    if (Number.isFinite(saved)) pct = Math.max(0, Math.min(100, saved));
    show();
    return { set, get: () => pct };
}

/* Photo | map. The chevron on the handle folds the photo side away; that is not remembered, since the
   logo, the line tools and the drop zone live there and a page loading without them would look broken. */
const appEl = document.getElementById('app');
const btnPaneCollapse = document.getElementById('btn-pane-collapse');
const photoCollapsed = () => appEl.classList.contains('photo-collapsed');

makeSplitter(document.getElementById('pane-splitter'), appEl,
    { cssVar: '--split', key: 'tp-split', enabled: () => !photoCollapsed() });

btnPaneCollapse.addEventListener('click', () => {
    const on = appEl.classList.toggle('photo-collapsed');
    const label = on ? 'Show the photo side' : 'Hide the photo side';
    btnPaneCollapse.title = label;
    btnPaneCollapse.setAttribute('aria-label', label);
    btnPaneCollapse.blur();   // focus stays out of the way of the keyboard shortcuts
});

/* ============================================================
   GOOGLE 3D – Google's photorealistic 3D map, with the user's own key
   Google's engine runs on a page of its own (google/google3d.html) in a frame over the map, so its scripts and the
   looser rules they need stay out of TracePoint. Nothing is loaded from Google before the button is clicked; after that, a reload comes back to it.
   The normal map stays underneath and follows along: the address, autosave, search and keys all work on
   its view. After briatlon's Google 3D view.
   ============================================================ */

/* ---- KEY ---- The key stays in this browser: never exported or autosaved. The key field is briatlon's. */
const GOOGLE_KEY_KEY = 'tp-google-api-key';
let googleKey = prefGet(GOOGLE_KEY_KEY) || '';
const GOOGLE_OPEN_KEY   = 'tp-google-open';        // Google's map was in use: a reload comes back to it
const GOOGLE_KEY_OK_KEY = 'tp-google-key-works';   // Google has shown its map with this key
let googleKeyWorks = prefGet(GOOGLE_KEY_OK_KEY) === '1';

const googleUi = {
    button:  document.getElementById('btn-google-3d'),
    keyBtn:  document.getElementById('btn-google-key'),
    wrap:    document.getElementById('google-key-wrap'),
    menu:    document.getElementById('google-key-menu'),
    form:    document.getElementById('google-key-form'),
    input:   document.getElementById('google-api-key'),
    eye:     document.getElementById('btn-toggle-google-key'),
    status:  document.getElementById('google-key-status'),
    remove:  document.getElementById('btn-google-key-remove'),
    save:    document.getElementById('btn-google-key-save'),
    options: document.getElementById('google-options'),
    detail:   document.getElementById('google-detail'),
    language: document.getElementById('google-language')
};

function setGoogleKeyVisible(visible) {
    const label = visible ? 'Hide API key' : 'Show API key';
    googleUi.input.dataset.masked = String(!visible);
    googleUi.eye.setAttribute('aria-pressed', String(visible));
    googleUi.eye.setAttribute('aria-label', label);
    googleUi.eye.title = label;
}

function updateGoogleKeyUi() {
    googleUi.button.title = googleKey ? 'Google’s photorealistic 3D map' : 'Google’s photorealistic 3D map: needs your own Google Maps API key';
    googleUi.remove.hidden = googleUi.options.hidden = !googleKey;
    const works = !!googleKey && googleKeyWorks;
    googleUi.keyBtn.classList.toggle('key-works', works);
    googleUi.keyBtn.title = works ? 'Google Maps API key: works' : googleKey ? 'Google Maps API key: not confirmed yet' : 'Enter your Google Maps API key';
    googleUi.save.disabled = !googleUi.input.value.trim();
}

function setGoogleKeyWorks(works) {
    googleKeyWorks = works;
    if (works) prefSet(GOOGLE_KEY_OK_KEY, '1'); else prefRemove(GOOGLE_KEY_OK_KEY);
    updateGoogleKeyUi();
}

function closeGoogleKeyMenu() {
    googleUi.menu.style.display = 'none';
    googleUi.keyBtn.setAttribute('aria-expanded', 'false');
    setGoogleKeyVisible(false);
}

function openGoogleKeyMenu(message = '') {
    googleUi.input.value = googleKey;
    googleUi.status.textContent = message;
    updateGoogleKeyUi();
    googleUi.menu.style.display = 'block';
    googleUi.keyBtn.setAttribute('aria-expanded', 'true');
    // On a narrow map side the box moves left, so it stays inside the window
    const room = document.getElementById('map-panel').getBoundingClientRect().right - googleUi.wrap.getBoundingClientRect().left;
    googleUi.menu.style.left = Math.min(0, room - googleUi.menu.offsetWidth - 8) + 'px';
    hideHelp();
    closeBasemapMenu();
    closeGisMenu();
    if (layerMenu) layerMenu.style.display = 'none';
    if (message || !googleKey) googleUi.input.focus();
}

googleUi.keyBtn.onclick = () => {
    if (googleUi.menu.style.display !== 'none') closeGoogleKeyMenu(); else openGoogleKeyMenu();
};
googleUi.eye.onclick = () => setGoogleKeyVisible(googleUi.input.dataset.masked === 'true');
googleUi.input.oninput = () => { googleUi.status.textContent = ''; updateGoogleKeyUi(); };
googleUi.form.onsubmit = (e) => {
    e.preventDefault();
    const key = googleUi.input.value.trim();
    if (!key) return;
    const had3d = google3d.open, forStreet = street.open && street.source === 'google';
    if (key !== googleKey) {
        dropGoogle();   // an open page still runs on the old key
        dropStreetGoogle();
        setGoogleKeyWorks(false);
    }
    googleKey = key;
    prefSet(GOOGLE_KEY_KEY, key);
    if (prefGet(GOOGLE_KEY_KEY) !== key) showToast('The browser blocks storage for this page: the key works until you close it.');
    updateGoogleKeyUi();
    closeGoogleKeyMenu();
    if (had3d || !forStreet) openGoogle();
    if (forStreet) streetAgain();   // the key was asked for by Street View
};
googleUi.remove.onclick = () => {
    dropGoogle();
    dropStreetGoogle();
    prefRemove(GOOGLE_KEY_KEY);
    googleKey = '';
    if (street.open && street.source === 'google') { streetEmpty(STREET_NO_KEY); streetPicksChanged(); }
    setGoogleKeyWorks(false);
    closeGoogleKeyMenu();
    showToast('Google Maps API key removed.', 'success');
};
// On press, not on click: selecting the key with the mouse may end outside the box
document.addEventListener('pointerdown', (e) => { if (!googleUi.wrap.contains(e.target)) closeGoogleKeyMenu(); }, true);
updateGoogleKeyUi();

/* ---- VIEW ---- */
const google3d = {
    open: false,
    frame: null,       // kept when the normal map comes back: reopening is instant and costs no new request
    camera: null,      // where the user moved Google's map, not yet passed on to the normal map
    altitude: 0,       // height of the ground in the middle of the view, metres above sea level
    ground: null,      // the lookup of that height
    synced: '',        // the normal map's view that Google's map already shows
    applying: false,
    timer: null,
    drawFrame: 0,
    resting: new Set()   // the normal map's layers that are switched off meanwhile
};
const GOOGLE_ERRORS = {
    InvalidKeyMapError: 'Google does not know this key. Check that it is complete.',
    ExpiredKeyMapError: 'Google does not accept this key: it has expired, or it is too new (try again in a few minutes).',
    RefererNotAllowedMapError: 'This key does not allow this website. Add it to the key’s website restrictions at Google.',
    ApiNotActivatedMapError: 'The Maps JavaScript API is not switched on for this key.',
    ApiTargetBlockedMapError: 'This key does not allow the Maps JavaScript API.',
    BillingNotEnabledMapError: 'Google asks for a billing account for this key.',
    AuthFailure: 'Google does not accept this key.'
};

/* Zoom and distance for the same scale in the middle of the view. MapLibre's zoom counts 512 px tiles. */
const googleFov = () => Math.max(5, Math.min(80, mapSettings.fov));
function googleScale(lat) {
    const metresPerPixel = 2 * Math.PI * 6378137 * Math.cos(lat * DEG) / 512;   // at zoom 0
    return metresPerPixel * Math.max(1, map.getContainer().clientHeight) / (2 * Math.tan(googleFov() / 2 * DEG));
}

function googleCamera() {
    const v = getMapView();
    return {
        lat: v.center.lat, lng: ((v.center.lng + 540) % 360 + 360) % 360 - 180, altitude: google3d.altitude,
        range: Math.max(20, Math.min(63710000, googleScale(v.center.lat) / 2 ** v.zoom)),
        tilt: v.pitch, heading: ((v.bearing % 360) + 360) % 360, fov: googleFov()
    };
}

function googleViewKey() {
    const v = getMapView();
    return [v.center.lat.toFixed(6), v.center.lng.toFixed(6), v.zoom.toFixed(3), v.bearing.toFixed(2), v.pitch.toFixed(2), googleFov()].join();
}

function googlePost(msg) { google3d.frame?.contentWindow?.postMessage(msg, location.origin); }

/* Google measures heights from sea level: without the height of the ground, its camera would end up inside
   a mountain. Read from one elevation tile (about 30 m per pixel); far out, or without an answer, 0. */
async function groundHeight({ lat, lng }, zoom) {
    if (zoom < 9 || Math.abs(lat) > 85) return 0;
    const n = 2 ** 12, s = Math.sin(lat * DEG);
    const x = (((lng + 180) / 360 % 1) + 1) % 1 * n, y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    try {
        const url = ELEVATION_SOURCES[mapSettings.elevation].source.tiles[0]
            .replace('{z}', 12).replace('{x}', Math.floor(x)).replace('{y}', Math.floor(y));
        const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return 0;
        const img = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        const g = c.getContext('2d');
        g.drawImage(img, -Math.floor(x % 1 * img.width), -Math.floor(y % 1 * img.height));
        const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
        return Math.max(-450, Math.min(9000, r * 256 + gr + b / 256 - 32768));
    } catch (err) { return 0; }
}

function googleLookUpGround() {
    const v = getMapView();
    const look = google3d.ground = groundHeight(v.center, v.zoom).then(h => {
        if (google3d.ground === look) google3d.altitude = h;
    });
    return look;
}

/* The normal map moved by itself (search, keys, another image): Google's map follows */
function googleFollow(e) {
    if (!google3d.open || google3d.applying || e?.spin || googleViewKey() === google3d.synced) return;
    clearTimeout(google3d.timer);
    google3d.camera = null;
    google3d.synced = '';
    googlePost({ type: 'camera', camera: googleCamera() });
    if (e?.type === 'move') return;
    const key = googleViewKey();
    googleLookUpGround().then(() => {
        if (!google3d.open || googleViewKey() !== key || google3d.camera) return;   // moved on meanwhile
        googlePost({ type: 'camera', camera: googleCamera() });
        google3d.synced = key;
    });
}
map.on('move', googleFollow);
map.on('moveend', googleFollow);

/* The user moved Google's map: the normal map follows once it rests, so it does not load tiles for every step */
function googleApply() {
    clearTimeout(google3d.timer);
    const c = google3d.camera;
    if (!c) return;
    google3d.camera = null;
    google3d.altitude = c.altitude;
    google3d.applying = true;
    map.jumpTo({ center: [c.lng, c.lat], zoom: Math.max(0, Math.log2(googleScale(c.lat) / c.range)), bearing: c.heading, pitch: Math.min(c.tilt, map.getMaxPitch()) });
    google3d.applying = false;
    google3d.synced = googleViewKey();
}

/* ---- WORK ---- Everything drawn on the normal map, for Google's map: rays, ellipses, points, the estimated
   and the EXIF position, pins. Sent as a whole; the frame only redraws what changed. */
function googleWork() {
    const items = [];
    const mark = (kind, p, more) => items.push({ kind, lat: p.lat, lng: p.lng, ...more });
    sessions.forEach((s, sIdx) => {
        const active = s === sess(), sel = active ? state.selectedPoint : null, spot = s.mapObjects.intersectionLatLng;
        if (s.mapObjects.ellipseRing) items.push({ kind: 'ellipse', path: s.mapObjects.ellipseRing });
        s.lines.forEach((line, lIdx) => {
            const colour = line.colour || lineColour(lIdx, sIdx), path = rayCoords(line);
            if (path) items.push({ kind: 'ray', path, colour, near: line.points.map(p => p.geo).concat(spot).filter(Boolean).map(p => [p.lng, p.lat]) });
            line.points.forEach((pt, pIdx) => pt.geo && mark('point', pt.geo, {
                line: lIdx, point: pIdx, altitude: pt.geo.altitude, colour, fixed: !active, selected: !!sel && sel.lineIndex === lIdx && sel.pointIndex === pIdx
            }));
        });
        // The boxes with the coordinates are open here if they are open on the normal map
        const box = (marker) => ({ session: sIdx, open: !!marker?.getPopup()?.isOpen() });
        const gps = s.exifGpsMarker?.getLngLat();
        if (gps)  mark('exif', gps, { title: 'EXIF GPS Position', text: fmtCoords(gps.wrap()), ...box(s.exifGpsMarker) });
        if (spot) mark('estimate', spot, { title: 'Estimated Position', text: fmtCoords(new maplibregl.LngLat(spot.lng, spot.lat).wrap()), ...box(s.mapObjects.intersectionMarker) });
    });
    searchPins.forEach((p, i) => mark('pin', p, { text: String(i + 1) }));
    return items;
}
function googleDraw() {
    if (!google3d.open || google3d.drawFrame) return;
    google3d.drawFrame = requestAnimationFrame(() => {   // several changes in a row: drawn once
        google3d.drawFrame = 0;
        if (google3d.open) googlePost({ type: 'work', items: googleWork(), placing: state.mode === 'map-point', picking: streetPicks() });
    });
}
map.on('tp-work', googleDraw);

/* The normal map still keeps the view, but shows and loads nothing while Google's map covers it: its tiles
   and redraws made Google's map stutter. google-on (css) hides its markers. */
function googleRestNormalMap() {
    map.getContainer().classList.toggle('google-on', google3d.open);
    if (!mapReady) return;   // run again from the load handler below
    if (google3d.open) {
        map.getStyle().layers.forEach(({ id }) => {
            if (map.getLayoutProperty(id, 'visibility') === 'none') return;
            map.setLayoutProperty(id, 'visibility', 'none');
            google3d.resting.add(id);
        });
    } else {
        google3d.resting.forEach(id => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible'); });
        google3d.resting.clear();
    }
}
map.on('load', () => { if (google3d.open) googleRestNormalMap(); });

/* ---- OPTIONS ---- in the key box. Google reads detail and language only when its map starts: a change starts
   it again. The choice and the languages are briatlon's. */
const GOOGLE_LANGUAGES = {
    '': 'As in the browser', ar: 'Arabic', 'zh-CN': 'Chinese (China)', 'zh-TW': 'Chinese (Taiwan)', cs: 'Czech', da: 'Danish',
    nl: 'Dutch', en: 'English', fi: 'Finnish', fr: 'French', de: 'German', el: 'Greek', it: 'Italian', ja: 'Japanese', ko: 'Korean',
    no: 'Norwegian', pl: 'Polish', pt: 'Portuguese', ru: 'Russian', es: 'Spanish', sv: 'Swedish', tr: 'Turkish', uk: 'Ukrainian'
};
Object.entries(GOOGLE_LANGUAGES).forEach(([code, name]) => googleUi.language.add(new Option(name, code)));
[[googleUi.detail, 'tp-google-detail'], [googleUi.language, 'tp-google-language']].forEach(([select, pref]) => {
    select.value = prefGet(pref) || '';
    if (select.selectedIndex < 0) select.value = '';
    select.onchange = () => {
        if (select.value) prefSet(pref, select.value); else prefRemove(pref);
        const open = google3d.open;
        dropGoogle();
        if (open) openGoogle();
        if (select === googleUi.language) {
            dropStreetGoogle();
            if (street.open && street.source === 'google') streetAgain();
        }
    };
});

function openGoogle() {
    if (!googleKey) return openGoogleKeyMenu();
    if (google3d.open) return;
    stopSpin();
    clearMeasure();
    closeGisMenu();
    if (layerMenu) layerMenu.style.display = 'none';
    map.stop();
    google3d.open = true;
    prefSet(GOOGLE_OPEN_KEY, '1');
    if (google3d.frame) {
        google3d.frame.hidden = false;
        googleFollow();   // does nothing if the view is still the same
        googleDraw();
        googlePost({ type: 'street', street: googleStreetMark() });
    } else {
        googleLookUpGround();
        google3d.frame = el('iframe', 'google-frame', map.getContainer());
        google3d.frame.title = 'Google Maps 3D';
        google3d.frame.src = 'google/google3d.html';
    }
    googleSync();
}

function closeGoogle() {
    if (!google3d.open) return;
    googleApply();
    google3d.open = false;
    prefRemove(GOOGLE_OPEN_KEY);
    google3d.frame.hidden = true;
    googleSync();
}

/* Throws Google's page away: for another key, or after an error. The next click starts a new one. */
function dropGoogle() {
    closeGoogle();
    google3d.frame?.remove();
    google3d.frame = null;
    google3d.synced = '';
}

function googleSync() {
    syncProjectionSwitch();
    googleRestNormalMap();
    const panelBtn = document.querySelector('#layer-switcher-wrap .layer-burger');
    if (panelBtn) panelBtn.disabled = google3d.open;   // its settings are the normal map's
}

googleUi.button.addEventListener('click', () => {
    if (googleKey) closeGoogleKeyMenu();
    openGoogle();   // back to the normal map: pick one from the basemap list
    googleUi.button.blur();   // Space keeps panning the photo
    if (googleUi.menu.style.display !== 'none') googleUi.input.focus();   // no key yet: the box asks for one
});

/* A press in a frame does not reach this page: open menus close as for a press on the map */
function googlePress(frame) {
    frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    frame.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

window.addEventListener('message', (e) => {
    const { frame } = google3d;
    if (!frame || e.source !== frame.contentWindow || e.origin !== location.origin) return;
    const msg = e.data;
    if (msg.type === 'hello') {
        google3d.ground.then(() => {
            googlePost({ type: 'init', key: googleKey, camera: googleCamera(), items: googleWork(), placing: state.mode === 'map-point', picking: streetPicks(), street: googleStreetMark(), language: googleUi.language.value, memory: +googleUi.detail.value });
            google3d.synced = googleViewKey();
        });
    } else if (msg.type === 'camera' && google3d.open) {
        google3d.camera = msg.camera;
        clearTimeout(google3d.timer);
        google3d.timer = setTimeout(googleApply, 300);
    } else if (msg.type === 'ready') {
        setGoogleKeyWorks(true);
    } else if (msg.type === 'click' && google3d.open) {
        googleApply();   // the view may jump to the new position from here
        if (!placePoint({ lat: msg.lat, lng: msg.lng, ...(finite(msg.altitude) && { altitude: msg.altitude }) })) streetPick({ lat: msg.lat, lng: msg.lng });
    } else if (msg.type === 'point' && google3d.open && state.mode !== 'horizon' && sess().lines[msg.line]?.points[msg.point]) {
        startMapPoint(msg.line, msg.point);   // Google's markers can't be dragged: the next click is the point's new spot
    } else if (msg.type === 'popup' && google3d.open) {
        const s = sessions[msg.session];
        (msg.kind === 'exif' ? s?.exifGpsMarker : s?.mapObjects.intersectionMarker)?.togglePopup();
        googleDraw();
    } else if (msg.type === 'copy' && google3d.open) {
        copyCoords(msg.text);
    } else if (msg.type === 'hover' && google3d.open) {
        const a = frame.getBoundingClientRect(), b = mapBox.getBoundingClientRect();
        Object.assign(placingMouse, { x: msg.x + a.left - b.left, y: msg.y + a.top - b.top, inside: msg.inside });
        updatePlacingTag();
    } else if (msg.type === 'press') {
        googlePress(frame);
    } else if (msg.type === 'release') {
        frame.blur();
        window.focus();
    } else if (msg.type === 'error') {
        const wasOpen = google3d.open;
        dropGoogle();
        if (GOOGLE_ERRORS[msg.code]) setGoogleKeyWorks(false);
        if (!wasOpen) return;
        if (GOOGLE_ERRORS[msg.code]) openGoogleKeyMenu(GOOGLE_ERRORS[msg.code]);
        else showToast(msg.code === 'OverQuotaMapError' ? 'Your Google key has reached its daily limit. It works again tomorrow.'
            : msg.code === 'Crashed' ? 'Google Maps 3D stopped. Click Google Maps 3D to start it again.'
            : msg.code === 'LoadFailed' ? 'Google Maps 3D could not be loaded. Check your connection, or an ad blocker.'
            : `Google Maps 3D could not be loaded (${msg.code}).`);
    }
});

syncProjectionSwitch();

/* ============================================================
   STREET-LEVEL IMAGERY – a panel above the map (button in the map bar)
   Shows the photo nearest to a spot: the map centre, or the place picked with
   right-click → "Street-level imagery here"; the map follows to where the photo was taken.
   A click or the arrow keys walk to the next photo. 360° photos can be looked around in,
   ordinary photos are shown flat; a marker on the map shows where the photo was
   taken and which way the view points.
   Sources: Panoramax (no key), Mapillary (the user's own free token, kept in
   this browser only) and Google Street View (the user's own Google key, see below). Their servers are contacted only while the panel is open;
   the panel always starts closed. Idea: the Street View split in briatlon's build.
   ============================================================ */
const STREET_SOURCE_KEY = 'tp-street-source';
const STREET_TOKEN_KEY  = 'tp-street-token';    // Mapillary token: localStorage only, never exported or autosaved
const STREET_RADII      = [60, 300, 1500];      // metres: the search widens until it finds something
const STREET_FOV        = 75;                   // vertical field of view of the 360° view, degrees
const STREET_STEP       = 40;                   // metres: how far one step of walking may reach

const streetUi = {
    button:   document.getElementById('btn-street'),
    panel:    document.getElementById('street-panel'),
    splitter: document.getElementById('street-splitter'),
    source:   document.getElementById('street-source'),
    token:    document.getElementById('street-token'),
    info:     document.getElementById('street-info'),
    here:     document.getElementById('btn-street-here'),
    hd:       document.getElementById('btn-street-hd'),
    cover:    document.getElementById('btn-street-cover'),
    close:    document.getElementById('btn-street-close'),
    view:     document.getElementById('street-view'),
    canvas:   document.getElementById('street-canvas'),
    flat:     document.getElementById('street-flat'),
    status:   document.getElementById('street-status')
};

function streetSource(name) { return ['mapillary', 'google'].includes(name) ? name : 'panoramax'; }

const street = {
    open:   false,
    source: streetSource(prefGet(STREET_SOURCE_KEY)),
    token:  prefGet(STREET_TOKEN_KEY) || '',
    cover:  prefGet('tp-street-cover') !== '0',   // coverage overlay on the map, on unless switched off
    target: null,     // { lat, lng } last looked up
    item:   null,     // the image on screen
    hd:     false,
    req:    0,        // counts lookups and image loads: an answer to an older one is dropped
    moveReq: 0,       // the same for walking
    marker: null,
    yaw: 0, pitch: 0, fov: STREET_FOV,   // 360° view, degrees; yaw 0 = centre of the image
    zoom: 1, tx: 0, ty: 0                // flat photo
};

/* ---- sources: each turns its API answer into
        { id, lat, lng, heading, date, pano, url, hd, credit, license } ---- */
function httpsUrl(v) {
    if (typeof v !== 'string') return null;
    try { const u = new URL(v); return u.protocol === 'https:' ? u.href : null; } catch (err) { return null; }
}

function streetBbox(p, metres) {
    const dLat = metres / 111320;
    const dLng = metres / (111320 * Math.max(0.01, Math.cos(p.lat * DEG)));
    return [p.lng - dLng, p.lat - dLat, p.lng + dLng, p.lat + dLat].map(v => v.toFixed(6)).join(',');
}

async function streetJson(url, headers = {}) {
    const res = await fetch(url, { headers, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
    return res.json();
}

function panoramaxItem(f) {
    const c = f?.geometry?.coordinates;
    const url = httpsUrl(f?.assets?.sd?.href);
    if (!Array.isArray(c) || !finite(c[0]) || !finite(c[1]) || !url) return null;
    const p = f.properties || {};
    return {
        id: String(f.id), lat: c[1], lng: c[0],
        heading: finite(p['view:azimuth']) ? p['view:azimuth'] : null,
        date:    typeof p.datetime === 'string' ? p.datetime.slice(0, 10) : '',
        pano:    p['pers:interior_orientation']?.field_of_view === 360,
        url, hd: httpsUrl(f.assets?.hd?.href),
        credit:  typeof f.providers?.[0]?.name === 'string' ? f.providers[0].name : '',
        license: typeof p.license === 'string' ? p.license : ''
    };
}

function mapillaryItem(d) {
    const c = d?.computed_geometry?.coordinates || d?.geometry?.coordinates;
    const url = httpsUrl(d?.thumb_2048_url);
    if (!Array.isArray(c) || !finite(c[0]) || !finite(c[1]) || !url) return null;
    const heading = finite(d.computed_compass_angle) ? d.computed_compass_angle : d.compass_angle;
    return {
        id: String(d.id), lat: c[1], lng: c[0],
        heading: finite(heading) ? heading : null,
        date:    finite(d.captured_at) ? new Date(d.captured_at).toISOString().slice(0, 10) : '',
        pano:    d.is_pano === true,
        url, hd: httpsUrl(d.thumb_original_url),
        credit:  typeof d.creator?.username === 'string' ? d.creator.username : '',
        license: 'CC-BY-SA-4.0'
    };
}

const STREET_SOURCES = {
    panoramax: {
        label: 'Panoramax',
        async near(p, metres) {
            const data = await streetJson(`https://api.panoramax.xyz/api/search?bbox=${streetBbox(p, metres)}&limit=100`);
            return (Array.isArray(data.features) ? data.features : []).map(panoramaxItem);
        }
    },
    mapillary: {
        label: 'Mapillary',
        needsToken: true,
        async near(p, metres) {
            const fields = 'id,thumb_2048_url,thumb_original_url,computed_geometry,geometry,computed_compass_angle,compass_angle,is_pano,captured_at,creator';
            const data = await streetJson(
                `https://graph.mapillary.com/images?fields=${fields}&bbox=${streetBbox(p, metres)}&limit=100`,
                { Authorization: 'OAuth ' + street.token });
            return (Array.isArray(data.data) ? data.data : []).map(mapillaryItem);
        }
    },
    google: { label: 'Google Street View' }   // searches and shows by itself, see GOOGLE STREET VIEW below
};

/* ---- 360° view: the equirectangular photo on a full-canvas triangle, one draw per change ---- */
let streetGl = null;   // { gl, uni, tex } once the first 360° photo arrives; false if WebGL is not there

function streetGlInit() {
    if (streetGl !== null) return streetGl;
    const gl = streetUi.canvas.getContext('webgl2') || streetUi.canvas.getContext('webgl');
    if (!gl) return (streetGl = false);
    const shader = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER,
        'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }'));
    // Ray through the pixel, tilted up by `pitch`, turned right by `yaw`, looked up in the photo
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `
        precision highp float;
        uniform sampler2D tex; uniform vec2 res; uniform float yaw, pitch, f;
        void main() {
            vec2 q = (gl_FragCoord.xy * 2.0 - res) / res.y * f;
            vec3 d = normalize(vec3(q, 1.0));
            float cp = cos(pitch), sp = sin(pitch), cy = cos(yaw), sy = sin(yaw);
            d = vec3(d.x, d.y * cp + d.z * sp, d.z * cp - d.y * sp);
            d = vec3(d.x * cy + d.z * sy, d.y, d.z * cy - d.x * sy);
            float u = atan(d.x, d.z) / 6.283185307 + 0.5;
            float v = 0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.141592654;
            gl_FragColor = texture2D(tex, vec2(fract(u), v));
        }`));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return (streetGl = false);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const uni = {};
    ['res', 'yaw', 'pitch', 'f'].forEach(n => { uni[n] = gl.getUniformLocation(prog, n); });
    return (streetGl = { gl, uni, tex });
}

/* The photo as the texture; one wider than the graphics card takes is scaled down first */
function streetGlImage(img) {
    const { gl } = streetGl;
    const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
    let src = img;
    if (img.naturalWidth > max || img.naturalHeight > max) {
        const k = max / Math.max(img.naturalWidth, img.naturalHeight);
        src = document.createElement('canvas');
        src.width  = Math.round(img.naturalWidth * k);
        src.height = Math.round(img.naturalHeight * k);
        src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);   // throws for a photo served without CORS
}

function streetDraw() {
    if (!streetGl || streetUi.canvas.hidden) return;
    const { gl, uni } = streetGl, c = streetUi.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(uni.res, w, h);
    gl.uniform1f(uni.yaw, street.yaw * DEG);
    gl.uniform1f(uni.pitch, street.pitch * DEG);
    gl.uniform1f(uni.f, Math.tan(street.fov * DEG / 2));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function streetFlatTransform() {
    streetUi.flat.style.transform = `translate(${street.tx}px, ${street.ty}px) scale(${street.zoom})`;
}

/* The recorded direction of a photo is that of its middle. Many photos carry no compass value; the
   service then takes the direction of travel, which is wrong for a camera mounted facing another way. */
function streetItemHeading(it) {
    return it && it.heading !== null ? it.heading : null;
}

/* ---- marker: where the photo was taken, the wedge points along the view ---- */
function streetHeading() {
    const it = street.item;
    const base = streetItemHeading(it);
    if (base === null) return null;
    return (((base + (it.pano && !streetUi.canvas.hidden ? street.yaw : 0)) % 360) + 360) % 360;
}

function streetMarkerUpdate() {
    if (google3d.open) googlePost({ type: 'street', street: googleStreetMark() });
    const it = street.item;
    if (!it) { if (street.marker) { street.marker.remove(); street.marker = null; } return; }
    if (!street.marker) {
        const node = el('div', 'street-marker');
        node.innerHTML = `<svg viewBox="-22 -22 44 44"><path d="M0 0 L-11 -19 A22 22 0 0 1 11 -19 Z" fill="#ffdc32" fill-opacity="0.45" stroke="#ffdc32" stroke-width="1"/>
            <circle r="5" fill="#ffdc32" stroke="#111" stroke-width="2"/></svg>`;
        street.marker = new maplibregl.Marker({ element: node, rotationAlignment: 'map', pitchAlignment: 'map' })
            .setLngLat([it.lng, it.lat]).addTo(map);
    }
    const heading = streetHeading();
    street.marker.setLngLat([it.lng, it.lat]).setRotation(heading ?? 0);
    street.marker.getElement().querySelector('path').style.display = heading === null ? 'none' : '';
}

/* The same marker for Google Maps 3D */
function googleStreetMark() {
    const it = street.item;
    return it && { lat: it.lat, lng: it.lng, heading: streetHeading() };
}

/* ---- panel ---- */
function streetStatus(text) { streetUi.status.textContent = text || ''; }

function streetInfo() {
    const it = street.item;
    if (!it) { streetUi.info.textContent = ''; return; }
    const dist = street.target ? Math.round(distanceMetres(street.target, it)) : null;
    streetUi.info.textContent = [
        it.credit && `© ${it.credit}`, it.license, it.date, it.pano ? '360°' : 'photo',
        dist !== null && `${dist} m from the spot`
    ].filter(Boolean).join(' · ');
    streetUi.info.title = `${STREET_SOURCES[street.source].label}: ${streetUi.info.textContent}`;
}

const STREET_COVER_TITLE = streetUi.cover.title;   // Panoramax's
function streetButtons() {
    const it = street.item;
    streetUi.hd.disabled   = !it?.hd || it.hd === it.url;
    streetUi.hd.hidden     = street.source === 'google';
    streetUi.hd.classList.toggle('active', !!it && street.hd);
    streetUi.token.hidden  = street.source !== 'mapillary';
    streetUi.cover.hidden  = street.source === 'mapillary' || (street.source === 'google' && !it);
    streetUi.cover.textContent = street.source === 'google' ? 'Mini map' : 'Coverage';
    streetUi.cover.title = street.source === 'google' ? 'A small map in the picture: blue lines are streets with photos. Click one to go there' : STREET_COVER_TITLE;
    streetUi.cover.classList.toggle('active', street.cover);
}

function streetClearView() {
    streetUi.canvas.hidden = true;
    streetUi.flat.hidden = true;
    streetUi.flat.removeAttribute('src');
    if (streetGoogle.frame) streetGoogle.frame.hidden = true;
}

/* Put an image on screen. compass: keep looking this way (degrees from north) if it is a 360° photo */
function streetShow(item, { hd = false, compass = null, keepView = false } = {}) {
    const req = ++street.req;
    const first = !keepView;
    street.item = item;
    street.hd = hd;
    if (first) {
        street.pitch = 0; street.fov = STREET_FOV; street.zoom = 1; street.tx = 0; street.ty = 0;
        street.yaw = compass !== null && item.heading !== null ? compass - streetItemHeading(item) : 0;
        // The map goes to where this photo was taken, close enough to see the marker's surroundings
        map.easeTo({ center: [item.lng, item.lat], zoom: Math.max(map.getZoom(), 16), duration: 400 });
    }
    streetInfo();
    streetButtons();
    streetStatus(hd ? 'Loading full resolution…' : 'Loading image…');
    const url = hd ? item.hd : item.url;

    const showFlat = () => {
        if (req !== street.req) return;
        streetUi.canvas.hidden = true;
        streetUi.flat.onload  = () => { if (req === street.req) streetStatus(''); };
        streetUi.flat.onerror = () => { if (req === street.req) { streetClearView(); streetStatus('The image could not be loaded.'); } };
        streetUi.flat.referrerPolicy = 'no-referrer';
        streetUi.flat.src = url;
        streetUi.flat.hidden = false;
        streetFlatTransform();
        streetMarkerUpdate();
    };

    if (!item.pano || !streetGlInit()) { showFlat(); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
        if (req !== street.req) return;
        try { streetGlImage(img); } catch (err) { showFlat(); return; }
        streetUi.flat.hidden = true;
        streetUi.flat.removeAttribute('src');
        streetUi.canvas.hidden = false;
        streetStatus('');
        streetDraw();
        streetMarkerUpdate();
    };
    img.onerror = showFlat;   // no CORS on this server: the photo is still shown, unrolled
    img.src = url;
    streetMarkerUpdate();
}

function streetFail(err) {
    street.item = null;
    streetClearView();
    streetInfo(); streetButtons(); streetMarkerUpdate();
    const name = STREET_SOURCES[street.source].label;
    if (street.source === 'mapillary' && err && [400, 401, 403].includes(err.status)) {
        streetStatus('Mapillary did not accept the token. Check it in the field above.');
    } else if (err && err.status >= 500) {
        streetStatus(`${name} has a problem on its side (error ${err.status}). Try again later.`);
    } else {
        streetStatus(`${name} could not be reached.`);
    }
}

/* Find and show the image nearest to p */
async function streetLookAt(p) {
    const src = STREET_SOURCES[street.source];
    const { lat, lng } = new maplibregl.LngLat(p.lng, p.lat).wrap();   // the flat map repeats: 200° there is -160°
    street.target = { lat, lng };
    const req = ++street.req;
    if (street.source === 'google') return streetGoogleLook(req);
    if (src.needsToken && !street.token) {
        street.item = null;
        streetClearView(); streetInfo(); streetButtons(); streetMarkerUpdate();
        streetStatus('Mapillary needs your own (free) client token: paste it into the field above.');
        streetUi.token.focus();
        return;
    }
    streetStatus(`Searching ${src.label}…`);
    try {
        for (const metres of STREET_RADII) {
            const items = (await src.near(street.target, metres)).filter(Boolean);
            if (req !== street.req) return;
            if (!items.length) continue;
            let best = items[0], bestD = Infinity;
            for (const it of items) {
                const d = distanceMetres(street.target, it);
                if (d < bestD) { best = it; bestD = d; }
            }
            streetShow(best);
            return;
        }
        street.item = null;
        streetClearView(); streetInfo(); streetButtons(); streetMarkerUpdate();
        streetStatus(`No ${src.label} imagery within ${STREET_RADII[STREET_RADII.length - 1] / 1000} km of this spot.`);
    } catch (err) {
        if (req === street.req) streetFail(err);
    }
}

/* A short message over the view that goes away by itself */
let streetHintTimer = null;
function streetHint(text) {
    streetStatus(text);
    clearTimeout(streetHintTimer);
    streetHintTimer = setTimeout(() => { if (streetUi.status.textContent === text) streetStatus(''); }, 1600);
}

const angleDiff = (a, b) => ((a - b + 540) % 360) - 180;   // a relative to b, -180…180

/* Walk: go to the nearest image that lies in the compass direction `compass` (degrees) from the one
   on screen. The images around the current one are asked for once and kept with it. A 360° view
   keeps looking the same way; a photo of the same kind, facing the way the view does, is preferred. */
async function streetMove(compass) {
    const from = street.item, src = STREET_SOURCES[street.source];
    if (!from) return;
    if (compass === null) return streetHint('This image has no recorded direction to walk along.');
    if (street.source === 'google') return streetGooglePost({ type: 'walk', heading: compass });
    const move = ++street.moveReq;
    const view = streetHeading();
    try {
        if (!from.around) from.around = src.near(from, STREET_STEP);
        const items = (await from.around).filter(Boolean);
        if (move !== street.moveReq || street.item !== from) return;
        // A real step first (dense sequences have a photo every metre or two), then whatever is there
        let best = null, bestScore = Infinity;
        for (const least of [5, 1]) for (const it of items) {
            if (best && least === 1) break;
            if (it.id === from.id) continue;
            const d = distanceMetres(from, it);
            if (d < least || d > STREET_STEP) continue;
            const off = Math.abs(angleDiff(bearingDeg(from, it), compass));
            if (off > 60) continue;
            let score = d * (1 + (off / 45) ** 2);
            // Stay with the same kind of photo, and with ordinary photos that look the way the view does now
            if (it.pano !== from.pano) score += 15;
            if (!it.pano && view !== null && it.heading !== null) score += Math.abs(angleDiff(streetItemHeading(it), view)) / 180 * 40;
            if (score < bestScore) { best = it; bestScore = score; }
        }
        if (!best) return streetHint('No image in that direction.');
        streetShow(best, { compass: from.pano ? streetHeading() : null });
    } catch (err) {
        from.around = null;
        if (move === street.moveReq) streetHint(`${src.label} could not be reached.`);
    }
}

/* ---- coverage: where Panoramax has photos, drawn on the map while the panel is open ----
   Panoramax's own vector tiles: a coarse grid when zoomed far out, the sequences as lines (360° solid,
   ordinary photos dashed) and, zoomed in close, one dot per photo. A click on a line or dot loads the
   photo there. Source and layers exist only while the panel is open with Panoramax selected and the
   Coverage button on, so the tile server is not contacted otherwise. Mapillary has no overlay here. */
const STREET_COVER_COLOUR = '#3fd0e0';
const STREET_COVER_LAYERS = ['street-cover-grid', 'street-cover-flat', 'street-cover-360', 'street-cover-pics'];

function streetCoverage() {
    if (!mapReady) { map.once('load', streetCoverage); return; }   // opened before the map was ready
    if (!(street.open && street.cover && street.source === 'panoramax')) {
        STREET_COVER_LAYERS.forEach(id => { if (map.getLayer(id)) map.removeLayer(id); });
        if (map.getSource('street-cover')) map.removeSource('street-cover');
        map.getContainer().classList.remove('street-cover-hover');
        return;
    }
    if (map.getSource('street-cover')) return;
    map.addSource('street-cover', {
        type: 'vector', tiles: ['https://api.panoramax.xyz/api/map/{z}/{x}/{y}.mvt'], minzoom: 0, maxzoom: 15,
        attribution: 'Street-level coverage: <a href="https://panoramax.fr" target="_blank" rel="noopener">Panoramax</a>'
    });
    const below = 'ellipse';   // above basemap, hillshade and buildings; below rays, ellipse and measurement
    map.addLayer({
        id: 'street-cover-grid', type: 'circle', source: 'street-cover', 'source-layer': 'grid', maxzoom: 7,
        filter: ['>', ['get', 'coef'], 0],
        paint: {
            'circle-color': STREET_COVER_COLOUR,
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.5, 6, 6],
            'circle-opacity': ['interpolate', ['linear'], ['get', 'coef'], 0, 0.35, 1, 0.95]
        }
    }, below);
    const line = (id, filter, dash) => map.addLayer({
        id, type: 'line', source: 'street-cover', 'source-layer': 'sequences', minzoom: 6, filter,
        layout: { 'line-cap': dash ? 'butt' : 'round', 'line-join': 'round' },
        paint: {
            'line-color': STREET_COVER_COLOUR, 'line-opacity': 0.9,
            'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.5, 14, 3, 18, 5],
            ...(dash ? { 'line-dasharray': dash } : {})
        }
    }, below);
    line('street-cover-flat', ['!=', ['get', 'type'], 'equirectangular'], [2, 1.5]);
    line('street-cover-360',  ['==', ['get', 'type'], 'equirectangular'], null);
    map.addLayer({
        id: 'street-cover-pics', type: 'circle', source: 'street-cover', 'source-layer': 'pictures', minzoom: 15,
        paint: {
            'circle-color': STREET_COVER_COLOUR,
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 3, 19, 7],
            'circle-stroke-color': '#0c0c0c', 'circle-stroke-width': 1,
            'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, 1],
            'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, 1]
        }
    }, below);
}

/* The coverage under a point of the map, a few pixels around it; a photo dot comes before a line.
   Nothing while a map click belongs to a point placement or a measurement. */
function streetCoverageAt(point) {
    if (!map.getLayer('street-cover-pics') || measure.active || state.mode === 'map-point') return null;
    const box = [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]];
    const hits = map.queryRenderedFeatures(box, { layers: STREET_COVER_LAYERS.filter(id => id !== 'street-cover-grid') });
    return hits.find(f => f.layer.id === 'street-cover-pics') || hits[0] || null;
}

/* The mouse reports several times per frame; one look at the coverage per frame is enough */
let coverHoverPoint = null, coverHoverFrame = null;
map.on('mousemove', (e) => {
    if (!street.open || street.source === 'google') return;
    coverHoverPoint = e.point;
    if (coverHoverFrame === null) coverHoverFrame = requestAnimationFrame(() => {
        coverHoverFrame = null;
        map.getContainer().classList.toggle('street-cover-hover', street.open && !!streetCoverageAt(coverHoverPoint));
    });
});

map.on('click', async (e) => {
    if (!street.open || e.used) return;
    if (e.originalEvent?.target?.closest?.('.maplibregl-marker')) return;
    if (street.source === 'google') return streetPick(e.lngLat);
    const hit = streetCoverageAt(e.point);
    if (!hit) return;
    const spot = { lat: e.lngLat.lat, lng: e.lngLat.lng };
    const id = hit.layer.id === 'street-cover-pics' && typeof hit.properties?.id === 'string' ? hit.properties.id : null;
    if (!id) { streetLookAt(spot); return; }
    // A photo dot: exactly that photo
    const req = ++street.req;
    streetStatus('Loading image…');
    try {
        const data = await streetJson(`https://api.panoramax.xyz/api/search?ids=${encodeURIComponent(id)}`);
        if (req !== street.req) return;
        const item = panoramaxItem(data.features?.[0]);
        if (!item) { streetLookAt(spot); return; }
        street.target = { lat: item.lat, lng: item.lng };
        streetShow(item);
    } catch (err) {
        if (req === street.req) streetFail(err);
    }
});

/* ---- GOOGLE STREET VIEW ---- Google's own viewer, on a page of its own in the panel (google/googlestreet.html), with the
   key from the Google key box. Nothing is loaded from Google before it is the source and the panel is open. Google shows
   where it has photos only on its own flat map: that fills the panel until a spot is picked, and is then the mini map
   in the picture. A click on the normal map or on Google Maps 3D picks the spot too. The page is kept when the panel closes: opening it again costs no new request. */
const STREET_NO_KEY = 'Google Street View needs your own Google Maps API key.';
const streetGoogle = { frame: null, look: null, start: null, clickTimer: null };

function streetGooglePost(msg) { streetGoogle.frame?.contentWindow?.postMessage(msg, location.origin); }

function dropStreetGoogle() {
    streetGoogle.frame?.remove();
    streetGoogle.frame = null;
}

/* Nothing to show: an empty panel with a message */
function streetEmpty(text) {
    street.req++;
    street.item = null;
    streetClearView(); streetInfo(); streetButtons(); streetMarkerUpdate();
    streetStatus(text);
}

function streetNeedsKey() {
    streetEmpty(STREET_NO_KEY);
    openGoogleKeyMenu();
}

/* The spot that was picked last, with the source or key chosen now */
function streetAgain() {
    streetPicksChanged();
    if (street.target) streetLookAt(street.target); else streetPrompt();
}

function streetGoogleLook(req) {
    if (!googleKey) return streetNeedsKey();
    streetStatus('Searching Google Street View…');
    streetGoogle.look = { req, ...street.target, facing: map.getBearing(), radius: STREET_RADII[STREET_RADII.length - 1] };
    streetGoogleSend({ type: 'look', look: streetGoogle.look });
}

/* Google's map with the blue lines, where the normal map is. Google counts zoom levels from half the size */
function streetGoogleMap() {
    const { lat, lng } = map.getCenter().wrap();
    streetStatus('Loading Google Street View…');
    streetGoogle.look = null;
    streetGoogle.start = { lat, lng, zoom: map.getZoom() + 1 };
    streetGoogleSend({ type: 'map', start: streetGoogle.start });
}

/* A new page asks for look or start itself, with 'hello' */
function streetGoogleSend(msg) {
    if (streetGoogle.frame) return streetGooglePost(msg);
    const frame = streetGoogle.frame = document.createElement('iframe');
    frame.className = 'street-google';
    frame.title = 'Google Street View';
    frame.hidden = true;
    frame.src = 'google/googlestreet.html';
    streetUi.status.before(frame);
}

/* Does a click on the map pick a spot? */
function streetPicks() { return street.open && street.source === 'google' && !!googleKey; }
function streetPicksChanged() {
    if (street.source === 'google') map.getContainer().classList.toggle('street-cover-hover', streetPicks());
    googleDraw();
}
function streetPick({ lat, lng }) {
    if (!streetPicks() || measure.active || state.mode === 'map-point') return;
    const second = streetGoogle.clickTimer !== null;   // a double-click zooms the map instead
    clearTimeout(streetGoogle.clickTimer);
    streetGoogle.clickTimer = second ? null : setTimeout(() => {
        streetGoogle.clickTimer = null;
        if (streetPicks()) streetLookAt({ lat, lng });
    }, 300);
}

window.addEventListener('message', (e) => {
    const { frame } = streetGoogle;
    if (!frame || e.source !== frame.contentWindow || e.origin !== location.origin) return;
    const msg = e.data, live = street.open && street.source === 'google';
    if (msg.type === 'hello') {
        streetGooglePost({ type: 'init', key: googleKey, language: googleUi.language.value, look: streetGoogle.look, start: streetGoogle.start, miniMap: street.cover });
    } else if (msg.type === 'ready') {
        setGoogleKeyWorks(true);
    } else if (msg.type === 'error') {
        dropStreetGoogle();
        const keyError = GOOGLE_ERRORS[msg.code];
        if (live) streetEmpty(keyError || (msg.code === 'OverQuotaMapError' ? 'Your Google key has reached its daily limit. It works again tomorrow.'
            : msg.code === 'LoadFailed' ? 'Google Street View could not be loaded. Check your connection, or an ad blocker.'
            : `Google Street View could not be loaded (${msg.code}).`));
        // A key that works on Google Maps 3D can lack Street View: only then is the key itself fine
        if (['InvalidKeyMapError', 'ExpiredKeyMapError', 'AuthFailure'].includes(msg.code)) setGoogleKeyWorks(false);
        if (live && keyError && !googleKeyWorks) openGoogleKeyMenu(keyError);
    } else if (!live) {
        return;
    } else if (msg.type === 'view' && msg.req === street.req) {
        street.item = { id: msg.id, lat: msg.lat, lng: msg.lng, heading: msg.heading, date: '', pano: true, url: '', hd: null, credit: '', license: '' };
        if (msg.moved) {
            frame.hidden = false;
            streetStatus('');
            streetInfo();
            streetButtons();
            map.easeTo({ center: [msg.lng, msg.lat], zoom: Math.max(map.getZoom(), 16), duration: 400 });
        }
        streetMarkerUpdate();
    } else if (msg.type === 'none' && msg.req === street.req) {
        streetEmpty(msg.failed ? 'Google Street View could not be reached.'
            : `No Google Street View within ${STREET_RADII[STREET_RADII.length - 1] / 1000} km of this spot.`);
    } else if (msg.type === 'map') {
        frame.hidden = false;
        if (streetUi.status.textContent.startsWith('Loading')) streetStatus('');   // a message about the last spot stays
        streetUi.info.textContent = 'Click a blue line to look around';
    } else if (msg.type === 'pick') {
        streetLookAt({ lat: msg.lat, lng: msg.lng });   // on Google's map
    } else if (msg.type === 'stuck') {
        streetHint('No image in that direction.');
    } else if (msg.type === 'press') {
        googlePress(frame);
        if (!street.item) streetStatus('');   // off Google's map
    } else if (msg.type === 'release') {
        frame.blur();
        window.focus();
        streetUi.view.focus({ preventScroll: true });   // the arrow keys walk
    }
});

/* With the panel open and nothing chosen yet: say how to choose, instead of jumping somewhere */
function streetPrompt() {
    street.target = null;
    if (street.source === 'google') return googleKey ? streetGoogleMap() : streetNeedsKey();
    streetStatus(street.source === 'panoramax' && street.cover
        ? 'Click a line or dot on the map, or use Map centre.'
        : 'Right-click the map and choose Street-level imagery here, or use Map centre.');
}

function setStreetOpen(on, target = null) {
    street.open = on;
    streetUi.panel.hidden = !on;
    streetUi.splitter.hidden = !on;
    streetUi.button.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) {
        if (target) streetLookAt(target);
        else if (!street.item) streetPrompt();
    } else {
        street.req++;          // whatever is still on its way is dropped
        street.item = null;
        streetClearView(); streetInfo(); streetButtons(); streetMarkerUpdate(); streetStatus('');
    }
    streetCoverage();
    streetPicksChanged();
    map.resize();
}

streetUi.source.value = street.source;
streetUi.token.value  = street.token;
streetButtons();

streetUi.button.addEventListener('click', () => { setStreetOpen(!street.open); streetUi.button.blur(); });
streetUi.close.addEventListener('click', () => setStreetOpen(false));
streetUi.here.addEventListener('click', () => streetLookAt(map.getCenter()));
streetUi.cover.addEventListener('click', () => {
    street.cover = !street.cover;
    prefSet('tp-street-cover', street.cover ? '1' : '0');
    streetButtons();
    streetCoverage();
    streetGooglePost({ type: 'miniMap', on: street.cover });
    if (street.open && !street.item && street.source !== 'google') streetPrompt();
});
streetUi.hd.addEventListener('click', () => {
    if (street.item) streetShow(street.item, { hd: !street.hd, keepView: true });
});
streetUi.source.addEventListener('change', () => {
    street.source = streetSource(streetUi.source.value);
    prefSet(STREET_SOURCE_KEY, street.source);
    street.req++;
    street.item = null;
    streetClearView(); streetInfo(); streetMarkerUpdate();
    streetButtons();
    streetCoverage();
    streetAgain();
});
streetUi.token.addEventListener('change', () => {
    street.token = streetUi.token.value.trim();
    if (street.token) prefSet(STREET_TOKEN_KEY, street.token);
    else prefRemove(STREET_TOKEN_KEY);
    if (street.open && street.source === 'mapillary' && street.target) streetLookAt(street.target);
});

/* Mouse: drag looks around (360°) or pans a zoomed flat photo, the wheel zooms, a click walks towards
   the clicked side of the view. Arrow keys, while the view has the focus: up and down walk forwards
   and backwards along the view, left and right step sideways. */
{
    let drag = null;
    const onDown = (e) => {
        if (e.button !== 0) return;
        drag = { x: e.clientX, y: e.clientY, travelled: 0 };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('dragging');
        e.preventDefault();
        streetUi.view.focus({ preventScroll: true });
    };
    const onUp = (e) => {
        const click = drag && drag.travelled < 5 && e.type === 'pointerup';
        drag = null;
        e.currentTarget.classList.remove('dragging');
        if (!click) return;
        // How far left or right of the middle the click was, as an angle
        const r = streetUi.view.getBoundingClientRect();
        const x = (e.clientX - r.left) / Math.max(1, r.width) * 2 - 1;
        const off = e.currentTarget === streetUi.canvas
            ? Math.atan(x * (r.width / Math.max(1, r.height)) * Math.tan(street.fov * DEG / 2)) * RAD
            : x * 30;
        const heading = streetHeading();
        streetMove(heading === null ? null : heading + off);
    };
    const onMove = (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag = { x: e.clientX, y: e.clientY, travelled: drag.travelled + Math.abs(dx) + Math.abs(dy) };
        if (e.currentTarget === streetUi.canvas) {
            const perPx = street.fov / Math.max(1, streetUi.canvas.clientHeight);   // degrees per pixel
            street.yaw   = (street.yaw - dx * perPx) % 360;
            street.pitch = Math.max(-89, Math.min(89, street.pitch + dy * perPx));
            streetDraw();
            streetMarkerUpdate();
        } else if (street.zoom > 1) {
            const maxX = streetUi.view.clientWidth * (street.zoom - 1) / 2, maxY = streetUi.view.clientHeight * (street.zoom - 1) / 2;
            street.tx = Math.max(-maxX, Math.min(maxX, street.tx + dx));
            street.ty = Math.max(-maxY, Math.min(maxY, street.ty + dy));
            streetFlatTransform();
        }
    };
    const onWheel = (e) => {
        e.preventDefault();
        const k = Math.exp(e.deltaY * 0.0015);
        if (e.currentTarget === streetUi.canvas) {
            street.fov = Math.max(15, Math.min(110, street.fov * k));
            streetDraw();
        } else {
            street.zoom = Math.max(1, Math.min(8, street.zoom / k));
            const maxX = streetUi.view.clientWidth * (street.zoom - 1) / 2, maxY = streetUi.view.clientHeight * (street.zoom - 1) / 2;
            street.tx = Math.max(-maxX, Math.min(maxX, street.tx));
            street.ty = Math.max(-maxY, Math.min(maxY, street.ty));
            streetFlatTransform();
        }
    };
    [streetUi.canvas, streetUi.flat].forEach(node => {
        node.addEventListener('pointerdown', onDown);
        node.addEventListener('pointermove', onMove);
        node.addEventListener('pointerup', onUp);
        node.addEventListener('pointercancel', onUp);
        node.addEventListener('wheel', onWheel, { passive: false });
    });
    const KEY_TURN = { ArrowUp: 0, ArrowRight: 90, ArrowDown: 180, ArrowLeft: -90 };
    streetUi.view.addEventListener('keydown', (e) => {
        if (!(e.key in KEY_TURN) || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const heading = streetHeading();
        streetMove(heading === null ? null : heading + KEY_TURN[e.key]);
    });
    new ResizeObserver(streetDraw).observe(streetUi.view);
}

makeSplitter(streetUi.splitter, document.getElementById('map-stack'),
    { axis: 'y', cssVar: '--street', key: 'tp-street-split', min: 120, start: 45 });

/* ============================================================
   START – bring back the autosaved work, if any
   ============================================================ */
renderSessionMenu();   // the image tabs are there from the start
updateAdjustUI();      // tools greyed out until a photo is loaded
showKeyLayout();       // help card keys, guide and tooltips of the saved key layout
/* Nothing restored and the address points at no spot: the world, framed for the projection, and the
   globe starts to spin */
autosaveRestore().then(() => {
    if (!startedWithView && !sessionsHaveWork()) goHome();
    if (googleKey && prefGet(GOOGLE_OPEN_KEY)) openGoogle();
    startIdleSpin();
});
