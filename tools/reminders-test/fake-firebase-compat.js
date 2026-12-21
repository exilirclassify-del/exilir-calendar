/* Stand-in for the Firebase compat SDK (app + auth + firestore 10.x) for tests only.
 * Served in place of https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js; the auth and
 * firestore scripts get an empty body. Everything is made up and kept in this page's memory.
 * Set before the page loads (addInitScript): window.__FAKE = { user: {uid} | null, signInAs: {uid}, docs: { "calendars/<uid>": {...} } }
 * Optional: authDelay (ms before the first sign-in state arrives, like the real SDK); persist (the documents are kept in
 * localStorage key __fakeDocs, so they survive a reload in the same browser context).
 * Every write is recorded in window.__writes as { op, path, data, merge } (FieldValue sentinels as "<delete>" / "<serverTimestamp>"). */
(function () {
    var cfg = window.__FAKE || {};
    var writes = (window.__writes = []);
    var docs = (window.__docs = {});
    Object.keys(cfg.docs || {}).forEach(function (k) { docs[k] = JSON.parse(JSON.stringify(cfg.docs[k])); });
    if (cfg.persist) try { var kept = JSON.parse(localStorage.getItem('__fakeDocs') || 'null'); if (kept) Object.keys(kept).forEach(function (k) { docs[k] = kept[k]; }); } catch (e) {}
    function keep() { if (cfg.persist) try { localStorage.setItem('__fakeDocs', JSON.stringify(docs)); } catch (e) {} }
    var DEL = { sentinel: 'delete' }, TS = { sentinel: 'serverTimestamp' };
    function ser(v) {
        return JSON.parse(JSON.stringify(v, function (k, x) { if (x === DEL) return '<delete>'; if (x === TS) return '<serverTimestamp>'; return x; }));
    }
    function snap(path) {
        var d = docs[path];
        return { exists: !!d, id: path.split('/').pop(), data: function () { return d ? JSON.parse(JSON.stringify(d)) : undefined; } };
    }
    function docRef(col, id) {
        var path = col + '/' + id;
        return {
            id: id, path: path,
            get: function () { return Promise.resolve(snap(path)); },
            set: function (data, opts) {
                var merge = !!(opts && opts.merge);
                writes.push({ op: 'set', path: path, data: ser(data), merge: merge });
                if (cfg.failWrites) return Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
                var cur = merge && docs[path] ? docs[path] : {};
                var plain = ser(data);
                Object.keys(data).forEach(function (k) { if (data[k] === DEL) delete cur[k]; else cur[k] = plain[k]; });
                docs[path] = cur;
                keep();
                return Promise.resolve();
            },
            update: function (data) { return this.set(data, { merge: true }); },
            delete: function () { writes.push({ op: 'delete', path: path }); delete docs[path]; keep(); return Promise.resolve(); },
        };
    }
    var emptySnap = { forEach: function () {}, docs: [], size: 0, empty: true };
    function collection(c) {
        var q = {
            orderBy: function () { return q; }, limit: function () { return q; }, where: function () { return q; },
            onSnapshot: function (cb) { setTimeout(function () { cb(emptySnap); }, 0); return function () {}; },
            get: function () { return Promise.resolve(emptySnap); },
            doc: function (id) { return docRef(c, id); },
            add: function (data) { writes.push({ op: 'add', path: c, data: ser(data) }); return Promise.resolve({ id: 'x' }); },
        };
        return q;
    }
    var db = { collection: collection };
    function mkUser(u) { return u ? { uid: u.uid, displayName: u.displayName || 'Test User', photoURL: '', email: null } : null; }
    var user = mkUser(cfg.user), listeners = [];
    var auth = {
        get currentUser() { return user; },
        onAuthStateChanged: function (cb) { listeners.push(cb); setTimeout(function () { cb(user); }, cfg.authDelay || 0); return function () {}; },
        signInWithPopup: function () { user = mkUser(cfg.signInAs || { uid: 'test-uid-1' }); listeners.forEach(function (cb) { cb(user); }); return Promise.resolve({ user: user }); },
        signOut: function () { user = null; listeners.forEach(function (cb) { cb(null); }); return Promise.resolve(); },
    };
    var authFn = function () { return auth; };
    authFn.GoogleAuthProvider = function () {};
    var fsFn = function () { return db; };
    fsFn.FieldValue = { serverTimestamp: function () { return TS; }, delete: function () { return DEL; } };
    window.firebase = { __fake: true, initializeApp: function () { return {}; }, auth: authFn, firestore: fsFn };
})();
