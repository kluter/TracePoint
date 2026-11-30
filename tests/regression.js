/* One test per thing that must not break (again). A fixed bug gets a test here that fails without the
   fix: run it once before fixing. Each test starts with one empty image and nothing saved. */
(() => {
    const { test, ok, equal, near, sleep, until, random, mouse, key, onPhoto, clickPhoto, clickMap, dragMarker,
            photo, loadPhoto, setLines, store, saveNow, replacing } = T;
    const live = () => liveWorkPrint();
    // The same without the mark for a photo that is new in this tab, which is never saved
    const work = () => workPrint(sessions.map(s => ({ ...sessionToData(s), id: s.id })));
    const cross = (lat, lng, bearings, km = 0.5) => bearings.map(b => ({ p1: destinationPoint({ lat, lng }, b, km), p2: destinationPoint({ lat, lng }, b, km * 1.6) }));

    /* ---------- lines and points ---------- */
    test('A new line clears the selected point: E, then Del deletes the new line', async () => {
        await loadPhoto();
        setLines([[100, [52, 13], [52.01, 13.01]]]);
        clickPhoto(100, 60);                       // selects L1 P1
        equal(state.selectedPoint, { lineIndex: 0, pointIndex: 0 }, 'selected');
        key('KeyE');
        key('Delete');
        equal([sess().lines.length, sess().lines[0].points.length], [1, 2], 'lines, and points of L1');
    });

    test('The EXIF ray clears the selected point too', async () => {
        await loadPhoto();
        setLines([[100, [52, 13], [52.01, 13.01]]]);
        clickPhoto(100, 60);
        sess().exif = { latitude: 52, longitude: 13, GPSImgDirection: 90 };
        addExifRay();
        key('Delete');
        equal([sess().lines.length, sess().lines[0].points.length], [1, 2], 'lines, and points of L1');
    });

    test('F on another line drops the selected point: Del deletes the point that waits', async () => {
        await loadPhoto();
        setLines([[100, [52, 13], [52.01, 13.01]], [300, null, null]]);
        clickPhoto(100, 60);
        key('KeyF');
        equal(state.mapPointTarget, { lineIndex: 1, pointIndex: 0 }, 'waiting');
        key('Delete');
        equal(sess().lines.map(l => l.points.length), [2, 1], 'points of L1 and L2');
    });

    test('A new line or ray ends a placement completely', async () => {
        await loadPhoto();
        setLines([[100, null, null]]);
        key('KeyF');
        key('KeyE');
        equal([state.mode, state.mapPointTarget], ['drag-line', null], 'after E');
        key('Digit1'); key('KeyF');
        sess().exif = { latitude: 52, longitude: 13, GPSImgDirection: 90 };
        addExifRay();
        equal([state.mode, state.mapPointTarget], ['drag-line', null], 'after the EXIF ray');
    });

    test('A whole line by hand: E, two clicks on the photo, two on the map', async () => {
        await loadPhoto();
        for (const [lat, lng] of [[52, 13], [52.001, 13.02]]) {
            key('KeyE');
            const l = sess().lines[state.activeLineIndex];
            // Drag it aside first, as a person would: new lines all start in the middle
            const [x, y] = onPhoto(l.x, 150), [to] = onPhoto(lat > 52 ? 300 : 100, 150);
            mouse('mousedown', canvas, x, y); mouse('mousemove', window, (x + to) / 2, y); mouse('mousemove', window, to, y); mouse('mouseup', window, to, y, 0);
            clickPhoto(l.x, 60); clickPhoto(l.x, 230);
            equal(state.mode, 'map-point', 'placement starts by itself');
            clickMap(lat, lng); clickMap(lat + 0.01, 13.01);   // both lines lead to one spot
        }
        ok(sess().mapObjects.intersectionLatLng, 'two lines give a position');
        undo(); undo();
        redo(); redo();
        equal(sess().lines.map(l => l.points.filter(p => p.geo).length), [2, 2], 'points after undo and redo');
    });

    test('Holding a key down acts once', async () => {
        await loadPhoto();
        for (let i = 0; i < 5; i++) key('KeyE', { repeat: i > 0 });
        equal(sess().lines.length, 1, 'lines after holding E');
        key('KeyE'); key('KeyE');
        for (let i = 0; i < 5; i++) key('KeyR', { repeat: i > 0 });
        equal(sess().lines.length, 2, 'lines after holding R');
        for (let i = 0; i < 5; i++) key('Delete', { repeat: i > 0 });
        equal(sess().lines.length, 1, 'lines after holding Del');
    });

    test('Del while a marker is dragged does not block undo', async () => {
        await loadPhoto();
        setLines([[100, [52.01, 13.01], [52.011, 13.01]]]);
        const letGo = dragMarker();
        ok(markerDrag, 'the drag has started');
        key('Delete');
        letGo();
        ok(!historyBusy(), 'nothing is being dragged any more');
        equal(sess().lines[0].points.length, 1, 'points after Del');
        undo();
        equal(sess().lines[0].points.length, 2, 'points after undo');
    });

    test('Esc and switching images put a dragged marker back', async () => {
        await loadPhoto();
        setLines([[100, [52.01, 13.01], [52.011, 13.01]]]);
        const first = sess(), where = JSON.stringify(first.lines[0].points[0].geo);
        let letGo = dragMarker();
        ok(JSON.stringify(first.lines[0].points[0].geo) !== where, 'the drag moves the point');
        key('Escape');
        letGo();
        equal(JSON.stringify(first.lines[0].points[0].geo), where, 'after Esc');
        letGo = dragMarker();
        addSession();
        letGo();
        equal(JSON.stringify(first.lines[0].points[0].geo), where, 'after switching');
        ok(!markerDrag, 'the drag is over');
    });

    test('A key during a line drag never moves another line', async () => {
        await loadPhoto();
        for (const code of ['Digit1', 'Delete']) {
            setLines([[60], [250]]);
            state.activeLineIndex = -1;
            const [x, y] = onPhoto(250, 150);
            mouse('mousedown', canvas, x, y);
            mouse('mousemove', window, x + 10, y);
            key(code);
            mouse('mousemove', window, x + 40, y);
            mouse('mouseup', window, x + 40, y, 0);
            equal(sess().lines[0].x, 60, `x of L1 after ${code}`);
        }
    });

    /* ---------- position and ellipse ---------- */
    test('Position: exact at any distance and latitude', () => {
        for (const lat of [0, 52, 65, -40, 80]) for (const km of [0.2, 20, 200]) {
            const cam = { lat, lng: 13 };
            near(distanceMetres(cam, estimatePosition(cross(lat, 13, [50, 110, 170], km))), 0, 0.05, `metres off at ${lat}°, ${km} km`);
        }
    });

    test('Position, rays and bearing across the 180° meridian', () => {
        const wrap = (p) => ({ lat: p.lat, lng: new maplibregl.LngLat(p.lng, p.lat).wrap().lng });
        const rays = cross(-16.8, 179.999, [60, 100, 140]).map(r => ({ p1: wrap(r.p1), p2: wrap(r.p2) }));
        near(distanceMetres({ lat: -16.8, lng: 179.999 }, estimatePosition(rays)), 0, 0.05, 'metres off');
        const c = rayCoords({ points: [{ geo: { lat: -16.8, lng: 179.95 } }, { geo: { lat: -16.8, lng: -179.95 } }] });
        ok(c.slice(1).every((p, i) => Math.abs(p[0] - c[i][0]) < 1), 'the ray does not go around the world');
        const line = (a, b) => ({ points: [{ geo: a }, { geo: b }] });
        equal(lineBearing({ mapObjects: { intersectionLatLng: { lat: -17, lng: 180 } } }, line({ lat: -16, lng: 179.9 }, { lat: -16, lng: -179.9 })), 0, 'bearing');
        equal(lineBearing({ mapObjects: { intersectionLatLng: { lat: 52, lng: 13 } } }, line({ lat: 52.1, lng: 12.9995 }, { lat: 52.2, lng: 12.999 })), 0, '359.7° is 0');
    });

    test('Position: none for lines without a usable crossing', () => {
        const P = (lat, lng) => ({ lat, lng });
        equal(estimatePosition([]), null, 'no lines');
        equal(estimatePosition([{ p1: P(52, 13), p2: P(52.01, 13) }, { p1: P(52, 13.01), p2: P(52.01, 13.009999) }]), null, 'nearly parallel');
        equal(estimatePosition([1, 2, 3].map(() => ({ p1: P(52, 13), p2: P(52.01, 13) }))), null, 'the same line three times');
        equal(estimatePosition([{ p1: P(52, 13), p2: P(52, 13) }, { p1: P(52, 13.01), p2: P(52.01, 13.02) }]), null, 'both points on one spot');
        equal(estimatePosition(cross(0, 0, [10, 12], 1500)), null, 'more than 1000 km away');
    });

    test('Position: no spot fits the lines better (against a separate search)', () => {
        const { rnd, int } = random(77);
        // Own formula: the angle between a spot and each line, from bearings, not from the app's normals
        const cost = (p, rays) => rays.reduce((sum, r) => {
            const d = distanceMetres(r.p1, p) / 6371000, off = (bearingDeg(r.p1, p) - bearingDeg(r.p1, r.p2)) * Math.PI / 180;
            return sum + Math.asin(Math.sin(d) * Math.sin(off)) ** 2;
        }, 0);
        for (let k = 0; k < 400; k++) {
            const lat = rnd() * 150 - 75, lng = rnd() * 360 - 180, noise = [1e-5, 1e-4, 1e-3][k % 3];
            const j = (p) => ({ lat: p.lat + (rnd() - 0.5) * noise, lng: p.lng + (rnd() - 0.5) * noise });
            const rays = cross(lat, lng, Array.from({ length: 2 + int(4) }, () => rnd() * 360), 0.5 + rnd() * 30).map(r => ({ p1: j(r.p1), p2: j(r.p2) }));
            const pos = estimatePosition(rays);
            if (!pos) continue;
            const mine = cost(pos, rays);
            for (const metres of [5, 100, 3000]) for (let b = 0; b < 360; b += 45) {
                const c = cost(destinationPoint(pos, b, metres / 1000), rays);
                ok(c > mine * 0.999 - 1e-17, `case ${k}: ${metres} m away fits better (${c} < ${mine})`);
            }
        }
    });

    test('Ellipse: holds the true position about 80 % of the time, with 3, 4 and 5 lines', () => {
        const inside = (ring, x, y) => {
            let hit = false;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const [xi, yi] = ring[i], [xj, yj] = ring[j];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
            }
            return hit;
        };
        const { gauss } = random(5), N = 2000, perDeg = 111320, kx = Math.cos(52 * Math.PI / 180);
        const j = (p) => ({ lat: p.lat + gauss() * 2 / perDeg, lng: p.lng + gauss() * 2 / perDeg / kx });
        for (const bearings of [[0, 60, 120], [0, 5, 90], [0, 40, 80, 120], [0, 30, 60, 90, 120]]) {
            let hits = 0;
            for (let i = 0; i < N; i++) {
                const e = estimatePosition(cross(52, 13, bearings).map(r => ({ p1: j(r.p1), p2: j(r.p2) })));
                if (inside(e.ellipse, 13, 52)) hits++;
            }
            near(hits / N, 0.8, 0.04, `share for ${bearings.join('°, ')}°`);
        }
    });

    test('Guide: "Position found" only with a position; the EXIF ray does not count', async () => {
        await loadPhoto();
        setLines([[100, [52, 13], [52.01, 13]], [200, [52, 13.01], [52.01, 13.009999]]]);
        ok(/No usable crossing/.test(guideStatus().hint), 'hint for parallel lines');
        setLines([[100, [52, 13], [52.01, 13]], [200, [52, 13.01], [52.01, 13.03]]]);
        ok(/Position found/.test(guideStatus().hint), 'hint for a crossing');
        sess().lines[1].source = 'exif';
        recomputeIntersection();
        ok(/second line/.test(guideStatus().hint), 'hint with one line and the EXIF ray');
    });

    /* ---------- autosave ---------- */
    test('Nearly parallel lines do not stop the placement, and survive saving and restoring', async () => {
        await loadPhoto();
        setLines([[100, [52, 13], [52.01, 13]], [200, [52, 13.01], null]]);
        startMapPoint(1, 1);
        clickMap(52.01, 13.009999);
        equal(state.mode, 'drag-line', 'mode after the click');
        await saveNow();
        const before = work(), data = JSON.parse(await store.session());
        autosaveReady = false;
        resetWorkspace(false);
        ok(await restoreSaved(data), 'restored');
        await until(() => sess().imgElement, 'the photo');
        equal(work(), before, 'work');
    });

    test('What is saved is what is on screen, photos included', async () => {
        await loadPhoto('one.png');
        setLines([[100, [52, 13], [52.01, 13.01]]]);
        await loadPhoto('two.png');
        setLines([[50], [150, [53, 14], null]]);
        await saveNow();
        equal(workPrint(JSON.parse(await store.session()).sessions), work(), 'saved work');
        equal(await store.photos(), 2, 'saved photos');
        removeSession(0);
        await saveNow();
        equal(await store.photos(), 1, 'photos after removing an image');
    });

    test('Saved work that cannot be restored is kept, and autosave pauses', async () => {
        await replacing(console, 'error', () => () => {}, async () => {
            for (const broken of [null, {}, { sessions: [] }, { sessions: 5 }]) {
                autosavePaused = false;
                await store.put('the saved copy', { x: await photo() });
                equal(await restoreSaved(broken), false, 'restored');
                updateUI();
                autosaveWrite();
                equal([autosavePaused, await store.session(), await store.photos()], [true, 'the saved copy', 1], 'paused, saved copy, photos');
            }
        });
    });

    test('A photo that cannot be stored does not take the lines down, and is not tried again and again', async () => {
        let tries = 0;
        await replacing(IDBObjectStore.prototype, 'put', (put) => function (value, k) {
            if (String(k).startsWith('img:')) { tries++; throw new DOMException('full', 'QuotaExceededError'); }
            return put.call(this, value, k);
        }, async () => {
            await loadPhoto();
            setLines([[100]]);
            for (let i = 0; i < 4; i++) await saveNow();
        });
        equal(await store.keys(), ['session'], 'saved');
        equal(tries, 1, 'tries');
    });

    test('Autosave goes on after the browser has closed the database', async () => {
        await loadPhoto();
        (await openAutosaveDb()).close();
        await saveNow();
        equal(await store.photos(), 1, 'saved photos');
    });

    test('Start fresh and Autosave off leave nothing behind, whatever is being written', async () => {
        for (const how of ['fresh', 'off']) for (const wait of [0, 2, 10]) {
            autosaveOn = true;
            await loadPhoto();
            await autosaveTx('readwrite', s => { s.clear(); });   // the next write has a photo to put back
            autosaveWrite();
            await sleep(wait);
            if (how === 'fresh') startFresh(); else setAutosave(false);
            await sleep(700);   // longer than the pause before a write
            equal(await store.keys(), [], `left after ${how}, ${wait} ms`);
            stopSpin();
            resetWorkspace(false);
        }
    });

    test('Taking over from another tab never writes over its work unasked (120 cases)', async () => {
        const file = await photo('a.png'), modal = document.getElementById('version-modal');
        const saved = (x, id = 'sA') => JSON.stringify({ json_version: 2, active: 0, sessions: [{
            id, name: 'n', imageFilename: 'a.png', lines: [{ x, colour: null, source: null, points: [] }],
            view: { scale: 1, tx: 0, ty: 0, rotation: 0 }, mapView: null, exif: null, colourIndex: 0 }] });
        const start = saved(10);
        const THEIRS = { same: start, changed: saved(55), gone: null, otherImage: saved(77, 'sB'), broken: '{broken' };
        const print = (json) => json == null ? '[]' : json === '{broken' ? json : workPrint(JSON.parse(json).sessions);
        // What has to happen when nothing fails: keep = this tab's work is saved, load = the saved work is loaded
        const EXPECT = {
            same:     { same: 'keep', changed: 'load', gone: 'ask', otherImage: 'load', broken: 'pause' },
            changed:  { same: 'keep', changed: 'ask',  gone: 'ask', otherImage: 'ask',  broken: 'pause' },
            newPhoto: { same: 'keep', changed: 'ask',  gone: 'ask', otherImage: 'ask',  broken: 'pause' },
            emptied:  { same: 'keep', changed: 'load', gone: 'load', otherImage: 'load', broken: 'pause' }
        };
        for (const mine of Object.keys(EXPECT)) for (const theirs of Object.keys(THEIRS))
        for (const failingRead of [0, 1, 2]) for (const answer of ['mine', 'saved']) {
            const name = `mine ${mine}, theirs ${theirs}, failing read ${failingRead}, answer ${answer}`;
            autosaveOn = autosaveReady = true;
            autosavePaused = autosaveOwner = false;
            resetWorkspace(false);
            await store.put(start, { sA: file });
            ok(await restoreSaved(JSON.parse(start)), `${name}: restored`);
            await until(() => sess().imgElement, 'the photo');
            if (mine === 'changed') sess().lines.push({ x: 99, points: [], pristine: false });
            if (mine === 'emptied') removeSession(0);
            if (mine === 'newPhoto') { addSession(); loadImage(new File([file], 'new.png', { type: 'image/png' }), sess()); await until(() => sess().imgElement, 'the new photo'); }
            updateUI();

            const json = THEIRS[theirs];
            await store.put(json, json == null ? {} : { [theirs === 'otherImage' ? 'sB' : 'sA']: file });
            const before = live();
            let reads = 0, asked = false, done = false;
            await replacing(IDBObjectStore.prototype, 'get', (get) => function (k) {
                if (k === 'session' && ++reads === failingRead) throw new DOMException('broken', 'NotReadableError');
                return get.call(this, k);
            }, () => replacing(console, 'error', () => () => {}, async () => {
                takeOverAutosave().then(() => { done = true; });
                await until(() => done || modal.style.display !== 'none', `${name}: an end or a question`);
                if (!done) {
                    asked = true;
                    updateUI(); autosaveWrite();   // work goes on behind the question: still nothing may be written
                    equal(print(await autosaveTx('readonly', s => s.getAll()).then(all => all.find(v => typeof v === 'string'))), print(json), `${name}: saved copy while asking`);
                    document.getElementById(answer === 'mine' ? 'btn-version-mine' : 'btn-version-saved').click();
                    await until(() => done, `${name}: the end`);
                }
            }));
            await saveNow();

            const after = print(await store.session()), mayReplace = theirs === 'same' || (asked && answer === 'mine');
            ok(after === print(json) || mayReplace, `${name}: the other tab's work was written over`);
            ok(live() === before || asked || mine === 'same' || mine === 'emptied', `${name}: this tab's changes vanished unasked`);
            ok(json == null || asked || await store.photos() > 0 || (mine === 'emptied' && theirs === 'same'), `${name}: the other tab's photo was deleted`);
            if (!failingRead && answer === 'saved') {
                const how = autosavePaused ? 'pause' : asked ? 'ask' : theirs !== 'same' && after === print(json) && live() !== before ? 'load' : 'keep';
                // an emptied tab and an emptied store are the same: there is nothing to load or keep
                if (!(mine === 'emptied' && theirs === 'gone')) equal(how, EXPECT[mine][theirs], name);
            }
        }
    });

    /* ---------- coordinates ---------- */
    test('Google Maps links: the place or the search, not the middle of the map', () => {
        const at = (url) => { const p = parseCoordinates(url); return p && [p.lat, p.lng]; };
        const place = 'https://www.google.com/maps/place/X/@52.5162746,13.3751923,17z/data=!3m1!4b1!8m2!3d52.5162746!4d13.3777704';
        const spot = [52.5162746, 13.3777704], middle = [52.5162746, 13.3751923];
        equal(at(place), spot, 'place');
        equal(at(place.replace(/!/g, '%21')), spot, 'encoded');
        equal(at(place.replace('google.com', 'google.co.uk')), spot, 'google.co.uk');
        equal(at(place + '!3d1!4d2'), middle, 'several places');
        equal(at(place.replace(',17z', ',3a,75y,90h')), middle, 'Street View');
        equal(at('https://www.google.com/maps/search/52.123456,+13.654321?entry=tts'), [52.123456, 13.654321], 'search');
        equal(at('https://www.google.com/maps/search/-33.8568,%20151.2153/@-33.9,151.1,12z'), [-33.8568, 151.2153], 'search with a map view');
        equal(at('https://www.google.com/maps/place/52.1,13.2'), [52.1, 13.2], 'coordinates as a place');
        equal(at('https://www.google.com/maps/search/route+66'), null, 'a search for text');
        equal(at('https://www.google.com/maps/search/12+34'), null, 'two numbers without a comma');
        equal(at('https://www.google.com/maps/search/%E0%A4%A'), null, 'a broken address');
        equal(at('https://www.google.com/maps/@52.4012,13.0645,15z'), [52.4012, 13.0645], 'map view');
    });

    test('Coordinates: every accepted format gives the spot it was written for', () => {
        const { rnd } = random(99), f = (v) => v.toFixed(6), a = (v) => f(Math.abs(v));
        const ns = (v) => v < 0 ? 'S' : 'N', ew = (v) => v < 0 ? 'W' : 'E';
        const dms = (v) => { const x = Math.abs(v), d = Math.floor(x), m = Math.floor((x - d) * 60); return `${d}°${m}'${(((x - d) * 60 - m) * 60).toFixed(3)}"`; };
        const FORMATS = {
            comma: (y, x) => `${f(y)}, ${f(x)}`, space: (y, x) => `${f(y)} ${f(x)}`, brackets: (y, x) => `(${f(y)}; ${f(x)})`,
            minus: (y, x) => `${f(y)}, ${f(x)}`.replace(/-/g, '−'),
            after: (y, x) => `${a(y)}° ${ns(y)}, ${a(x)}° ${ew(x)}`, first: (y, x) => `${ns(y)}${a(y)} ${ew(x)}${a(x)}`,
            lonFirst: (y, x) => `${a(x)}° ${ew(x)}, ${a(y)}° ${ns(y)}`, dms: (y, x) => `${dms(y)}${ns(y)} ${dms(x)}${ew(x)}`,
            labels: (y, x) => `Longitude: ${f(x)}, Latitude: ${f(y)}`, json: (y, x) => `{"lat": ${f(y)}, "lng": ${f(x)}}`,
            osm: (y, x) => `https://www.openstreetmap.org/#map=15/${f(y)}/${f(x)}`, apple: (y, x) => `https://maps.apple.com/?ll=${f(y)},${f(x)}`,
            bing: (y, x) => `https://www.bing.com/maps?cp=${f(y)}~${f(x)}`, yandex: (y, x) => `https://yandex.com/maps/?ll=${f(x)}%2C${f(y)}&z=15`,
            google: (y, x) => `https://www.google.com/maps/search/${f(y)},+${f(x)}`
        };
        for (const [name, write] of Object.entries(FORMATS)) for (let i = 0; i < 100; i++) {
            const tiny = i % 5 === 0, y = tiny ? (rnd() - 0.5) / 50 : rnd() * 179 - 89.5, x = tiny ? (rnd() - 0.5) / 50 : rnd() * 359 - 179.5;
            const text = write(y, x), p = parseCoordinates(text);
            ok(p && Math.abs(p.lat - y) < 2e-6 && Math.abs(p.lng - x) < 2e-6, `${name}: ${text} was read as ${JSON.stringify(p)}`);
        }
    });

    test('Coordinates: nonsense gives no error, no impossible spot and no long wait', () => {
        const { int, one } = random(4), bits = ['52.4', '-13', '°', "'", '"', 'N', 'W', 'lat', 'lon', ':', ',', ' ', '/', 'https://', '@', '%', '%zz', '!3d', '!4d', '(', '\\', '​', 'deg', '99999999', '.', '{', '~', '+', '\n'];
        for (let i = 0; i < 8000; i++) {
            let text = i % 4 ? '' : one(['https://www.google.com/maps/', 'https://www.google.com/maps/search/', 'https://yandex.com/', 'https://map.baidu.com/@1,2', 'https://earth.google.com/web/search/']);
            for (let n = int(14); n >= 0; n--) text += one(bits);
            const p = parseCoordinates(text);
            isShortMapLink(text);
            ok(!p || (Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180), `${text} → ${JSON.stringify(p)}`);
        }
        for (const text of ['1' + ' '.repeat(1990) + '2', '1 '.repeat(999), '"'.repeat(1999), "1'".repeat(900), 'https://google.com/' + '!3d1'.repeat(480)]) {
            const began = performance.now();
            parseCoordinates(text);
            ok(performance.now() - began < 500, `${text.slice(0, 10)}… took too long`);
        }
    });

    /* ---------- files ---------- */
    test('Session files: any damage is survived, and nothing in them runs', () => {
        const { rnd, int, one } = random(4242);
        const good = () => ({
            name: 'n', imageFilename: 'a.png', colourIndex: 1,
            lines: [0, 1, 2].map(i => ({ x: 10 * i, colour: null, source: null, points: [{ y: 1, geo: { lat: 52 + i * 0.01, lng: 13 } }, { y: 9, geo: { lat: 52, lng: 13.01 + i * 0.01 } }] })),
            view: { scale: 1, tx: 0, ty: 0, rotation: 0 }, mapView: { center: { lat: 52, lng: 13 }, zoom: 12, bearing: 0, pitch: 0 },
            exif: { Make: 'a', latitude: 1, longitude: 2, GPSImgDirection: 3, GPSAltitude: 4, GPSTimeStamp: [1, 2, 3], FocalLength: 5 }
        });
        const JUNK = [null, 0, -1, 1e308, -1e308, 5e-324, '', 'x', '<img src=x onerror="window.ran=1">', '"><img src=x onerror="window.ran=1">',
                      [], {}, [null], true, { toString: 1, valueOf: 1 }, 90, -90, 360, 'y'.repeat(3000)];
        window.ran = 0;
        for (let i = 0; i < 150; i++) {
            const data = good();
            for (let n = 1 + int(4); n > 0; n--) {
                let at = data, k = one(Object.keys(at));
                while (at[k] && typeof at[k] === 'object' && Object.keys(at[k]).length && rnd() < 0.7) { at = at[k]; k = one(Object.keys(at)); }
                if (rnd() < 0.1) delete at[k]; else at[k] = one(JUNK);
            }
            resetWorkspace(false);
            try {
                applySessionData([data]);
                renderExifCard(); renderSessionMenu(); render(); updateUI();
                const groups = gisGroups();
                gisGeoJson(groups); gisKml(groups);
                JSON.stringify(sessions.map(sessionToData));
            } catch (err) { throw new Error(`file ${i}: ${err.message}\n${JSON.stringify(data).slice(0, 600)}`); }
            ok(!document.querySelector('img[src="x"]') && !window.ran, `file ${i}: something from the file became part of the page`);
            ok(finite(map.getCenter().lat) && finite(map.getZoom()), `file ${i}: the map lost its place`);
        }
    });

    test('Exports: metadata only together with the photo', async () => {
        await loadPhoto();
        sess().exif = { latitude: 52, longitude: 13, SerialNumber: 'secret' };
        setExportPhotos(false);
        const without = await sessionToExport(sess());
        equal([without.exif, 'image' in without], [null, false], 'without photos: metadata, photo');
        setExportPhotos(true);
        const withPhoto = await sessionToExport(sess());
        setExportPhotos(false);
        ok(withPhoto.exif && withPhoto.image?.dataUrl, 'with photos: both');
    });

    test('Exports: KML and GeoJSON stay valid with any image name', async () => {
        await loadPhoto();
        sess().name = 'a\u0001b\uD800 & 日本 😀 <x>';
        setLines([[100, [52, 13], [52.01, 13]], [200, [52, 13.01], [52.01, 13.03]]]);
        const groups = gisGroups();
        const kml = new DOMParser().parseFromString(gisKml(groups), 'application/xml');
        ok(!kml.querySelector('parsererror'), 'the KML parses');
        equal(kml.querySelector('Folder > name').textContent, 'ab & 日本 😀 <x>', 'name in the KML');
        equal(JSON.parse(gisGeoJson(groups)).features.filter(f => f.properties.kind === 'ray').length, 2, 'rays in the GeoJSON');
    });

    test('Metadata: altitude below sea level, long exposures', () => {
        const alt = (ref) => exifRows({ GPSAltitude: 430, GPSAltitudeRef: ref }).find(([k]) => k === 'Altitude')[1];
        equal([1, new Uint8Array([1]), { 0: 1 }, 0, new Uint8Array([0]), undefined].map(alt),
              ['-430 m', '-430 m', '-430 m', '430 m', '430 m', '430 m'], 'altitudes');
        equal([0.004, 0.25, 0.4, 0.8, 2.5].map(formatExposure), ['1/250s', '1/4s', '0.4s', '0.8s', '2.5s'], 'exposures');
    });

    /* ---------- map and page ---------- */
    test('Map keys keep working when the browser refuses to change the address', async () => {
        await replacing(window, 'requestAnimationFrame', () => (fn) => setTimeout(() => fn(performance.now()), 16), async () => {
            let calls = 0;
            await replacing(history, 'replaceState', () => () => { calls++; throw new DOMException('too often', 'SecurityError'); }, async () => {
                holdMapMove('panUp');
                await sleep(400);
                equal(calls, 0, 'address changes while moving');
                stopMapMove();
                await sleep(400);
                equal(calls, 1, 'address changes afterwards');
            });
            const before = map.getCenter().lat;
            holdMapMove('panUp');
            await sleep(200);
            stopMapMove();
            await sleep(50);
            ok(map.getCenter().lat !== before, 'the key still moves the map');
            equal(mapMove.frame, null, 'and stops when let go');
        });
    });

    test('Busy tile servers are asked once more, missing tiles are not', async () => {
        const answers = async (...codes) => {
            let calls = 0, result;
            // Only the tile asked for here counts: the map behind the tests fetches tiles as well
            await replacing(window, 'fetch', (fetch) => async (url, options) => !String(url).startsWith('https://example.invalid/') ? fetch.call(window, url, options) : new Response(new Blob(['x'], { type: 'image/png' }), { status: codes[Math.min(calls++, codes.length - 1)] }),
                async () => { result = await fetchTile('https://example.invalid/1', new AbortController().signal, false).then(t => t ? 'tile' : 'missing', e => e.message); });
            return [result, calls];
        };
        equal(await answers(404), ['missing', 1], '404');
        equal(await answers(503, 200), ['tile', 2], '503, then fine');
        equal(await answers(429), ['tile server busy', 2], '429 twice');
    });

    test('The first image has the first colour again after a reset', async () => {
        await loadPhoto();
        resetWorkspace(false);
        equal(sessions.map(s => s.colourIndex), [0], 'colours');
    });
})();
