/* ============================================================
   GOOGLE 3D – the page inside the frame (google3d.html)
   Loads Google's 3D map with the user's key and swaps messages with TracePoint (GOOGLE 3D in script.js):
   in:  { type: 'init', key, camera, items, placing, picking, street, language, memory }, { type: 'camera', camera },
        { type: 'work', items, placing, picking }, { type: 'street', street }
   out: { type: 'hello' }, { type: 'camera', camera }, { type: 'ready' }, { type: 'click', lat, lng, altitude },
        { type: 'point', line, point }, { type: 'hover', x, y, inside }, { type: 'popup', kind, session }, { type: 'copy', text }, { type: 'press' }, { type: 'release' }, { type: 'error', code }
   camera = { lat, lng, altitude, range, tilt, heading, fov }: the point in the middle of the view, its height
   above sea level and the distance to it, in metres; angles in degrees.
   placing = the next click places a point; picking = a click picks a spot for Street View; click = where the map was hit, roofs included; point = a point's
   marker was clicked; hover = the mouse while a point waits for its click.
   street = { lat, lng, heading } of the street-level photo on screen, heading null if unknown; or null.
   language = '' for the browser's; memory = what the map may use in MB, 0 for Google's choice.
   items = everything to draw, see googleWork() in script.js.
   Loading, the camera, the mouse gestures and the rays along the ground build on briatlon's Google 3D view.
   ============================================================ */
