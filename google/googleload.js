/* ============================================================
   GOOGLE LOADER – shared by the pages that run Google's code in a frame (google3d.html, googlestreet.html)
   ============================================================ */
const googleLoader = {
    onError: () => {},   // set by the page: gets Google's code for what is wrong, such as InvalidKeyMapError

    load(key, language) {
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
};

/* Google reports a rejected key or a used-up limit for the 3D map only on the console (checked 2026-12:
   gm_authFailure and gmp-error stay silent, and it can take half a minute) */
{
    const consoleError = console.error;
    console.error = (...args) => {
        consoleError.apply(console, args);
        const m = /Google Maps JavaScript API error: (\w+)/.exec(args.map(String).join(' '));
        if (m) googleLoader.onError(m[1]);
    };
    window.gm_authFailure = () => googleLoader.onError('AuthFailure');
}
