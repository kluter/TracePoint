/* Random actions, the way a person could do them, and rules that must hold after every single one.
   The same seed gives the same actions: a failure names its seed, and the link replays it.

   A rule says what must always be true, not how the app does it. When a bug is found some other way,
   ask which rule would have caught it, and add that one here. */
(() => {
    const { sleep, until, random, mouse, key, onPhoto, clickPhoto, clickMap, photo, show } = T;

    /* States a run has to reach often enough: rules that are never put to the test prove nothing */
    const MUST_REACH = {
        'marker drag':  () => markerDrag,
        'line drag':    () => state.isDragging,
        'point drag':   () => state.pointDrag,
        'placing':      () => state.mode === 'map-point',
        'levelling':    () => state.mode === 'horizon',
        'measuring':    () => measure.active,
        'selection':    () => state.selectedPoint,
        'position':     () => sess().mapObjects.intersectionLatLng,
        'ellipse':      () => sess().mapObjects.ellipseRing,
        'five lines':   () => sess().lines.length === MAX_LINES,
        'EXIF ray':     () => sess().lines.some(l => l.source === 'exif'),
        'undone steps': () => sess().history.future.length,
        'three images': () => sessions.length >= 3
    };
    const REACH_AT_LEAST = 10;

    /* ---- rules ---- */
    function broken(buttonHeld) {
        const s = sess();
        if (!s) return 'There is no active image';
        const n = s.lines.length, sel = state.selectedPoint, target = state.mapPointTarget;
        const exists = (t) => !!s.lines[t.lineIndex]?.points[t.pointIndex];

        if (state.activeLineIndex < -1 || state.activeLineIndex >= n) return `Active line ${state.activeLineIndex} of ${n}`;
        if (sel && !exists(sel)) return `The selected point does not exist: ${show(sel)}`;
        if (sel && sel.lineIndex !== state.activeLineIndex) return `The selected point is on line ${sel.lineIndex}, the active line is ${state.activeLineIndex}: Del would delete the wrong one`;
        if (target && !exists(target)) return `The point to place does not exist: ${show(target)}`;
        if (target && target.lineIndex !== state.activeLineIndex) return `The point to place is not on the active line: ${show(target)}, ${state.activeLineIndex}`;
        if ((state.mode === 'map-point') !== !!target) return `Mode "${state.mode}" does not go with the point to place ${show(target)}`;
        if (state.mode === 'map-point' && measure.active) return 'Placing a point and measuring at the same time';
        if (n > MAX_LINES) return `${n} lines`;

        let placed = 0, positions = 0;
        for (const [i, q] of sessions.entries()) {
            for (const [j, line] of q.lines.entries()) {
                const geo = line.points.filter(p => p.geo).map(p => p.geo), markers = q.mapObjects.geoMarkers[j] || [];
                placed += geo.length;
                if (line.points.length > 2) return 'A line with more than two points';
                if (!finite(line.x) || !line.points.every(p => finite(p.y))) return 'A line or point without a place on the photo';
                if (geo.length !== markers.length) return `Image ${i}, line ${j}: ${geo.length} map points, ${markers.length} markers`;
                const off = (a, b) => Math.abs(a.lat - b.lat) > 1e-9 || Math.abs((((a.lng - b.lng) % 360) + 540) % 360 - 180) > 1e-9;
                if (!markerDrag && geo.some((g, k) => off(g, markers[k].getLngLat()))) return `Image ${i}, line ${j}: a marker is not where its point is`;
                const ray = rayCoords(line);
                if (ray && !ray.flat().every(finite)) return `Image ${i}, line ${j}: the ray has no valid coordinates`;
            }
            const mo = q.mapObjects;
            if (mo.intersectionLatLng) positions++;
            if (!!mo.intersectionMarker !== !!mo.intersectionLatLng) return `Image ${i}: position and marker do not go together`;
            if (mo.ellipseRing && !mo.ellipseRing.flat().every(finite)) return `Image ${i}: the ellipse has no valid coordinates`;
            if (!markerDrag) {
                const want = estimatePosition(q.lines.filter(l => l.source !== 'exif').map(l => l.points.filter(p => p.geo))
                    .filter(p => p.length >= 2).map(p => ({ p1: p[0].geo, p2: p[1].geo })));
                const is = mo.intersectionLatLng;
                if (!!want !== !!is || (want && Math.abs(want.lat - is.lat) > 1e-9)) return `Image ${i}: the position on the map is out of date`;
            }
        }
        const count = (selector) => document.querySelectorAll(selector).length;
        if (count('.geo-point') !== placed) return `${count('.geo-point')} markers on the map for ${placed} points`;
        if (count('.intersection-marker') !== positions) return `${count('.intersection-marker')} position markers for ${positions} positions`;
        if (count('.exif-gps-marker') !== sessions.filter(q => q.exifGpsMarker).length) return 'A GPS marker is left over or missing';
        if (count('#line-bar .line-item') !== n) return 'The line bar does not show the lines there are';
        if (count('.image-tab') !== sessions.length) return 'The tabs do not show the images there are';
        if (new Set(sessions.map(q => q.id)).size !== sessions.length) return 'Two images share an id, and with it a saved photo';

        if (!buttonHeld) {
            if (historyBusy()) return 'Undo is blocked although nothing is being dragged';
            if (historySnap(s).key !== s.history.now.key) return 'Undo missed an edit';
        }
        return null;
    }

    /* ---- actions ---- */
    function makeActions(r) {
        const { rnd, int, one } = r;
        let held = null;   // { on: 'photo' | 'map', x, y } while the mouse button is down
        const anywhere = () => one([
            () => [52 + rnd() * 0.02, 13],                                  // same longitude: parallel lines
            () => [-16.8 + rnd() * 0.1, 179.95 + rnd() * 0.1],              // across the 180° meridian, going on past it…
            () => [-16.8 + rnd() * 0.1, -179.99 + rnd() * 0.05],            // …and starting over
            () => [84 + rnd(), rnd() * 360 - 180],
            () => [rnd() * 170 - 85, rnd() * 700 - 350]
        ])();
        const work = (data) => JSON.stringify(data.lines.map(l => [l.x, l.colour, l.source, l.points.map(p => [p.y, p.geo])]));

        const actions = {
            newLine: () => key('KeyE'), deleteLine: () => key('KeyR'), del: () => key('Delete'), nextPoint: () => key('KeyF'),
            esc: () => key('Escape'), digit: () => key('Digit' + (1 + int(6))), level: () => key('KeyW'),
            measure: () => { if (measure.active || rnd() < 0.3) key('KeyM'); },
            undo: () => key('KeyZ', { ctrlKey: true }), redo: () => key('KeyY', { ctrlKey: true }),
            heldKey: () => key(one(['KeyE', 'KeyR', 'Delete']), { repeat: true }),
            mapClick: () => clickMap(...(rnd() < 0.7 ? [52 + rnd() * 0.02, 13 + rnd() * 0.02] : anywhere())),
            // A whole line, or one that is left waiting for its map clicks
            wholeLine: () => {
                if (!sess().imgElement) return;
                if (measure.active) key('KeyM');
                if (state.mode === 'horizon') key('Escape');
                btnFit.click();
                if (sess().lines.length < MAX_LINES) key('KeyE');
                const line = sess().lines[state.activeLineIndex];
                if (!line) return;
                const [x, y] = onPhoto(line.x, 150), [to] = onPhoto(20 + int(canvas.width - 40), 150);
                mouse('mousedown', canvas, x, y); mouse('mousemove', window, (x + to) / 2, y); mouse('mousemove', window, to, y); mouse('mouseup', window, to, y, 0);
                clickPhoto(line.x, 60);
                clickPhoto(line.x, 230);
                if (rnd() < 0.3) return;
                for (let i = 0; i < 2 && state.mode === 'map-point'; i++) actions.mapClick();
            },
            pressPhoto: () => {
                if (!sess().imgElement) return;
                const line = sess().lines.length && rnd() < 0.8 ? one(sess().lines) : null;
                const point = line?.points.length && rnd() < 0.5 ? one(line.points) : null;
                const [x, y] = onPhoto(line ? line.x : rnd() * canvas.width, point ? point.y : rnd() * canvas.height);
                mouse('mousedown', canvas, x, y);
                held = { on: 'photo', x, y };
            },
            pressMarker: () => {
                const near = sess().lines.flatMap(l => l.points).find(p => p.geo && Math.abs(p.geo.lat) < 80);
                if (near && rnd() < 0.5) jumpTo(near.geo, 14);
                const markers = sess().mapObjects.geoMarkers.flat().filter(Boolean);
                if (!markers.length) return;
                const node = one(markers).getElement(), b = node.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
                mouse('mousedown', node, x, y);
                held = { on: 'map', x, y };
            },
            move: () => {
                if (!held) return;
                held.x += rnd() * 60 - 30; held.y += rnd() * 60 - 30;
                mouse('mousemove', held.on === 'map' ? map.getCanvas() : canvas, held.x, held.y);
            },
            release: () => {
                if (!held) return;
                const node = held.on === 'map' ? map.getCanvas() : canvas, { on, x, y } = held;
                held = null;
                mouse('mouseup', node, x, y, 0);
                if (on === 'photo') mouse('click', node, x, y, 0);
            },
            wheel: () => container.dispatchEvent(new WheelEvent('wheel', { deltaY: rnd() * 600 - 300, clientX: 100, clientY: 200, cancelable: true })),
            focusLost: () => window.dispatchEvent(new Event('blur')),
            addImage: () => { if (sessions.length < 4) addSession(); },
            loadPhoto: async () => {
                if (sess().imgElement && sessions.length >= 4) return;
                const before = sessions.filter(s => s.imgElement).length;
                openImageFile(await photo(one(['a.png', 'b.png'])));
                await until(() => sessions.filter(s => s.imgElement).length > before, 'the photo');
                await sleep(10);   // its metadata
            },
            switchImage: () => switchToSession(int(sessions.length)),
            removeImage: () => { if (rnd() < 0.4) removeSession(int(sessions.length)); },
            rename: () => {
                renameSession(int(sessions.length));
                const input = document.querySelector('.session-name-input');
                input.value = one(['x', '', 'Image 1', '<b>"&']);
                if (rnd() < 0.5) input.blur();
                else input.dispatchEvent(new KeyboardEvent('keydown', { key: one(['Enter', 'Escape']), bubbles: true, cancelable: true }));
            },
            exifRay: () => {
                if (!sess().imgElement) return;
                sess().exif = { latitude: 52 + rnd() * 0.01, longitude: 13, GPSImgDirection: rnd() * 360 };
                addExifRay();
            },
            gpsMarker: () => { if (exifLatLng(sess().exif)) goToExifGps(); },
            guide: () => guideAction(int(GUIDE_STEPS.length)),
            adjust: () => { if (sess().imgElement) setAdjust(a => { a.contrast = 50 + int(200); a.invert = rnd() < 0.5; }); },
            showOriginal: () => toggleOriginal(),
            exportAndImport: () => {
                if (sessions.length > 3) return;
                const data = JSON.parse(JSON.stringify(sessionToData(sess())));
                if (data.lines.some(l => l.points.some(p => p.geo && Math.abs(p.geo.lng) > 360))) return;   // not kept, see cleanGeo
                const copy = applySessionData([data])[0];
                if (work(JSON.parse(JSON.stringify(sessionToData(copy)))) !== work(data)) throw new Error('Export and import changed the work');
            },
            exportMap: () => {
                const groups = gisGroups(), kml = gisKml(groups);
                JSON.parse(gisGeoJson(groups));
                if (/NaN|Infinity/.test(kml) || new DOMParser().parseFromString(kml, 'application/xml').querySelector('parsererror')) throw new Error('The KML is not valid');
            }
        };
        return { actions, isHeld: () => !!held };
    }

    const OFTEN = ['wholeLine', 'wholeLine', 'wholeLine', 'newLine', 'mapClick', 'mapClick', 'nextPoint', 'pressPhoto', 'pressPhoto', 'pressMarker', 'pressMarker'];
    // With the mouse button down a person can move it, let go, use the keys or the wheel, paste a photo, or lose the window
    const WHILE_HELD = ['move', 'move', 'move', 'release', 'release', 'release', 'del', 'deleteLine', 'newLine', 'nextPoint', 'digit', 'esc',
                        'undo', 'redo', 'level', 'measure', 'heldKey', 'wheel', 'loadPhoto', 'focusLost'];

    T.test('Random actions: every rule holds after every action', async ({ seed, runs, steps, progress }) => {
        const reached = Object.fromEntries(Object.keys(MUST_REACH).map(k => [k, 0]));
        // Not the autosave: it has tests of its own, and here it would only slow things down
        autosaveOn = false;
        let uncaught = null;
        const onError = (e) => { uncaught = uncaught || e.message || e.reason?.message || 'unknown'; };
        window.addEventListener('error', onError);
        window.addEventListener('unhandledrejection', onError);
        try {
            for (let run = seed; run < seed + runs; run++) {
                progress(`Random actions, seed ${run} (${run - seed + 1} of ${runs})…`);
                const r = random(run), { actions, isHeld } = makeActions(r), names = Object.keys(actions), done = [];
                clearMeasure();
                resetWorkspace(false);
                await actions.loadPhoto();

                const check = (error = null) => {
                    const why = error ? error.message : uncaught ? `Uncaught: ${uncaught}` : broken(isHeld());
                    if (!why) return;
                    throw new Error(`${why}\nSeed ${run}, action ${done.length}: … ${done.slice(-12).join(' ')}\n` +
                        `Replay: tests/index.html?seed=${run}&runs=1&steps=${steps}` + (error ? `\n${(error.stack || '').split('\n').slice(1, 4).join('\n')}` : ''));
                };
                for (let i = 0; i < steps; i++) {
                    const name = isHeld() ? r.one(WHILE_HELD) : r.one(r.rnd() < 0.5 ? OFTEN : names);
                    done.push(name + (isHeld() ? '*' : ''));
                    try { await actions[name](); } catch (err) { check(err); }
                    check();
                    for (const [k, is] of Object.entries(MUST_REACH)) if (is()) reached[k]++;
                    if (i % 40 === 0) {
                        await sleep(0);
                        document.querySelectorAll('.toast-item').forEach(t => t.remove());
                        toastCounts.clear();
                    }
                }
                actions.release();
                check();

                // Undo everything, redo everything: the same work again
                const s = sess(), end = historySnap(s).key, back = s.history.past.length, forward = s.history.future.length;
                for (let i = 0; i < back; i++) undo();
                for (let i = 0; i < back; i++) redo();
                done.push('undo-all redo-all');
                if (historySnap(s).key !== end || s.history.future.length !== forward) check(new Error('Undoing and redoing everything gives different work'));
                check();
            }
        } finally {
            window.removeEventListener('error', onError);
            window.removeEventListener('unhandledrejection', onError);
        }
        window.lastReached = reached;
        const missed = Object.entries(reached).filter(([, n]) => n < REACH_AT_LEAST);
        // A single replayed run may well miss some
        if (runs >= 5 && missed.length) throw new Error(`The run did not prove much, it hardly reached: ${missed.map(([k, n]) => `${k} (${n}×)`).join(', ')}`);
    }, 'random');
})();
