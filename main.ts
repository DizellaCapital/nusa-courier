// NUSA COURIER — entry hand-in program (Node 22, standard library only).
//
// What this does: the game itself is the plain static tree in game/ (three.js vendored
// under game/vendor, index.html at its root, ES modules, no build step, no network), and
// the shots the judge grades first are the four real renders in screenshots/ (shot-1 is
// the cover). This program stages both into the output directory the grader gives us and
// writes dossier.json — through the kit's own buildDossier, never composed by hand, so
// the bytes the gate rebuilds from the same tree match byte for byte.
//
// Local run:   MAKEFUN_OUTPUT_DIR=out node main.ts
// Local play:  node serve.ts  →  http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

// Where this entry lives, and where the hand-in goes. In the grader's container that is
// /output; locally MAKEFUN_OUTPUT_DIR stands in for it so nothing outside the repo is
// touched.
const entryRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Stage the entry: game/ is the deliverable itself, screenshots/ holds the four graded
// shots. game/ is copied unconditionally (a missing game/ is buildDossier's refusal to
// report, not ours to paper over); screenshots/ only when it is there.
mkdirSync(outputDir, { recursive: true });
cpSync(join(entryRoot, 'game'), join(outputDir, 'game'), { recursive: true });
const shotsSource = join(entryRoot, 'screenshots');
if (existsSync(shotsSource)) {
  mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
  cpSync(shotsSource, join(outputDir, 'screenshots'), { recursive: true });
}

// The scorer's caps for this competition, spelled out so the limits are visible where
// the dossier is written: at most 4 screenshots of 256 KiB each, game/ within 993 files
// and 48 MiB all told, any one path 1000 bytes, 160 KiB of text inside the dossier.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// Hand in: one dossier, written by the kit's library — the single source of truth for
// its shape and byte content.
try {
  const dossier = buildDossier(outputDir, caps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.log(`dossier.json: ${dossier.length} bytes, written to ${outputDir}`);
} catch (err) {
  // buildDossier refuses at the first cap it meets. Print its words and stop with a
  // failing exit code: a local run then shows exactly what the gate would refuse,
  // before anything is pushed or submitted.
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
