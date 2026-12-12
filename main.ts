import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, readGameTree, type DossierCaps } from './vendor/makefun-game.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

interface ScreenshotReport {
  name: string;
  bytes: number;
  format: 'PNG' | 'JPEG' | 'UNKNOWN';
  overCap: boolean;
}

function inspectScreenshots(shotsDir: string): ScreenshotReport[] {
  if (!existsSync(shotsDir)) return [];
  const names = readdirSync(shotsDir)
    .filter((name) => !name.startsWith('.') && statSync(join(shotsDir, name)).isFile())
    .sort();

  const maxShotBytes = CAPS.screenshots?.max_bytes ?? 262144;
  return names.map((name) => {
    const full = join(shotsDir, name);
    const buf = readFileSync(full);
    let format: ScreenshotReport['format'] = 'UNKNOWN';
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      format = 'PNG';
    } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      format = 'JPEG';
    }
    return { name, bytes: buf.length, format, overCap: buf.length > maxShotBytes };
  });
}

function validateEntry(rootDir: string): { ok: boolean; indexBytes: number; shots: ScreenshotReport[] } {
  const indexPath = join(rootDir, 'game', 'index.html');
  if (!existsSync(indexPath) || !statSync(indexPath).isFile()) {
    console.error('[validate] Missing required file: game/index.html');
    return { ok: false, indexBytes: 0, shots: [] };
  }
  const indexBytes = statSync(indexPath).size;
  const shots = inspectScreenshots(join(rootDir, 'screenshots'));

  if (shots.length < 3 || shots.length > 4) {
    console.warn(`[validate] Expected 3-4 screenshots, found ${shots.length}.`);
  }

  for (const s of shots) {
    const kib = (s.bytes / 1024).toFixed(1);
    const flag = s.overCap ? ' [OVER 256 KiB CAP!]' : s.bytes < 1024 ? ' [tiny placeholder]' : '';
    console.log(`[validate] screenshot ${s.name}: ${s.format} ${s.bytes}B (${kib} KiB)${flag}`);
  }

  return { ok: true, indexBytes, shots };
}

function handIn(): void {
  const check = validateEntry(ROOT_DIR);
  if (!check.ok) {
    process.exitCode = 1;
    return;
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });
  cpSync(join(ROOT_DIR, 'game'), join(OUTPUT_DIR, 'game'), { recursive: true });

  const srcShots = join(ROOT_DIR, 'screenshots');
  const dstShots = join(OUTPUT_DIR, 'screenshots');
  mkdirSync(dstShots, { recursive: true });
  if (existsSync(srcShots)) {
    cpSync(srcShots, dstShots, { recursive: true });
  }

  try {
    const tree = readGameTree(join(OUTPUT_DIR, 'game'), CAPS);
    const dossierBytes = buildDossier(OUTPUT_DIR, CAPS);
    writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossierBytes);
    const totalShotBytes = check.shots.reduce((sum, s) => sum + s.bytes, 0);
    console.log(
      `[hand-in] OK -> ${OUTPUT_DIR} | game=${tree.count} entries (${tree.totalBytes}B) | index.html=${check.indexBytes}B | screenshots=${check.shots.length} (${totalShotBytes}B) | dossier=${dossierBytes.length}B`,
    );
  } catch (err) {
    if (err instanceof DossierError) {
      console.error(`[hand-in] DossierError (${err.limit ?? 'input'}): ${err.message}`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }
}

handIn();
