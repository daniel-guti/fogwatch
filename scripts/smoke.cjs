// Checks that the SmartSpectra native runtime loads inside Electron. Does not open the camera.
const { app } = require('electron');

app.whenReady().then(() => {
  try {
    const sdk = require('@smartspectra/node-sdk');
    require('@smartspectra/node-sdk/main');
    console.log('SMOKE OK electron', process.versions.electron, 'sdk', sdk.SmartSpectraSDK.version ?? 'loaded');
  } catch (e) {
    console.log('SMOKE FAIL', e && e.message);
    process.exitCode = 1;
  }
  app.quit();
});
