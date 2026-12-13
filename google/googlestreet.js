/* ============================================================
   GOOGLE STREET VIEW – the page inside the street-level panel (googlestreet.html)
   Shows Google's own viewer with the user's key and swaps messages with TracePoint (GOOGLE STREET VIEW in script.js):
   in:  { type: 'init', key, language, look, start, miniMap }, { type: 'look', look }, { type: 'map', start }, { type: 'walk', heading },
        { type: 'miniMap', on }
   out: { type: 'hello' }, { type: 'view', req, id, lat, lng, heading, moved }, { type: 'none', req, failed },
        { type: 'map' }, { type: 'pick', lat, lng }, { type: 'stuck' }, { type: 'ready' }, { type: 'press' }, { type: 'release' }, { type: 'error', code }
   look = { req, lat, lng, facing, radius }: show the panorama nearest to this spot, at most radius metres away;
   req comes back with every answer, so TracePoint can drop the late ones. facing = which way to look if
   the panorama is right at the spot; otherwise the view turns towards the spot.
   view = where the user stands and looks; moved = it is another panorama than before.
   map = Google's map with the streets that have photos fills the page, around start = { lat, lng, zoom }: with no look
   yet, and after 'none'. miniMap = keep it in the corner of the picture; pick = a click on it.
   ============================================================ */
