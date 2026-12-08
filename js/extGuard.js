// Guards for another person's profile (households): only tasks, habits and logs can be edited there
// (js/household.js `editableKinds`); everything else is read-only. Small and dependency-light so any view can use it.
import { getExternal } from './store.js';
import { toast } from './ui.js';

/** Is another person's profile open instead of this device's own? */
export const externalOpen = () => !!getExternal();
/** True (with a short message) when `what` can't be changed because another person's profile is open. */
export function blockedExternal(what) {
  if (!getExternal()) return false;
  toast(`${what} can’t be changed in another person’s profile. Go back to your own profile first.`, { force: true });
  return true;
}
