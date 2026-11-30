# Tests

Open `tests/index.html` through a local web server (not as a file), for example VS Code's Live Server. The tests start by themselves and show the result in a panel. Keep the tab visible: browsers slow down tabs in the background, and the map needs to be drawn once. A run takes about a minute. There is nothing to install.

They run the real app code from `index.html` and `js/`, not a copy.

**Your saved work is safe.** The page gives the app separate storage before any of its code runs (`isolate.js`): settings in memory, a database called `tracepoint-test` and an autosave lock of its own. Before the first test, the page checks that its settings and database are separate, and otherwise runs nothing. It contacts no map servers.

## Two kinds of tests

- **`regression.js`: one test per thing that must not break again.** Lines and points, the position and the ellipse, autosave (including every combination of two tabs with different work), coordinates and links, session files and exports.
- **`random.js`: random actions, with rules checked after every one.** It clicks, drags and uses keys as a person could, and after each action checks for example that every map marker matches a point, that undo missed nothing and that the position is up to date. A run that hardly reaches important situations (a marker drag, an ellipse, five lines, …) fails, because it would prove little.

Random runs can be repeated: the same seed gives the same actions. A failure shows its seed and a link that repeats it, such as `tests/index.html?seed=3&runs=1&steps=250`. **Long random run** does 60 runs from a new starting seed. Mouse positions depend on the layout, so repeat a failure in a window of the same size.

## When to run them

- **Before each release:** a normal run and one long random run.
- **After any change to autosave:** also try it by hand in two real tabs. The tests act out the second tab inside one page.

## When fixing a bug

1. Add a test to `regression.js` that shows the bug.
2. Run it **before** the fix. It must fail, and for the right reason.
3. Fix the bug. All tests must pass.
4. Ask which rule in `random.js` would have caught it. If there is one, add it: it may find similar bugs too. That is how the `F`, then `Del` bug was found.

If a test fails only sometimes, fix the test or find out why. Do not just run it again.

## What they do not cover

How things look, real map and tile servers, Wayback, street-level imagery, touch, very large photos, storage that is really full, and how well results match real photos. To cover Firefox and Safari, run the page there too.
