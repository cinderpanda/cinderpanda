// Ember's own name and icon in Windows. Until Ember is packaged it runs in Ember.exe, a copy of
// electron.exe with another description (scripts/brand.mjs). It still has Electron's icon inside, which
// Windows would show in the taskbar.
import { app, shell, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const APP = 'ember.desktop';
const ACTIVATOR = '{5E0B6F53-6C0D-4C1B-9B8E-3B1C7B0E5D21}'; // stays the same, or Electron makes its shortcut anew each time

// Electron counts every program that isn't called electron.exe as packaged, so app.isPackaged is no help here.
const packaged = () => !process.defaultApp;
const command = (root: string) => ({ target: process.execPath, args: packaged() ? '' : `"${root}"` });
export const iconOf = (root: string) => join(root, 'assets', 'icon.ico');

export function introduce() {
  app.setAppUserModelId(APP);
  app.setToastActivatorCLSID(ACTIVATOR);
}

// The taskbar looks for a shortcut with the identity of a window, and takes the icon from there.
// Electron makes such a shortcut for notifications, with its own icon. So the window gets an identity
// that only it has, and says itself which icon to use and how to start it again once it is pinned.
export function dress(win: BrowserWindow, root: string) {
  const { target, args } = command(root);
  win.setAppDetails({ appId: `${APP}.window`, appIconPath: iconOf(root), appIconIndex: 0, relaunchCommand: `"${target}" ${args}`.trim(), relaunchDisplayName: 'Ember' });
}

// The shortcut Electron made in the start menu: with Ember's icon, and starting Ember instead of an
// empty Electron. Only the one that is Ember's own is touched.
export function mendShortcut(root: string, programs = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')): boolean {
  const path = join(programs, 'Electron.lnk');
  if (packaged() || !existsSync(path)) return false;
  try {
    const now = shell.readShortcutLink(path);
    const { target, args } = command(root);
    // Shortcuts from before Ember.exe start electron.exe, which lies next to it.
    const ours = [target, join(dirname(target), 'electron.exe')].map((p) => p.toLowerCase());
    if (now.appUserModelId !== APP || !ours.includes(now.target.toLowerCase())) return false;
    if (now.target.toLowerCase() === ours[0] && now.icon === iconOf(root) && now.args === args && now.toastActivatorClsid === ACTIVATOR) return true;
    return shell.writeShortcutLink(path, 'update', { target, args, cwd: root, description: 'Ember', icon: iconOf(root), iconIndex: 0, appUserModelId: APP, toastActivatorClsid: ACTIVATOR });
  } catch { return false; } // only looks are at stake
}
