// One-time clean-up: task photos were removed in 2.8.0, so the photo store on this device is deleted.
// Remove this file (and its call in app.js) in the cleanup release, once every device has opened 2.8.0.
export function dropPhotoStore() {
  try { indexedDB.deleteDatabase('dailyTracker-files'); } catch { /* storage unavailable: nothing to delete */ }
}
