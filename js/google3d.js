/* ============================================================
   GOOGLE 3D – the page inside the frame (google3d.html)
   Loads Google's 3D map with the user's key and swaps messages with TracePoint (GOOGLE 3D in script.js):
   in:  { type: 'init', key, camera }, { type: 'camera', camera }
   out: { type: 'hello' }, { type: 'camera', camera }, { type: 'press' }, { type: 'release' }, { type: 'error', code }
   camera = { lat, lng, altitude, range, tilt, heading, fov }: the point in the middle of the view, its height
   above sea level and the distance to it, in metres; angles in degrees.
   Loading, the camera and the mouse gestures build on briatlon's Google 3D view.
   ============================================================ */
(() => {
    const note = document.getElementById('note');
    const post = (msg) => parent.postMessage(msg, location.origin);
    let map3d = null, camera = null, started = false, failed = false;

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

    function loadGoogle(key) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const timer = setTimeout(reject, 30000);
            window.googleReady = () => { clearTimeout(timer); resolve(); };
            script.onerror = reject;
            script.src = 'https://maps.googleapis.com/maps/api/js?' +
                new URLSearchParams({ key, v: 'weekly', loading: 'async', callback: 'googleReady' });
            document.head.append(script);
        });
    }

    async function start(key) {
        started = true;
        const slow = setTimeout(() => { note.textContent = 'Still loading. If Google does not accept the key, it can take half a minute to say so.'; }, 12000);
        try {
            await loadGoogle(key);
            const { Map3DElement } = await google.maps.importLibrary('maps3d');
            map3d = new Map3DElement({
                ...toGoogle(camera), mode: 'HYBRID', gestureHandling: 'GREEDY',   // a map in a frame would want Ctrl for the wheel
                description: 'Google Maps 3D'
            });
        } catch (err) {
            return fail('LoadFailed');
        }
        map3d.addEventListener('gmp-error', () => fail('LoadFailed'));
        map3d.addEventListener('gmp-steadychange', (e) => {
            if (!e.isSteady) return;
            clearTimeout(slow);
            note.hidden = true;
        });
        ['center', 'range', 'tilt', 'heading'].forEach(n => map3d.addEventListener(`gmp-${n}change`, scheduleReport));
        map3d.addEventListener('gmp-click', (e) => e.preventDefault());   // no place cards: they move the camera
        document.body.append(map3d);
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
        if (e.data.type === 'init' && !started) { camera = e.data.camera; start(e.data.key); }
        if (e.data.type === 'camera') setCamera(e.data.camera);
    });
    if (parent !== window) post({ type: 'hello' });
})();
