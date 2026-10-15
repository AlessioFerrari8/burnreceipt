/**
 * What: opens receipt.png with the system image viewer (--open).
 * Why: the only file allowed to use child_process (the offline test enforces it).
 * No shell is used, except cmd's built-in `start` on Windows.
 */
import { spawn } from 'node:child_process';

export function openCommand(path: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [path]];
  // The empty argument is start's window title, so paths with spaces are not taken as the title.
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', path]];
  return ['xdg-open', [path]];
}

export function openFile(path: string, platform: NodeJS.Platform = process.platform): void {
  const [command, args] = openCommand(path, platform);
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {
    // No viewer installed: the path is already printed, so stay quiet.
  });
  child.unref();
}
