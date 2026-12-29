// Browser smoke test: serves the production build, lets the built-in bot play
// through the game's debug hooks, and fails on any page error or broken rule.
// Run with `npm run test:e2e` (builds first).
import { existsSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright';

const server = await preview({ preview: { port: 0, strictPort: false }, logLevel: 'silent' });
const base = server.resolvedUrls.local[0];
const sandboxChromium = '/opt/pw-browsers/chromium';
const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(sandboxChromium) ? sandboxChromium : undefined);
const browser = await chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] });
const errors = [];
const failures = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failures.push(msg);
};

// CI renders in software, where the high preset takes seconds per frame, so
// gameplay checks run on the low preset and only the first boot uses high.
async function open(query, viewport = { width: 640, height: 360 }, touch = false, quality = 'low') {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  await ctx.addInitScript((q) => localStorage.setItem('phobos.quality', q), quality);
  const page = await ctx.newPage();
  page.setDefaultTimeout(120_000);
  page.on('pageerror', (e) => errors.push(`${query}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${query}: ${m.text()}`));
  await page.goto(base + query);
  try {
    // Textures and models are generated at start; allow for slow software rendering in CI.
    await page.waitForFunction(() => !!window.__game, null, { timeout: 120_000 });
  } catch (e) {
    console.error(`game did not start for "${query}"; page errors so far:\n  ${errors.join('\n  ') || '(none)'}`);
    throw e;
  }
  return page;
}
const run = (page, seconds) => page.evaluate((s) => window.__game.debugRun(s), seconds);
const read = (page) =>
  page.evaluate(() => {
    const g = window.__game;
    return { state: g.state, wave: g.wave, kills: g.kills, score: g.score, hp: g.hp, collected: g.debug.collected, updateMs: g.debug.updateMs };
  });

try {
  // Title screen renders and waits for the player.
  let page = await open('', { width: 640, height: 360 }, false, 'high');
  check((await read(page)).state === 'title', 'boots to the title screen on the high preset');
  await page.close();
  page = await open('');
  check((await read(page)).state === 'title', 'boots to the title screen on the low preset');
  check(await page.locator('#start').isVisible(), 'start button is visible');
  const t0 = await page.evaluate(() => window.__game.sunDir.toArray());
  await page.waitForFunction((a) => window.__game.sunDir.toArray().some((v, i) => Math.abs(v - a[i]) > 0.005), t0);
  check(true, 'the sky turns on the title screen');
  await page.click('#start');
  await page.waitForFunction(() => window.__game.state === 'playing');
  check(true, 'clicking start begins a run');
  await page.keyboard.press('KeyP');
  await page.waitForFunction(() => window.__game.state === 'paused');
  check(true, 'P pauses');
  // The sky turns with game time: on the title screen and in play, but not while paused.
  const sun = () => page.evaluate(() => window.__game.sunDir.toArray());
  const turned = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const s0 = await sun();
  await page.waitForTimeout(700);
  check(turned(s0, await sun()) === 0, 'the sky stands still while paused');
  await page.close();

  // The bot survives the early waves, kills things and collects pickups.
  page = await open('?autoplay');
  await run(page, 90);
  let s = await read(page);
  check(s.kills >= 20, `bot kills aliens in 90 s (kills=${s.kills})`);
  check(s.wave >= 2, `waves advance (wave=${s.wave})`);
  check(s.collected >= 2, `pickups are collected (${s.collected})`);
  check(s.score > 0 && s.state === 'playing', `still alive with a score (${Math.round(s.score)})`);
  await page.close();

  // Every hour of the day draws without errors, and the clock follows game time.
  page = await open('?autoplay&god');
  const moved = await page.evaluate(() => {
    const g = window.__game;
    g.debugSetDayPhase(0);
    const noon = g.sunDir;
    g.debugRun(20);
    return (noon.angleTo(g.sunDir) * 180) / Math.PI;
  });
  check(moved > 25 && moved < 45, `20 s of play turn the sky (${moved.toFixed(1)} degrees)`);
  for (const phase of [0, 0.25, 0.5, 0.75]) {
    await page.evaluate((x) => window.__game.debugSetDayPhase(x), phase);
    await page.waitForTimeout(400);
  }
  await page.close();

  // Every weapon and power-up can be granted and used without errors.
  page = await open('?autoplay&god&wave=6');
  const kinds = ['scatter', 'minigun', 'flamer', 'launcher', 'lance', 'medkit', 'shield', 'turret', 'explosive', 'overdrive', 'speed', 'nuke'];
  for (const k of kinds) {
    await page.evaluate((kind) => window.__game.debugGive(kind), k);
    await run(page, 4);
  }
  s = await read(page);
  check(s.state === 'playing' && s.kills > 0, `all weapons and power-ups run cleanly (kills=${s.kills})`);
  check(s.updateMs < 4, `simulation step stays cheap (${s.updateMs.toFixed(2)} ms)`);
  await page.close();

  // A late start without help ends in game over, and the best score is saved.
  page = await open('?autoplay&wave=12');
  for (let i = 0; i < 20 && (await read(page)).state !== 'gameover'; i++) await run(page, 30);
  s = await read(page);
  check(s.state === 'gameover', 'the ranger eventually dies and the run ends');
  check(Number(await page.evaluate(() => localStorage.getItem('phobos.best'))) > 0, 'best score is persisted');
  await page.close();

  // Phone-sized touch layout.
  page = await open('?autoplay', { width: 667, height: 375 }, true);
  await run(page, 10);
  check(await page.locator('#touch').isVisible(), 'touch controls are shown on a touch device');
  await page.close();

  check(errors.length === 0, `no page or console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall smoke checks passed');
