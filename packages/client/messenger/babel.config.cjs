// Expo's preset, without Fast Refresh for the shared packages. Fast Refresh names every function passed to a call
// that initialises a PascalCase constant (`_c`, `_c2`, ...), and the contracts pass their ArkType predicates that way
// (`MemoryContent = type("string").narrow(...)`). ArkType keys compiled predicates by function name and numbers
// repeats (`_c`, `_c1`, ...), so in a debug build one predicate took another's name and the app's checks ran the
// wrong one: every memory read failed to parse and no memory sparkle showed (DR-21). Those modules hold no
// components, so Fast Refresh has nothing to keep there.
const SHARED = /[\\/]packages[\\/](common|server)[\\/]/;
// The preset Expo uses when a project has no Babel config of its own (`@expo/metro-config`).
const expoPreset = require("expo/internal/babel-preset");

module.exports = function config(api) {
  api.cache(true);
  return {
    presets: [expoPreset],
    overrides: [
      {
        // A function, not a pattern: Metro also loads this config without a file name, for its cache key.
        test: (filename) => filename !== undefined && SHARED.test(filename),
        presets: [[expoPreset, { enableReactFastRefresh: false }]],
      },
    ],
  };
};
