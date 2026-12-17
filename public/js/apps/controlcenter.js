// Control Center as an app (Launchpad, Spotlight, `open controlcenter`): opens the same panel as the menu-bar
// button, so there is one place for quick toggles. The app has no window, so its process exits right away.
import { controlCenter } from '../shell/panels.js';

export default { async main() { setTimeout(() => controlCenter(), 0); } };
