import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tls.rider',
  appName: 'ThatLaundryShop',
  webDir: 'public',
  server: {
    url: 'https://app.thatlaundryshop.com/rider',
    cleartext: false,
    errorPath: 'rider-offline.html'
  },
  plugins: {
    CapacitorCookies: {
      enabled: true
    }
  },
  android: {
    useLegacyBridge: true
  }
};

export default config;
