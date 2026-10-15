/**
 * What: the program entry point, bundled to dist/cli.mjs.
 * Why: separate from cli.ts so tests can import main() without running it.
 * Sets process.exitCode instead of calling process.exit(), so pending output is flushed.
 */
import { main } from './cli';

process.exitCode = await main(process.argv.slice(2));
