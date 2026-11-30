/* Runs before the app. The tests open the real app code, which shares its storage with every
   TracePoint page of this site. Here it gets a storage of its own, so the saved work and the settings
   of the real app cannot be read, changed or deleted. runner.js checks this before any test runs. */
(() => {
    const TEST_DB = 'tracepoint-test';

    // Settings: in memory only
    const values = new Map();
    Object.defineProperty(window, 'localStorage', { value: {
        isTest: true,
        getItem:    (k) => values.has(String(k)) ? values.get(String(k)) : null,
        setItem:    (k, v) => { values.set(String(k), String(v)); },
        removeItem: (k) => { values.delete(String(k)); },
        clear:      () => values.clear()
    } });

    // Saved work: every database this page opens is the test database
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) { return open.call(this, TEST_DB, version); };
    IDBFactory.prototype.deleteDatabase = ((del) => function () { return del.call(this, TEST_DB); })(IDBFactory.prototype.deleteDatabase);

    // The autosave lock: the tests neither wait for an open TracePoint tab nor keep one waiting
    if (navigator.locks) {
        const request = LockManager.prototype.request;
        LockManager.prototype.request = function (name, ...rest) { return request.call(this, 'test:' + name, ...rest); };
    }

    // Autosave switched off in a real tab is none of the tests' business
    window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true);

    // Questions are answered with yes, and exports do not download anything
    window.confirm = () => true;
    HTMLAnchorElement.prototype.click = function () {};

    window.TEST_DB = TEST_DB;
})();
