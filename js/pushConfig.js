// Optional push server for reminders that arrive while the app is closed (see server/README.md).
// Leave both empty to keep the app fully local: everything push-related stays hidden.
// They can also be set (or overridden) in Settings › Advanced, without editing code.
export const PUSH_SERVER_URL = 'https://daily-tracker-push.michael-matusik-jr.workers.dev'; // e.g. 'https://daily-tracker-push.yourname.workers.dev'
export const VAPID_PUBLIC_KEY = 'BLUUImAraYEnOXAgkaumD_1sm9xEfv9e0vqsmUdwx3T47-iXf9wk3UdU882945seztFLYXctviepwysKYvQTbLA'; // the public key printed by `npm run gen-vapid`
// The server's REGISTER_KEY is deliberately NOT configurable here (this file is public):
// enter it in Settings › Advanced on each device.
// Google sign-in (optional, SYNC.md › Google sign-in): the app's OAuth client ID (public, not a secret) and the
// app addresses it's registered for in Google Cloud ("Authorized JavaScript origins"). Empty ID = no Google button.
export const GOOGLE_CLIENT_ID = '553538116985-845ndc6n2f9uq8nefmc6klh1hgd4hdt0.apps.googleusercontent.com';
export const GOOGLE_ORIGINS = ['https://michaelmatusikjr.github.io'];
