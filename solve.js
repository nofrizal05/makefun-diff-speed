// Fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the answer makefun-diff 1.0.0's diffPatch returns
// for { old, new }: make.fun's own patch of the two texts, as one string.
// The rule, from the competition kit (competition.yaml / the house baseline's
// vendor/makefun-diff/index.js header):
//   - Lines: a text is cut after every "\n" (the only separator; "\r" is part
//     of its line); a last line with no "\n" is a line too. Two lines are equal
//     only when they are the same code units, newline or its absence included.
//   - Edit script: the common prefix of lines is kept, then the common suffix
//     of the lines left; between them, Myers's greedy search from the first
//     lines, which keeps on each diagonal the path reaching furthest into the
//     old text and, when a deletion and an insertion reach the same point,
//     the deletion's, never moves past either text's end, prunes no edge
//     diagonal, and follows every run of lines equal in both as far as it
//     goes; the first path to reach both ends is the script.
//   - Patch: a line "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
//     then each hunk's line "@ os ol ns nl" and one line per line it covers,
//     "=" kept, "-" deleted, "+" inserted; each run of changes lists its
//     deletions before its insertions and shows up to 3 kept lines before and
//     after it, and two runs at most 6 kept lines apart share a hunk. A line
//     that ends its text with no newline is written with one and followed by
//     a line "%". Identical texts are the first line alone.
//
// Speed: the search below is the same greedy search, run on lines keyed once
// by a cheap 32-bit mix of their length and sampled characters (two lines are
// equal only when their keys and the lines themselves are equal, so the mix
// is only ever a fast filter) and kept in flat Int32Array V rows, one row per
// edit depth, instead of one linked-list path object per diagonal per depth.
// The rows are the trace the backtrack needs, so the script it rebuilds is
// the greedy search's own script, tie-break for tie-break.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  if (text === '') return [];
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/** A cheap 32-bit key of a line: equal lines have equal keys; unequal lines almost never do. */
function lineKey(line) {
  const len = line.length;
  // Sample the first, middle and last characters; the key is a filter only,
  // every comparison it passes is confirmed against the line itself.
  return (((len * 31 + line.charCodeAt(0)) * 31 + line.charCodeAt(len >> 1)) * 31 + line.charCodeAt(len - 1)) | 0;
}

/** The keys of a text's lines, one per line. */
function keysOf(lines) {
  const keys = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) keys[i] = lineKey(lines[i]);
  return keys;
}

/**
 * The runs of the edit script of the middle slices a[0..n) into b[0..m):
 * [{ kind, count }] in order, kind one of KEEP/DELETE/INSERT. The same
 * greedy search the reference runs: d = 0, 1, 2, ... edits, each diagonal
 * k = x - y from -d to d in steps of 2; the furthest point a path of d edits
 * reaches on k is one old line past the furthest (d-1)-point on diagonal
 * k - 1 (a deletion) or one new line past the furthest (d-1)-point on
 * diagonal k + 1 (an insertion), whichever lies further into the old text,
 * and the deletion when both reach the same point; a move past the end of
 * either text is no candidate; from that point the path follows every line
 * equal in both as far as it goes; the first path to reach the ends of both
 * texts is the script.
 *
 * ka/kb are the lines' keys, a/b the lines themselves; a line pair is equal
 * only when both agree. V rows are stored one edit deeper than they are
 * wide, the spare slot reading 0, and hold x + 1 (0: no path on that
 * diagonal), so a fresh row needs no fill.
 */
