/* ============================================================
   GOOGLE 3D – the page inside the frame (google3d.html)
   Loads Google's 3D map with the user's key and swaps messages with TracePoint (GOOGLE 3D in script.js):
   in:  { type: 'init', key, camera, items, language, memory }, { type: 'camera', camera }, { type: 'work', items }
   out: { type: 'hello' }, { type: 'camera', camera }, { type: 'ready' }, { type: 'press' }, { type: 'release' }, { type: 'error', code }
   camera = { lat, lng, altitude, range, tilt, heading, fov }: the point in the middle of the view, its height
   above sea level and the distance to it, in metres; angles in degrees.
   language = '' for the browser's; memory = what the map may use in MB, 0 for Google's choice.
   items = everything to draw, see googleWork() in script.js.
   Loading, the camera, the mouse gestures and the rays along the ground build on briatlon's Google 3D view.
   ============================================================ */
(() => {
    const note = document.getElementById('note');
    const post = (msg) => parent.postMessage(msg, location.origin);
    let map3d = null, lib = null, camera = null, items = [], started = false, failed = false;

    function fail(code) {
        if (failed) return;
        failed = true;
        post({ type: 'error', code });
    }

    /* Google reports a rejected key or a used-up limit for the 3D map only on the console (checked 2026-12:
       gm_authFailure and gmp-error stay silent, and it can take half a minute) */
    const consoleError = console.error;
    console.error = (...args) => {
        consoleError.apply(console, args);
        const m = /Google Maps JavaScript API error: (\w+)/.exec(args.map(String).join(' '));
        if (m) fail(m[1]);
    };
    window.gm_authFailure = () => fail('AuthFailure');

    // Google's renderer can crash; TracePoint then throws this page away and can open a new one
    const onCrash = (err) => {
        if (/map3d.*wasm|memory access out of bounds|table index is out of bounds/i.test(String(err?.stack || err?.message || err))) fail('Crashed');
    };
    window.addEventListener('error', (e) => onCrash(e.error));
    window.addEventListener('unhandledrejection', (e) => onCrash(e.reason));

    function loadGoogle(key, language) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const timer = setTimeout(reject, 30000);
            window.googleReady = () => { clearTimeout(timer); resolve(); };
            script.onerror = reject;
            script.src = 'https://maps.googleapis.com/maps/api/js?' +
                new URLSearchParams({ key, v: 'weekly', loading: 'async', callback: 'googleReady', ...(language && { language }) });
            document.head.append(script);
        });
    }

    async function start({ key, language, memory }) {
        started = true;
        const slow = setTimeout(() => { note.textContent = 'Still loading. If Google does not accept the key, it can take half a minute to say so.'; }, 12000);
        try {
            await loadGoogle(key, language);
            lib = await google.maps.importLibrary('maps3d');
            map3d = new lib.Map3DElement({
                ...toGoogle(camera), mode: 'HYBRID', gestureHandling: 'GREEDY',   // a map in a frame would want Ctrl for the wheel
                description: 'Google Maps 3D',
                ...(memory && { maxMemoryMegabytes: memory, qualityMode: memory > 512 ? 'FIDELITY' : 'PERFORMANCE' })   // read only once, here
            });
        } catch (err) {
            return fail('LoadFailed');
        }
        map3d.addEventListener('gmp-error', () => fail('LoadFailed'));
        map3d.addEventListener('gmp-steadychange', (e) => {
            if (!e.isSteady) return;
            clearTimeout(slow);
            if (!note.hidden) post({ type: 'ready' });
            note.hidden = true;
        });
        ['center', 'range', 'tilt', 'heading'].forEach(n => map3d.addEventListener(`gmp-${n}change`, scheduleReport));
        map3d.addEventListener('gmp-click', (e) => e.preventDefault());   // no place cards: they move the camera
        document.body.append(map3d);
        draw();
    }

    /* ---- CAMERA ---- */
    const toGoogle = (c) => ({
        center: { lat: c.lat, lng: c.lng, altitude: c.altitude },
        range: c.range, tilt: c.tilt, heading: c.heading, fov: c.fov
    });

    function setCamera(c) {
        camera = c;
        if (map3d) Object.assign(map3d, toGoogle(c));
    }

    /* Reports where the user moved the map, once per frame; what TracePoint set itself is not sent back */
    let reportFrame = 0;
    function scheduleReport() {
        if (!reportFrame) reportFrame = requestAnimationFrame(report);
    }
    function report() {
        reportFrame = 0;
        const { center, range, tilt, heading } = map3d;
        if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !(range > 0)) return;
        const now = { lat: center.lat, lng: center.lng, altitude: center.altitude || 0, range, tilt: tilt || 0, heading: (((heading || 0) % 360) + 360) % 360, fov: camera.fov };
        const turned = Math.abs(now.heading - camera.heading) % 360;
        if (Math.abs(now.lat - camera.lat) < 1e-7 && Math.abs(now.lng - camera.lng) < 1e-7 && Math.abs(now.altitude - camera.altitude) < 0.1 &&
            Math.abs(now.range / camera.range - 1) < 1e-4 && Math.abs(now.tilt - camera.tilt) < 0.01 && Math.min(turned, 360 - turned) < 0.01) return;
        camera = now;
        post({ type: 'camera', camera });
    }

    /* ---- WORK ---- */
    const drawn = new Map();   // item as text → its element on the map
    const at = ([lng, lat], altitude = 0) => ({ lat, lng: ((lng + 540) % 360 + 360) % 360 - 180, altitude });

    /* A ray 2 m above the ground with a point every 100 m, so it follows hills and valleys between its ends */
    function groundPath(path) {
        const metres = path.slice(1).map(([lng, lat], i) => Math.hypot(lat - path[i][1], (lng - path[i][0]) * Math.cos(lat * Math.PI / 180)) * 111320);
        const step = Math.max(100, metres.reduce((a, b) => a + b, 0) / 2000);
        const out = [at(path[0], 2)];
        metres.forEach((m, i) => {
            const [a, b] = [path[i], path[i + 1]], n = Math.max(1, Math.ceil(m / step));
            for (let k = 1; k <= n; k++) out.push(at([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], 2));
        });
        return out;
    }

    function build(item) {
        if (item.kind === 'ray') return new lib.Polyline3DElement({
            path: groundPath(item.path), altitudeMode: 'RELATIVE_TO_GROUND', geodesic: true, drawsOccludedSegments: true,
            strokeColor: item.colour, strokeWidth: 4, outerColor: '#111', outerWidth: 0.4
        });
        if (item.kind === 'ellipse') return new lib.Polygon3DElement({
            path: item.path.map(p => at(p)), altitudeMode: 'CLAMP_TO_GROUND', geodesic: true, drawsOccludedSegments: true,
            strokeColor: '#ffdc32', strokeWidth: 2, fillColor: '#ffdc3226'
        });
        // Own dots instead of Google's pins: centred on the spot, as on the normal map
        const marker = new lib.MarkerElement({
            position: at([item.lng, item.lat]), altitudeMode: 'CLAMP_TO_GROUND', anchorLeft: '-50%', anchorTop: '-50%'
        });
        const dot = document.createElement('div');
        dot.className = `mark ${item.kind}${item.selected ? ' selected' : ''}${item.fixed ? ' fixed' : ''}`;
        if (item.colour) dot.style.color = item.colour;
        if (item.kind === 'pin') dot.textContent = item.text;
        if (item.title) {
            const label = document.createElement('div');
            const title = document.createElement('b');
            label.className = 'mark-label';
            title.textContent = item.title;
            label.append(title, item.text);
            dot.append(label);
        }
        marker.append(dot);
        return marker;
    }

    /* Only what changed is drawn again */
    function draw() {
        if (!map3d) return;
        const now = new Set(items.map(item => JSON.stringify(item)));
        drawn.forEach((element, id) => { if (!now.has(id)) { element.remove(); drawn.delete(id); } });
        now.forEach(id => {
            if (drawn.has(id)) return;
            const element = build(JSON.parse(id));
            map3d.append(element);
            drawn.set(id, element);
        });
    }

    /* ---- MOUSE ----
       Right-drag and Ctrl+drag turn and tilt, as on TracePoint's own map (0.4° and 0.5° per pixel) */
    let drag = null;
    const take = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener('pointerdown', (e) => {
        post({ type: 'press' });   // closes open menus
        if (!map3d || e.pointerType === 'touch' || !(e.button === 2 || (e.button === 0 && e.ctrlKey))) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, heading: map3d.heading || 0, tilt: map3d.tilt || 0 };
        document.documentElement.setPointerCapture(e.pointerId);   // keeps going outside the frame
        take(e);
    }, true);
    window.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        map3d.heading = (((drag.heading + (e.clientX - drag.x) * 0.4) % 360) + 360) % 360;
        map3d.tilt = Math.max(0, Math.min(90, drag.tilt - (e.clientY - drag.y) * 0.5));
        take(e);
    }, true);
    const endDrag = (e) => {
        if (drag && e.pointerId === drag.id) { drag = null; take(e); }
        post({ type: 'release' });   // the keyboard goes back to TracePoint: its keys and Ctrl+V keep working
    };
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    window.addEventListener('contextmenu', (e) => e.preventDefault(), true);

    window.addEventListener('message', (e) => {
        if (e.source !== parent || e.origin !== location.origin) return;
        if (e.data.type === 'init' && !started) { camera = e.data.camera; items = e.data.items; start(e.data); }
        if (e.data.type === 'camera') setCamera(e.data.camera);
        if (e.data.type === 'work') { items = e.data.items; draw(); }
    });
    if (parent !== window) post({ type: 'hello' });
})();
