/* Runs the OLD shipped mobile app's own request code (thunks, Redux store, logistics http +
 * session helpers) in Node, read-only. Nothing in sibmba-tasker-mobile-app is changed: this
 * config lives outside it, points rootDir at it, and keeps jest's cache in the OS temp dir.
 * Run (from anywhere):  node e2e/logistics/old-app/run.js <input.json> <output.json>  */
const path = require("path");

const MOBILE = process.env.OLD_APP_DIR || path.resolve(__dirname, "../../../../sibmba-tasker-mobile-app");
const HERE = __dirname;

module.exports = {
  rootDir: MOBILE,
  roots: [HERE],
  testMatch: [path.join(HERE, "*.harness.js")],
  testEnvironment: "node",
  cacheDirectory: path.join(require("os").tmpdir(), "simba-old-app-jest"),
  globals: { __DEV__: false },
  transform: {
    "\\.[jt]sx?$": ["babel-jest", { configFile: path.join(MOBILE, "babel.config.js") }],
  },
  transformIgnorePatterns: ["/node_modules/(?!(redux-persist)/)"],
  moduleDirectories: ["node_modules", path.join(MOBILE, "node_modules")],
  moduleNameMapper: {
    "Themes/appConstants$": path.join(HERE, "stubs/appConstants.js"),
    "^@react-native-async-storage/async-storage$": path.join(
      MOBILE,
      "node_modules/@react-native-async-storage/async-storage/jest/async-storage-mock.js"
    ),
  },
  watchman: false,
  haste: { retainAllFiles: false },
  modulePathIgnorePatterns: [path.join(MOBILE, "android"), path.join(MOBILE, "ios")],
};
