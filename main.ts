// A token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), prices every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library.
//
// The model is fitted from the snapshot, not assumed: the 119 live-token protocols the snapshot carries
// each report what a dollar of their TVL is worth, a median fit of that answer on size prices the ones
// that have not launched, and every other term has to beat that fit on protocols held out of it twice —
// leave-one-out, then a walk-forward over the protocols that listed later. A Weibull curve over the
// snapshot's age profile gives each protocol the odds its token appears, and the printed band is checked
// against protocols the fit never saw. The dashboard prints the fit, the tests, the odds curve and the
// terms that lost, and the three hashes below are the ones the page shows, so a reader can check that
// the program produced the board on screen.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, hash32, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

// The receipt. Every line here is also on the page, with the same digits: the two hashes and the lane
// counts are how a reader checks that the board in the browser is the board this run wrote.
const fit = radar.fit;
const kept = fit.terms;
const dropped = radar.evidence.filter((t) => !t.kept).map((t) => t.key);
const offsets = radar.fit.offset_weight < 1 ? `, category offsets at ${Math.round(radar.fit.offset_weight * 100)}%` : '';
const formula = fit.terms
  .map((t, i) => `${fit.beta[i + 1]! < 0 ? '-' : '+'} ${Math.abs(fit.beta[i + 1]!).toFixed(3)}*${t}`)
  .join(' ');
const wash = hash32(`${JSON.stringify(board.map((r) => [r.slug, r.implied_value_usd, r.farm_steps.length]))}`);
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: fit ln(mcap/tvl) = ${fit.beta[0]!.toFixed(3)} ${formula}, n=${fit.n}, R2=${fit.r2.toFixed(2)}; kept ${kept.join(', ') || 'nothing'}${offsets}, dropped ${dropped.join(', ') || 'nothing'}\n` +
    `token radar: band check: ${radar.band_check.observed}% of the ${radar.band_check.n} protocols listed after the fit landed inside P25-P75 (stated 50%), ${radar.band_check.observed_wide}% inside P10-P90 (stated 80%)\n` +
    `token radar: odds: Weibull lambda=${radar.curve.lambda} gamma=${radar.curve.gamma}, Brier ${radar.curve.brier} vs base ${radar.curve.brier_base}, worst age band off by ${radar.curve.worst_band_points} points\n` +
    `token radar: ledger ${radar.ledger.lanes.map((l) => `${l.key}=${l.n}`).join(' ')} (${radar.ledger.total} of ${snapshot.protocols.length}), checksum ${radar.ledger.checksum}\n` +
    `token radar: board ${radar.farm_count} FARM, ${board.length - radar.farm_count} not, ${(radar.implied_total_usd / 1e9).toFixed(2)}B implied at the ${(radar.launch_total_usd / 1e9).toFixed(2)}B launch total, checksum ${radar.board_checksum}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n` +
    `token radar: certificate ${wash.slice(0, 8)}-${radar.ledger.checksum}-${radar.board_checksum}\n`,
);
