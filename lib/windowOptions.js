// The top bar is 56px tall on macOS (ui/src/styles/layout.css) and the traffic lights are 12px circles 20px apart, so they
// start 22px from the top to sit on the bar's centre line, level with the logo and the search box. The bar leaves the
// room: lights end at 18 + 52 = 70px and the brand starts at 88px.
const MAC_TOPBAR_HEIGHT = 56;
const MAC_LIGHT_SIZE = 12;
const MAC_TRAFFIC_LIGHT_POSITION = { x: 18, y: (MAC_TOPBAR_HEIGHT - MAC_LIGHT_SIZE) / 2 };

function platformWindowOptions(platform, dark) {
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { ...MAC_TRAFFIC_LIGHT_POSITION },
    };
  }
  if (platform === 'win32') {
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: dark ? '#171B22' : '#F6F7F9',
        symbolColor: dark ? '#A3ADBD' : '#526071',
        height: 48,
      },
      autoHideMenuBar: true,
    };
  }
  return {};
}

module.exports = { platformWindowOptions, MAC_TOPBAR_HEIGHT, MAC_LIGHT_SIZE, MAC_TRAFFIC_LIGHT_POSITION };
