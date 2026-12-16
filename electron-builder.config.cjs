const release = require('./release.config.json');

module.exports = {
  ...release.installer,
  // After signing, a build that must be notarised is checked against Gatekeeper (build/notarize.js; only when REQZEN_REQUIRE_NOTARIZE=1).
  afterSign: require('node:path').join(__dirname, 'build', 'notarize.js'),
  productName: release.productName,
  extraMetadata: {
    version: release.version
  }
};
