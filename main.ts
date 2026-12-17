// Bulk IBAN checksum validator.
//
// Reads the only file in /input (<id>.in) and writes /output/<id>.out with
// one answer line per input line: "CC VALID" or "CC INVALID", where CC is
// the first two characters after spaces are stripped and the line is
// upper-cased (XX when they are not both ASCII letters A-Z).
//
// A line is valid when, after stripping spaces (U+0020) and upper-casing,
// it is 15-34 characters, matches /^[A-Z]{2}\d{2}[A-Z0-9]+$/, and moving
// the first four characters to the end (letters A-Z becoming 10-35) gives
// an integer that is 1 mod 97. No country list is checked.
//
// Speed: one pass over the raw input bytes, no decoding, splitting,
// regular expressions or per-line allocations.
//   * A 256-entry table classifies every byte at once: digit value 0-9,
//     letter value 10-35 (lower case folded in), space, newline, or
//     other. Bytes >= 128 (UTF-8 bytes of non-ASCII letters) are "other":
//     such a character is never a leading ASCII letter and never matches
//     the pattern, exactly as required, and counting its bytes only ever
//     makes an already-invalid line longer.
//   * The mod-97 remainder is a table transition, NEXT[(rem << 6) + value]
//     (stride 64, so indexing is a shift), precomputed for every remainder
//     and character value, so the inner loop does no division. It accumulates over the body (characters
//     5..end) as bytes arrive; the first four characters, which the
//     rearrangement moves to the end, fold in when the line ends.
//   * Answers are written byte by byte into one preallocated buffer
//     (grown by doubling only if short lines overflow the estimate), so
//     there are no answer strings to build or join.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';

// Byte classification: 0-9 digit value, 10-35 letter value (A=10 .. Z=35,
// a-z folded to the same), -1 other, -2 space, -3 newline.
const CLS = new Int8Array(256).fill(-1);
for (let d = 0; d < 10; d++) CLS[48 + d] = d;
for (let l = 0; l < 26; l++) {
  CLS[65 + l] = 10 + l;
  CLS[97 + l] = 10 + l;
}
CLS[32] = -2;
CLS[10] = -3;

// Mod-97 transition: NEXT[(rem << 6) + v] is the remainder after appending
// a character of value v (one decimal digit for v < 10, two for letters).
const NEXT = new Uint8Array(97 * 64);
for (let rem = 0; rem < 97; rem++) {
  for (let v = 0; v < 36; v++) {
    NEXT[(rem << 6) + v] = v < 10 ? (rem * 10 + v) % 97 : (rem * 100 + v) % 97;
  }
}

const name = readdirSync('/input')[0];
const id = name.endsWith('.in') ? name.slice(0, -3) : name;
const raw = readFileSync('/input/' + name);
let buf = new Uint8Array(raw.buffer, raw.byteOffset, raw.length);
let n = buf.length;
if (n > 0 && buf[n - 1] !== 10) {
  // A final line without an LF still gets an answer: append a sentinel
  // newline so the loop needs no end check. (The brief promises a final
  // LF, so this copy is not expected to run on graded inputs.)
  const grown = new Uint8Array(n + 1);
  grown.set(buf);
  grown[n] = 10;
  buf = grown;
  n++;
}

// Output estimate: an answer is 9 or 11 bytes for a line that is usually
// longer than that; doubling covers inputs of very short lines.
let out = Buffer.allocUnsafe(Math.max(1024, n >> 1));
let o = 0;

// Per-line state.
let pos = 0; // stripped characters seen so far
let c0 = 0; // first character as a byte, if it is an ASCII letter
let c1 = 0; // second character likewise
let f0 = 0, f1 = 0, f2 = 0, f3 = 0; // values of the first four characters
let rem = 0; // mod-97 remainder over the body characters seen so far
let ok = true; // pattern still matched so far

for (let i = 0; i < n; i++) {
  const v = CLS[buf[i]];
  if (v >= 0) {
    if (pos >= 4) {
      // Body character (the common case): fold it into the remainder.
      // The remainder is updated even after the pattern has failed or
      // the line has grown past 34 characters, so this path is
      // branch-free; it is only read back for lines that stayed valid
      // and within length, both checked at end of line.
      pos++;
      rem = NEXT[(rem << 6) + v];
    } else {
      pos++;
      if (pos <= 2) {
        // Leading characters must be letters; remember them for the CC.
        if (v >= 10) {
          if (pos === 1) c0 = v + 55;
          else c1 = v + 55;
        } else {
          ok = false;
        }
        if (pos === 1) f0 = v;
        else f1 = v;
      } else {
        // Check digits must be digits.
        if (v >= 10) ok = false;
        if (pos === 3) f2 = v;
        else f3 = v;
      }
    }
  } else if (v === -3) {
    // End of line: fold the first four characters in last, as the
    // rearrangement prescribes, then write the answer.
    let valid = ok && pos >= 15 && pos <= 34;
    if (valid) {
      let r = NEXT[(rem << 6) + f0];
      r = NEXT[(r << 6) + f1];
      r = NEXT[(r << 6) + f2];
      r = NEXT[(r << 6) + f3];
      valid = r === 1;
    }
    if (o + 11 > out.length) {
      const grown = Buffer.allocUnsafe(out.length * 2);
      out.copy(grown, 0, 0, o);
      out = grown;
    }
    if (c0 !== 0 && c1 !== 0) {
      out[o] = c0;
      out[o + 1] = c1;
    } else {
      out[o] = 88; // X
      out[o + 1] = 88;
    }
    out[o + 2] = 32; // space
    if (valid) {
      out[o + 3] = 86; // V
      out[o + 4] = 65; // A
      out[o + 5] = 76; // L
      out[o + 6] = 73; // I
      out[o + 7] = 68; // D
      out[o + 8] = 10;
      o += 9;
    } else {
      out[o + 3] = 73; // I
      out[o + 4] = 78; // N
      out[o + 5] = 86; // V
      out[o + 6] = 65; // A
      out[o + 7] = 76; // L
      out[o + 8] = 73; // I
      out[o + 9] = 68; // D
      out[o + 10] = 10;
      o += 11;
    }
    pos = 0;
    c0 = 0;
    c1 = 0;
    rem = 0;
    ok = true;
  } else if (v === -1) {
    // A character that is neither letter, digit, space nor newline:
    // it counts toward the stripped line and breaks the pattern.
    pos++;
    ok = false;
  }
  // v === -2: a space, stripped.
}

mkdirSync('/output', { recursive: true });
const outPath = '/output/' + id + '.out';
writeFileSync(outPath, out.subarray(0, o));
chmodSync(outPath, 0o644);