(() => {
    const note = document.getElementById('note');
    const post = (msg) => parent.postMessage(msg, location.origin);
    let map3d = null, lib = null, camera = null, items = [], placing = false, picking = false, street = null, started = false, failed = false;

    function fail(code) {
        if (failed) return;
        failed = true;
        post({ type: 'error', code });
    }

    googleLoader.onError = fail;

    // Google's renderer can crash; TracePoint then throws this page away and can open a new one
    const onCrash = (err) => {
        if (/map3d.*wasm|memory access out of bounds|table index is out of bounds/i.test(String(err?.stack || err?.message || err))) fail('Crashed');
    };
    window.addEventListener('error', (e) => onCrash(e.error));
    window.addEventListener('unhandledrejection', (e) => onCrash(e.reason));

    async function start({ key, language, memory }) {
        started = true;
        const slow = setTimeout(() => { note.textContent = 'Still loading. If Google does not accept the key, it can take half a minute to say so.'; }, 12000);
        try {
            await googleLoader.load(key, language);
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
        map3d.addEventListener('gmp-click', (e) => {
            e.preventDefault();   // no place cards: they move the camera
            const p = e.position;
            if (!(placing || picking) || !p || performance.now() < quietUntil) return;
            post({ type: 'click', lat: p.lat, lng: p.lng, altitude: p.altitude });
        });
        document.body.append(map3d);
        draw();
        drawStreet();
    }

    /* ---- CAMERA ---- */
    const toGoogle = (c) => ({
        center: { lat: c.lat, lng: c.lng, altitude: c.altitude },
        range: c.range, tilt: c.tilt, heading: c.heading, fov: c.fov
    });

    function setCamera(c) {
        camera = c;
        if (map3d) Object.assign(map3d, toGoogle(c));
        turnStreet();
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
        turnStreet();
        post({ type: 'camera', camera });
    }

    /* ---- WORK ---- */
    const drawn = new Map();   // item as text → its element on the map
    const at = ([lng, lat], altitude = 0) => ({ lat, lng: ((lng + 540) % 360 + 360) % 360 - 180, altitude });

    /* A ray 2 m above the ground, so it follows hills and valleys. Google has to fit every point of it to its
       terrain, so they are dense only where it matters: every 100 m around the placed points and the estimated
       position, farther apart with the distance from them (4 % of it). */
    const metresBetween = (a, b) => Math.hypot(b[1] - a[1], (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * Math.PI / 180)) * 111320;
    function groundPath(path, near) {
        const out = [at(path[0], 2)];
        path.slice(1).forEach((b, i) => {
            const a = path[i], length = metresBetween(a, b);
            for (let done = 0; ;) {
                const here = [a[0] + (b[0] - a[0]) * done / length, a[1] + (b[1] - a[1]) * done / length];
                done += Math.max(100, 0.04 * (Math.min(...near.map(p => metresBetween(here, p))) - 500));
                if (!(done < length)) break;
                out.push(at([a[0] + (b[0] - a[0]) * done / length, a[1] + (b[1] - a[1]) * done / length], 2));
            }
            out.push(at(b, 2));
        });
        return out;
    }

    function build(item) {
        if (item.kind === 'ray') return new lib.Polyline3DElement({
            path: groundPath(item.path, item.near), altitudeMode: 'RELATIVE_TO_GROUND', geodesic: true, drawsOccludedSegments: true,
            strokeColor: item.colour, strokeWidth: 3   // Google has no dashed lines
        });
        if (item.kind === 'ellipse') return new lib.Polygon3DElement({
            path: item.path.map(p => at(p)), altitudeMode: 'CLAMP_TO_GROUND', geodesic: true, drawsOccludedSegments: true,
            strokeColor: '#ffdc32', strokeWidth: 2, fillColor: '#ffdc3226'
        });
        // Own dots instead of Google's pins: centred on the spot, as on the normal map
        const marker = new lib.MarkerElement({
            position: at([item.lng, item.lat], item.altitude), altitudeMode: item.altitude === undefined ? 'CLAMP_TO_GROUND' : 'ABSOLUTE', anchorLeft: '-50%', anchorTop: '-50%'
        });
        const dot = document.createElement('div');
        dot.className = `mark ${item.kind}${item.selected ? ' selected' : ''}${item.fixed ? ' fixed' : ''}`;
        if (item.colour) dot.style.color = item.colour;
        if (item.kind === 'point' && !item.fixed) {
            dot.title = `L${item.line + 1} P${item.point + 1}: click to move`;
            dot.dataset.line = item.line;
            dot.dataset.point = item.point;
        }
        if (item.kind === 'pin') dot.textContent = item.text;
        if (item.title) {
            dot.dataset.popup = item.kind;
            dot.dataset.session = item.session;
        }
        if (item.open) dot.append(popup(item));
        marker.append(dot);
        return marker;
    }

    /* The box with the coordinates, as on the normal map (coordPopup in script.js) */
    function popup({ kind, title, text }) {
        const box = document.createElement('div');
        box.className = `popup ${kind}`;
        box.innerHTML = '<div class="popup-title"></div><button type="button" class="popup-close" aria-label="Close">×</button>' +
            '<div class="popup-body"><span></span><button type="button" class="popup-copy" title="Copy coordinates">' +
            '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
            '<rect x="5" y="5" width="9" height="9" rx="1"/><path d="M2 11V2h9"/></svg></button></div>';
        box.querySelector('.popup-title').textContent = title;
        box.querySelector('span').textContent = text;
        return box;
    }

    /* Only what changed is drawn again */
    function draw() {
        document.body.classList.toggle('placing', placing);
        document.body.classList.toggle('picking', picking);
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

    /* The street-level photo on screen, as .street-marker on the normal map: a wedge that points along the view.
       Google's markers always face the viewer, so the wedge is laid flat and turned here. */
    let streetMark = null;
    function drawStreet() {
        if (!map3d) return;
        if (!street) { streetMark?.remove(); streetMark = null; return; }
        if (!streetMark) {
            streetMark = new lib.MarkerElement({ position: at([street.lng, street.lat]), altitudeMode: 'CLAMP_TO_GROUND', anchorLeft: '-50%', anchorTop: '-50%' });
            const mark = document.createElement('div');
            mark.className = 'street-mark';
            mark.innerHTML = '<svg viewBox="-22 -22 44 44"><path d="M0 0 L-11 -19 A22 22 0 0 1 11 -19 Z" fill="#ffdc32" fill-opacity="0.45" stroke="#ffdc32"/>' +
                '<circle r="5" fill="#ffdc32" stroke="#111" stroke-width="2"/></svg>';
            streetMark.append(mark);
            map3d.append(streetMark);
        }
        streetMark.position = at([street.lng, street.lat]);
        turnStreet();
    }
    function turnStreet() {
        if (!streetMark) return;
        const mark = streetMark.querySelector('.street-mark');
        mark.style.transform = `rotateX(${Math.min(75, camera.tilt)}deg) rotateZ(${(street.heading ?? 0) - camera.heading}deg)`;
        mark.querySelector('path').style.display = street.heading === null ? 'none' : '';
    }

    /* ---- MOUSE ----
       Right-drag and Ctrl+drag turn and tilt, as on TracePoint's own map (0.4° and 0.5° per pixel) */
    let drag = null, dotPress = null, quietUntil = 0;
    const take = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener('pointerdown', (e) => {
        post({ type: 'press' });   // closes open menus
        const dot = !placing && e.button === 0 && !e.ctrlKey && e.target.closest?.('.mark[data-line]');
        if (!placing && e.button === 0 && e.target.closest?.('[data-popup]')) return take(e);   // the click below
        if (dot) {
            dotPress = { id: e.pointerId, x: e.clientX, y: e.clientY, line: +dot.dataset.line, point: +dot.dataset.point };
            return take(e);
        }
        if (!map3d || e.pointerType === 'touch' || !(e.button === 2 || (e.button === 0 && e.ctrlKey))) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, heading: map3d.heading || 0, tilt: map3d.tilt || 0 };
        document.documentElement.setPointerCapture(e.pointerId);   // keeps going outside the frame
        take(e);
    }, true);
    const hover = (e, inside) => { if (placing) post({ type: 'hover', x: e.clientX, y: e.clientY, inside }); };
    document.documentElement.addEventListener('pointerleave', (e) => hover(e, false));
    window.addEventListener('pointermove', (e) => {
        hover(e, true);
        if (!drag || e.pointerId !== drag.id) return;
        map3d.heading = (((drag.heading + (e.clientX - drag.x) * 0.4) % 360) + 360) % 360;
        map3d.tilt = Math.max(0, Math.min(90, drag.tilt - (e.clientY - drag.y) * 0.5));
        take(e);
    }, true);
    const endDrag = (e) => {
        if (drag && e.pointerId === drag.id) { drag = null; take(e); }
        if (dotPress && e.pointerId === dotPress.id) {
            const { x, y, line, point } = dotPress;
            dotPress = null;
            quietUntil = performance.now() + 300;   // this click is not the point's new spot yet
            if (e.type === 'pointerup' && Math.hypot(e.clientX - x, e.clientY - y) < 6) post({ type: 'point', line, point });
            take(e);
        }
        post({ type: 'release' });   // the keyboard goes back to TracePoint: its keys and Ctrl+V keep working
    };
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    // The ring and the × open and close the box with the coordinates
    window.addEventListener('click', (e) => {
        const mark = !placing && e.target.closest?.('[data-popup]');
        if (!mark) return;
        take(e);
        const inBox = e.target.closest('.popup');
        if (e.target.closest('.popup-copy')) post({ type: 'copy', text: inBox.querySelector('span').textContent });
        else if (!inBox || e.target.closest('.popup-close')) post({ type: 'popup', kind: mark.dataset.popup, session: +mark.dataset.session });
    }, true);
    window.addEventListener('contextmenu', (e) => e.preventDefault(), true);

    window.addEventListener('message', (e) => {
        if (e.source !== parent || e.origin !== location.origin) return;
        if (e.data.type === 'init' && !started) { camera = e.data.camera; items = e.data.items; placing = e.data.placing; picking = e.data.picking; street = e.data.street; draw(); start(e.data); }
        if (e.data.type === 'camera') setCamera(e.data.camera);
        if (e.data.type === 'work') { items = e.data.items; placing = e.data.placing; picking = e.data.picking; draw(); }
        if (e.data.type === 'street') { street = e.data.street; drawStreet(); }
    });
    if (parent !== window) post({ type: 'hello' });
})();