function editRuns(a, ka, n, b, kb, m) {
  if (n === 0 && m === 0) return [];
  const trace = [];
  let x = 0;
  while (x < n && ka[x] === kb[x] && a[x] === b[x]) x++;
  const v0 = new Int32Array(2);
  v0[0] = x + 1;
  trace.push(v0);
  if (x >= n && x >= m) return [{ kind: KEEP, count: x }];

  const max = n + m;
  let foundD = -1;
  let foundK = 0;
  const nMinusM = n - m;
  for (let d = 1; d <= max; d++) {
    const vd = new Int32Array(d + 2);
    const prev = trace[d - 1];
    let delS = 0; // prev[i - 1] + 1, carried: the deletion's candidate of the last diagonal
    let done = false;
    for (let i = 0, k = -d; i <= d; i++, k += 2) {
      const insS = prev[i]; // prev[i] + 1 of diagonal k + 1; 0 when none (the spare slot)
      // A deletion is a candidate only while an old line is left to delete;
      // an insertion only while a new line is left to insert.
      const delOk = delS !== 0 && delS <= n;
      const insOk = insS !== 0 && insS - k - 2 < m;
      let x0;
      if (delOk && (!insOk || delS + 1 >= insS)) x0 = delS;
      else if (insOk) x0 = insS - 1;
      else {
        delS = insS;
        continue;
      }
      let y0 = x0 - k;
      while (x0 < n && ka[x0] === kb[y0] && a[x0] === b[y0]) {
        x0++;
        y0++;
      }
      vd[i] = x0 + 1;
      if (x0 === n && k <= nMinusM) {
        foundD = d;
        foundK = k;
        done = true;
        break;
      }
      delS = insS;
    }
    trace.push(vd);
    if (done) break;
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the greedy path: at each depth the step that reached the
  // recorded point, then the snake that followed it.
  const steps = []; // { op, snake } from the last depth back to depth 1
  let k = foundK;
  let xEnd = trace[foundD][(foundK + foundD) >> 1] - 1;
  for (let d = foundD; d >= 1; d--) {
    const i = (k + d) >> 1;
    const prev = trace[d - 1];
    const delS = i > 0 ? prev[i - 1] : 0;
    const insS = prev[i];
    const delOk = delS !== 0 && delS <= n;
    const insOk = insS !== 0 && insS - k - 2 < m;
    let xPre;
    let xPrev;
    let op;
    if (delOk && (!insOk || delS + 1 >= insS)) {
      xPre = delS;
      xPrev = delS - 1;
      op = DELETE;
      k = k - 1;
    } else {
      xPre = insS - 1;
      xPrev = insS - 1;
      op = INSERT;
      k = k + 1;
    }
    steps.push({ op, snake: xEnd - xPre });
    xEnd = xPrev;
  }
  const head = trace[0][0] - 1; // the depth-0 snake

  // Forward order: the head snake, then one edit and its snake per depth,
  // merging runs of one kind that touch.
  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  push(KEEP, head);
  for (let s = steps.length - 1; s >= 0; s--) {
    push(steps[s].op, 1);
    push(KEEP, steps[s].snake);
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  const ka = keysOf(a);
  const kb = keysOf(b);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ka[prefix] === kb[prefix] && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ka[n - 1 - suffix] === kb[m - 1 - suffix] && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const midRuns = editRuns(
    a.slice(prefix, n - suffix), ka.subarray(prefix, n - suffix), n - prefix - suffix,
    b.slice(prefix, m - suffix), kb.subarray(prefix, m - suffix), m - prefix - suffix,
  );
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of midRuns) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  // Only the last line of each text can end without a newline, and only it is written with one and a "%" line.
  const aBare = n > 0 && a[n - 1].charCodeAt(a[n - 1].length - 1) !== 10;
  const bBare = m > 0 && b[m - 1].charCodeAt(b[m - 1].length - 1) !== 10;
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        out.push('=', a[at]);
        if (aBare && at === n - 1) out.push('\n%\n');
      }
      for (let i = 0; i < c.dels; i++) {
        out.push('-', a[c.o + i]);
        if (aBare && c.o + i === n - 1) out.push('\n%\n');
      }
      for (let i = 0; i < c.ins; i++) {
        out.push('+', b[c.p + i]);
        if (bBare && c.p + i === m - 1) out.push('\n%\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push('=', a[at]);
      if (aBare && at === n - 1) out.push('\n%\n');
    }
  }
  return out.join('');
}
