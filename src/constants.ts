/**
 * What: every name, URL and default number the app uses.
 * Why: renaming the project must be a one-file change (spec §3), and every
 * magic number needs a visible origin. Nothing else in src/ may contain the
 * app name (test/constants.test.ts enforces it).
 */

export const APP_NAME = 'burnreceipt';
export const APP_TAGLINE = 'your agent month, itemized';
// The npm package: "burnreceipt" was refused as too close to "burn-receipt". The command it
// installs is still APP_NAME. Must equal package.json "name" (checked by test/constants.test.ts).
export const PACKAGE_NAME = `${APP_NAME}-cli`;
export const NPX_COMMAND = `npx ${PACKAGE_NAME}`;
export const REPO_URL = 'https://github.com/AlessioFerrari8/burnreceipt';
// Must equal package.json "version" (checked by test/constants.test.ts).
export const VERSION = '0.2.0';
export const DISCLAIMER = 'Not affiliated with Anthropic.';

// Claude Code deletes transcripts after cleanupPeriodDays (default 30), so a month is what most users have.
export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 3650;
export const RETENTION_DAYS = 30;
// Research 01 §4: a 5 minute idle cut gave 70.6 h; results are stable between 2 and 10 minutes.
export const DEFAULT_IDLE_MS = 5 * 60_000;
export const DAY_MS = 86_400_000;
// "Late night" is 00:00-04:59 local time (spec §7 stat 8 and persona rule 1).
export const NIGHT_END_HOUR = 5;

// Research 03: 1 MiB chunks + manual split on 0x0A = ~2.7 s/GB; a single line above 64 MiB is skipped (spec §12).
export const CHUNK_BYTES = 1024 * 1024;
export const MAX_LINE_BYTES = 64 * 1024 * 1024;
// Rough English average; used only for "the model wrote N times more than you".
export const CHARS_PER_TOKEN = 4;
// Monospace receipt width: 40 columns of JetBrains Mono at 26 px fit the 800 px paper (spec §8.3).
export const RECEIPT_COLS = 40;
// Warn about unreadable lines only above 1% (spec §12): one truncated live line is normal.
export const SKIPPED_WARN_RATIO = 0.01;
export const DEFAULT_OUT_DIR = APP_NAME;