(() => {
    const post = (msg) => parent.postMessage(msg, location.origin);
    const RAD = Math.PI / 180;
    let lib = null, service = null, pano = null, look = null, miniMap = false, wide = null, started = false, failed = false;
    let shown = '';         // id of the panorama TracePoint knows about
    let arriving = false;   // Google has the new panorama's id, but not its position yet

    function fail(code) {
        if (failed) return;
        failed = true;
        post({ type: 'error', code });
    }
    googleLoader.onError = fail;

    async function start({ key, language }) {
        started = true;
        try {
            await googleLoader.load(key, language);
            lib = await google.maps.importLibrary('streetView');
        } catch (err) {
            return fail('LoadFailed');
        }
        service = new lib.StreetViewService();
        if (look) find(); else openMap(wide);
    }

    /* Google's own photos come first: the street goes on from them. Pictures by others are often a single one, and
       Google's default search prefers them even to its own nearby. They are taken if they are clearly closer;
       anything else, such as the inside of a shop, only if there is nothing outdoors. */
    const OWN_BONUS = 50;   // metres
    async function find() {
        const spot = look, { req, lat, lng, radius } = spot;
        const { StreetViewSource, StreetViewPreference } = lib;
        let broken = false;
        const nearest = async (source) => {
            try {
                const { data } = await service.getPanorama({ location: { lat, lng }, radius, preference: StreetViewPreference.NEAREST, sources: [source] });
                const at = data.location.latLng.toJSON();
                return { id: data.location.pano, at, far: Math.hypot(...offset(spot, at)) };
            } catch (err) {
                if (err?.code !== 'ZERO_RESULTS') broken = true;
                return null;
            }
        };
        const [own, other] = await Promise.all([nearest(StreetViewSource.GOOGLE), nearest(StreetViewSource.OUTDOOR)]);
        let best = own && (!other || own.far <= other.far + OWN_BONUS) ? own : other;
        if (!best && !broken && look === spot) best = await nearest(StreetViewSource.DEFAULT);
        if (look !== spot) return;   // another spot was picked meanwhile
        if (best) return show(best.id, best.at);
        post({ type: 'none', req, failed: broken });
        openMap({ lat, lng, zoom: wide && mini ? mini.getZoom() : 16 });
    }
    /* From a panorama to the spot that was picked, in metres north and east */
    const offset = (spot, at) => [(spot.lat - at.lat) * 111320, (spot.lng - at.lng) * 111320 * Math.cos(at.lat * RAD)];

    function show(id, at) {
        const [north, east] = offset(look, at);
        const heading = Math.hypot(north, east) > 3 ? Math.atan2(east, north) / RAD : look.facing;
        shown = id;
        arriving = false;
        const view = { pano: id, pov: { heading, pitch: 0 }, zoom: 1 };
        if (pano) pano.setOptions(view);
        else {
            pano = new lib.StreetViewPanorama(document.getElementById('street'), {
                ...view, fullscreenControl: false, motionTracking: false, motionTrackingControl: false, imageDateControl: true,
                keyboardShortcuts: false   // TracePoint keeps the keyboard and sends the arrow keys as 'walk'
            });
            pano.addListener('pano_changed', () => { arriving = pano.getPano() !== shown; });
            pano.addListener('position_changed', () => { arriving = false; scheduleReport(); });
            pano.addListener('pov_changed', scheduleReport);
            pano.addListener('status_changed', () => {
                if (pano.getStatus() !== 'OK') return;
                arriving = false;
                scheduleReport();
                provenSoon();
            });
        }
        post({ type: 'view', req: look.req, id, ...at, heading: turn(heading), moved: true });
        here = { at, heading };
        const shrinks = !!wide;
        wide = null;
        drawMap(true, shrinks);
    }

    /* Tells TracePoint where the user went and looks, once per frame */
    let reportFrame = 0, readyTimer = 0;
    /* Google showed something; a rejected key is reported some seconds later */
    function provenSoon() {
        if (!readyTimer) readyTimer = setTimeout(() => { if (!failed) post({ type: 'ready' }); }, 10000);
    }
    const turn = (h) => ((h % 360) + 360) % 360;
    function scheduleReport() {
        if (!reportFrame) reportFrame = requestAnimationFrame(report);
    }
    function report() {
        reportFrame = 0;
        const at = pano.getPosition(), id = pano.getPano();
        if (!at || arriving || wide || !look) return;
        const moved = id !== shown;
        shown = id;
        post({ type: 'view', req: look.req, id, ...at.toJSON(), heading: turn(pano.getPov().heading), moved });
        here = { at: at.toJSON(), heading: pano.getPov().heading };
        drawMap(moved);
    }

    /* ---- MAP ---- Google shows the streets with photos (blue lines) only on its own flat map. It fills the page until
       there is a picture (wide) and is then the mini map in the corner. It is made when it is first shown: opened
       at a spot and with the mini map off, it costs no request. */
    const miniBox = document.getElementById('mini');
    let mini = null, miniMark = null, making = false, here = null;
    const FAR_ZOOM = 11;   // below this a click is kilometres wide: it goes closer instead of picking
    function openMap(start) {
        look = null;
        wide = start;
        drawMap(true, true);
    }
    /* moved: go to the place that is shown; resized: the map changes between filling the page and the corner */
    async function drawMap(moved, resized) {
        layOut();
        if (miniBox.hidden || making) return;
        if (!mini) {
            making = true;
            let maps;
            try { maps = await google.maps.importLibrary('maps'); } catch (err) {
                if (wide) fail('LoadFailed');
                return;   // Street View works without it
            }
            making = false;
            layOut();     // a spot may have been picked meanwhile
            mini = new maps.Map(miniBox, {
                ...place(), disableDefaultUI: true, clickableIcons: false, keyboardShortcuts: false,
                gestureHandling: 'greedy', disableDoubleClickZoom: true, draggableCursor: 'pointer'
            });
            new lib.StreetViewCoverageLayer().setMap(mini);
            mini.addListener('click', (e) => {
                if (mini.getZoom() >= FAR_ZOOM) return post({ type: 'pick', ...e.latLng.toJSON() });
                mini.setCenter(e.latLng);
                mini.setZoom(mini.getZoom() + 3);
            });
            mini.addListener('tilesloaded', provenSoon);
            miniMark = makeMark(maps);
            miniMark.setMap(mini);
        } else if (resized) mini.setOptions(place());
        else if (moved) mini.panTo(here.at);
        miniMark.draw();
        if (wide) post({ type: 'map' });
    }
    function layOut() {
        document.body.classList.toggle('wide', !!wide);
        miniBox.hidden = !wide && !miniMap;
    }
    const place = () => wide ? { center: { lat: wide.lat, lng: wide.lng }, zoom: wide.zoom } : { center: here.at, zoom: 16 };
    /* The same marker as on TracePoint's map: the wedge points along the view */
    function makeMark({ OverlayView }) {
        const mark = new OverlayView(), node = document.createElement('div');
        node.className = 'street-mark';
        node.innerHTML = '<svg viewBox="-22 -22 44 44"><path d="M0 0 L-11 -19 A22 22 0 0 1 11 -19 Z" fill="#ffb400" fill-opacity="0.6" stroke="#111"/>' +
            '<circle r="5" fill="#ffdc32" stroke="#111" stroke-width="2"/></svg>';
        mark.onAdd = () => mark.getPanes().overlayLayer.append(node);
        mark.onRemove = () => node.remove();
        mark.draw = () => {
            const spot = here && mark.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(here.at));
            if (spot) node.style.cssText = `position: absolute; left: ${spot.x - 22}px; top: ${spot.y - 22}px; transform: rotate(${here.heading}deg)`;
        };
        return mark;
    }

    /* One step along the street, if it goes on roughly that way */
    function walk(heading) {
        let best = null, bestOff = 60;
        (pano?.getLinks() || []).forEach(link => {
            const off = Math.abs(turn(link.heading - heading + 180) - 180);
            if (link.pano && off < bestOff) { best = link; bestOff = off; }
        });
        if (best) pano.setPano(best.pano); else post({ type: 'stuck' });
    }

    window.addEventListener('pointerdown', () => post({ type: 'press' }), true);       // closes open menus
    window.addEventListener('pointerup', () => post({ type: 'release' }), true);       // the keyboard goes back to TracePoint
    window.addEventListener('resize', () => { if (pano) google.maps.event.trigger(pano, 'resize'); });

    window.addEventListener('message', (e) => {
        if (e.source !== parent || e.origin !== location.origin) return;
        if (e.data.type === 'init' && !started) { look = e.data.look; wide = look ? null : e.data.start; miniMap = e.data.miniMap; start(e.data); }
        if (e.data.type === 'look') { look = e.data.look; if (service) find(); }
        if (e.data.type === 'map') { look = null; wide = e.data.start; if (service) openMap(wide); }
        if (e.data.type === 'walk') walk(e.data.heading);
        if (e.data.type === 'miniMap') {
            miniMap = e.data.on;
            if (here && !wide) drawMap(true);
        }
    });
    if (parent !== window) post({ type: 'hello' });
})();
