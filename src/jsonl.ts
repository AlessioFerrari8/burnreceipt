/**
 * What: streams the lines of a (possibly huge) JSONL file as strings.
 * Why: Node's readline also splits on U+2028/U+2029, which appear raw inside
 * JSON strings in real transcripts (research 01 §3.10), and readFileSync would
 * blow up on GB-sized histories. So we read 1 MiB chunks and split on byte 0x0A only.
 */
import { open } from 'node:fs/promises';
import { CHUNK_BYTES, MAX_LINE_BYTES } from './constants';
import type { SourceStats } from './types';

const NEWLINE = 0x0a;

export async function* splitLines(
  path: string,
  sizeLimit: number,
  stats: SourceStats,
  chunkBytes = CHUNK_BYTES,
  maxLineBytes = MAX_LINE_BYTES,
): AsyncGenerator<string> {
  const file = await open(path, 'r');
  try {
    // Pieces of the current line. We keep bytes, not strings, and decode once per
    // line, so a multi-byte UTF-8 character split across two chunks is not broken.
    let pieces: Buffer[] = [];
    let pieceBytes = 0;
    let tooLong = false;

    const addPiece = (bytes: Buffer): void => {
      if (bytes.length === 0 || tooLong) return;
      pieceBytes += bytes.length;
      if (pieceBytes > maxLineBytes) {
        tooLong = true; // keep reading to the next newline, but stop storing
        pieces = [];
        return;
      }
      pieces.push(Buffer.from(bytes)); // copy: the read buffer is reused for the next chunk
    };

    const finishLine = (): string | null => {
      const wasTooLong = tooLong;
      const text = wasTooLong ? '' : Buffer.concat(pieces).toString('utf8');
      pieces = [];
      pieceBytes = 0;
      tooLong = false;
      if (wasTooLong) {
        stats.lines++;
        stats.skippedLines++;
        return null;
      }
      if (text.trim() === '') return null;
      stats.lines++;
      return text;
    };

    const buffer = Buffer.alloc(chunkBytes);
    let position = 0;
    // Stop at the size seen by stat(): a live session file keeps growing while we read it (spec §12).
    while (position < sizeLimit) {
      const want = Math.min(chunkBytes, sizeLimit - position);
      const { bytesRead } = await file.read(buffer, 0, want, position);
      if (bytesRead === 0) break; // the file shrank: stop quietly
      position += bytesRead;
      stats.bytes += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      let nl = chunk.indexOf(NEWLINE, start);
      while (nl !== -1) {
        addPiece(chunk.subarray(start, nl));
        const line = finishLine();
        if (line !== null) yield line;
        start = nl + 1;
        nl = chunk.indexOf(NEWLINE, start);
      }
      addPiece(chunk.subarray(start));
    }
    // Last line without a trailing newline: yield it; if it was cut mid-write,
    // JSON.parse fails in the adapter and the line is counted as skipped.
    const last = finishLine();
    if (last !== null) yield last;
  } finally {
    await file.close();
  }
}
