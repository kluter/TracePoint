/* Opens the app from ../index.html inside this page and runs the tests on it. Classic scripts share
   their top level, so the tests use the app's own functions and state directly: nothing in the app is
   there only for them.

   ?seed=1001&runs=1&steps=300   runs only these random actions (a failed run gives this link) */
window.T = (() => {
    const tests = [];
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    async function until(fn, what = 'a condition', ms = 5000) {
        const end = performance.now() + ms;
        while (!fn()) {
            if (performance.now() > end) throw new Error(`Waited too long for ${what}`);
            await sleep(4);
        }
    }

    const show = (v) => { try { return JSON.stringify(v) ?? String(v); } catch (err) { return String(v); } };
    function ok(value, what) { if (!value) throw new Error(what); }
    function equal(is, want, what) { if (show(is) !== show(want)) throw new Error(`${what}: expected ${show(want)}, got ${show(is)}`); }
    function near(is, want, by, what) { if (!(Math.abs(is - want) <= by)) throw new Error(`${what}: expected ${want} ± ${by}, got ${is}`); }

    /* Random numbers that are the same for the same seed (mulberry32) */
    function random(seed) {
        let a = seed >>> 0;
        const rnd = () => {
            a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
        const int = (n) => Math.floor(rnd() * n);
        const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
        return { rnd, int, one: (list) => list[int(list.length)], gauss };
    }

    /* ---- acting like a person ---- */
    function mouse(type, node, x, y, buttons = 1) {
        node.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true, cancelable: true, view: window }));
    }
    function key(code, extra = {}) {
        const k = { Delete: 'Delete', Escape: 'Escape' }[code] || code.replace(/^(Key|Digit)/, '').toLowerCase();
        document.body.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true, cancelable: true, ...extra }));
    }
    const onPhoto = (x, y) => {
        const r = container.getBoundingClientRect(), v = sess().view;
        return [r.left + v.tx + x * v.scale, r.top + v.ty + y * v.scale];
    };
    function clickPhoto(x, y) {
        const [px, py] = onPhoto(x, y);
        mouse('mousedown', canvas, px, py);
        mouse('mouseup', canvas, px, py, 0);
        mouse('click', canvas, px, py, 0);
    }
    function clickMap(lat, lng) {
        map.fire('click', { lngLat: new maplibregl.LngLat(lng, lat), point: { x: 5, y: 5 }, originalEvent: new MouseEvent('click') });
    }
    /* Press the mouse on the first map marker and move it a little; returns a function that lets go */
    function dragMarker() {
        const node = sess().mapObjects.geoMarkers.flat()[0].getElement(), b = node.getBoundingClientRect();
        const x = b.x + b.width / 2, y = b.y + b.height / 2;
        mouse('mousedown', node, x, y);
        mouse('mousemove', map.getCanvas(), x + 10, y + 10);
        mouse('mousemove', map.getCanvas(), x + 20, y + 15);
        return () => mouse('mouseup', map.getCanvas(), x + 20, y + 15, 0);
    }

    /* ---- setting the scene ---- */
    function photo(name = 'photo.png', w = 400, h = 300) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').fillRect(0, 0, w, h);
        return new Promise(res => c.toBlob(b => res(new File([b], name, { type: 'image/png' }))));
    }
    async function loadPhoto(name) {
        const before = sessions.filter(s => s.imgElement).length;
        openImageFile(await photo(name));
        await until(() => sessions.filter(s => s.imgElement).length > before, 'the photo');
    }
    /* Lines of the active image: [x, [lat, lng] or null, [lat, lng] or null] */
    function setLines(list) {
        const s = sess();
        s.lines.forEach((_, i) => clearMapObjectsForLine(i));
        s.mapObjects.geoMarkers = [];
        s.lines = list.map(([x, ...geo]) => ({ x, pristine: false, points: geo.map((g, i) => ({ y: 60 + i * 170, geo: g && { lat: g[0], lng: g[1] } })) }));
        s.lines.forEach((_, i) => rebuildMapForLine(i));
        recomputeIntersection();
        render(); updateUI();
    }

    const store = {
        session: () => autosaveTx('readonly', s => s.get('session')),
        keys:    () => autosaveTx('readonly', s => s.getAllKeys()),
        photos:  async () => (await store.keys()).filter(k => k !== 'session').length,
        put:     (session, images = {}) => autosaveTx('readwrite', s => {
            s.clear();
            if (session != null) s.put(session, 'session');
            Object.entries(images).forEach(([id, file]) => s.put(file, 'img:' + id));
        })
    };
    /* Write now instead of after the pause, and wait until it is done (photos are a write of their own) */
    async function saveNow() {
        autosaveWrite();
        await store.keys();
        await sleep(15);
        await store.keys();
    }

    /* Every test starts from here: one empty image, nothing saved, autosave on */
    async function fresh() {
        clearMeasure();
        setKeyLayout('photo');
        autosaveOn = autosaveReady = autosaveOwner = true;
        autosavePaused = autosaveWarned = false;
        resetWorkspace(false);
        state.mode = 'idle';
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
        await autosaveClearStore();
        await sleep(10);
        await autosaveClearStore();
        document.getElementById('version-modal')?.style.setProperty('display', 'none');
        document.querySelectorAll('.toast-item').forEach(t => t.remove());
        toastCounts.clear();
        stopSpin();
        jumpTo({ lat: 52.01, lng: 13.01 }, 14);
    }
    /* Put something else in place of a function for a while */
    async function replacing(owner, name, fn, body) {
        const own = Object.getOwnPropertyDescriptor(owner, name), old = owner[name];
        owner[name] = fn(old);
        try { return await body(); }
        finally { if (own) Object.defineProperty(owner, name, own); else delete owner[name]; }
    }

    /* ---- loading ---- */
    const script = (src, type) => new Promise((resolve, reject) => {
        const s = document.createElement('script');
        if (type) s.type = type;
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error('Could not load ' + src));
        document.head.appendChild(s);
    });

    async function loadApp() {
        const res = await fetch('../index.html');
        if (!res.ok) throw new Error('Could not load ../index.html');
        const page = new DOMParser().parseFromString(await res.text(), 'text/html');
        page.querySelectorAll('script').forEach(s => s.remove());
        page.querySelectorAll('[src]').forEach(n => n.setAttribute('src', '../' + n.getAttribute('src')));
        document.body.append(...page.body.childNodes);
        buildPanel();
        await script('../js/maplibre-loader.js', 'module');
        await script('../js/exifr.min.js');
        await script('../js/script.js');
        // The one check that everything else relies on
        ok(localStorage.isTest, 'The settings are not separate from the app: nothing was run');
        equal((await openAutosaveDb()).name, window.TEST_DB, 'The saved work is not separate from the app, nothing was run. Database');
        status('Waiting for the map: keep this tab visible…');
        await until(() => mapReady && autosaveReady, 'the map (is this tab visible?)', 60000);
        stopSpin();
        await script('regression.js');
        await script('random.js');
    }

    /* ---- panel ---- */
    let list, statusLine;
    function buildPanel() {
        const panel = document.createElement('section');
        panel.id = 'test-panel';
        panel.innerHTML = '<header><div id="test-status"></div><div>Own storage, no map server: your saved work is safe. Keep this tab visible.</div></header>' +
            '<ul id="test-list"></ul><footer><button type="button" id="test-again">Run again</button>' +
            '<button type="button" id="test-long">Long random run</button></footer>';
        document.body.appendChild(panel);
        list = panel.querySelector('#test-list');
        statusLine = panel.querySelector('#test-status');
        panel.querySelector('#test-again').onclick = () => run();
        panel.querySelector('#test-long').onclick = () => run({ only: 'random', seed: 1 + Math.floor(Math.random() * 1e6), runs: 60 });
    }
    function status(text, cls = '') { statusLine.textContent = text; statusLine.className = cls; }
    function report(name, error) {
        const li = document.createElement('li');
        li.className = error ? 'bad' : 'ok';
        li.textContent = name;
        if (error) {
            const pre = document.createElement('pre');
            pre.textContent = error.message;
            li.appendChild(pre);
        }
        list.appendChild(li);
        li.scrollIntoView({ block: 'nearest' });
    }

    /* ---- running ---- */
    let running = false;
    async function run({ only = null, seed = 1, runs = 10, steps = 250 } = {}) {
        if (running) return;
        running = true;
        list.innerHTML = '';
        const result = window.testResult = { done: false, passed: 0, failed: [] };
        const todo = tests.filter(t => !only || t.group === only);
        const began = performance.now();
        // An error outside the test's own calls (in an event handler, say) fails the test too
        let stray = null;
        const onError = (e) => { stray = stray || new Error('Uncaught: ' + (e.message || e.reason?.message)); e.preventDefault(); };
        window.addEventListener('error', onError);
        window.addEventListener('unhandledrejection', onError);
        for (const [i, t] of todo.entries()) {
            status(`${i + 1} of ${todo.length}: ${t.name}…`);
            stray = null;
            let error = null;
            try { await fresh(); await t.fn({ seed, runs, steps, progress: status }); }
            catch (err) { error = err; }
            error = error || stray;
            if (error) result.failed.push({ name: t.name, message: error.message }); else result.passed++;
            report(t.name, error);
        }
        await fresh().catch(() => {});
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onError);
        result.done = true;
        result.seconds = Math.round((performance.now() - began) / 1000);
        status(result.failed.length ? `${result.failed.length} failed, ${result.passed} passed (${result.seconds} s)`
                                    : `All ${result.passed} passed (${result.seconds} s)`, result.failed.length ? 'bad' : 'ok');
        running = false;
    }

    (async () => {
        try {
            await loadApp();
            const q = new URLSearchParams(location.search), num = (k, d) => q.has(k) ? Math.max(1, Math.floor(+q.get(k)) || d) : d;
            await run(q.has('seed') ? { only: 'random', seed: num('seed', 1), runs: num('runs', 1), steps: num('steps', 250) } : {});
        } catch (err) {
            window.testResult = { done: true, passed: 0, failed: [{ name: 'start', message: err.message }] };
            if (statusLine) status(err.message, 'bad'); else document.body.textContent = err.message;
        }
    })();

    return {
        test: (name, fn, group = 'regression') => tests.push({ name, fn, group }),
        ok, equal, near, sleep, until, show, random, mouse, key, onPhoto, clickPhoto, clickMap, dragMarker,
        photo, loadPhoto, setLines, store, saveNow, replacing
    };
})();
