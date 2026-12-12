// The app's API search scoring is an ES module shared with the UI (lib/search/apiSearch.mjs). CommonJS code loads it with a dynamic import,
// which works in every Electron version (require() of an ES module does not), and keeps it after the first load.
let loaded = null;
const load = () => { if (!loaded) loaded = import('../search/apiSearch.mjs'); return loaded; };
module.exports = { load };
