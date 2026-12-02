import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tls.customer',
  appName: 'That Laundry Shop',
  webDir: 'public',
  server: {
    url: 'https://app.thatlaundryshop.com/portal',
    cleartext: true
  },
  android: {
    useLegacyBridge: true
  }
};

export default config;
