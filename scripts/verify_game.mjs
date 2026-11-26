import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.GAME_URL || 'http://127.0.0.1:4173/';
const OUT_DIR = path.resolve(process.cwd(), 'verify_shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const EMOJI_REGEX = /\p{Extended_Pictographic}/gu;

async function checkViewportClean(page, label) {
  const audit = await page.evaluate(() => {
    const doc = document.documentElement;
    return {
      scrollW: doc.scrollWidth,
      clientW: doc.clientWidth,
      scrollH: doc.scrollHeight,
      clientH: doc.clientHeight,
      text: document.body.innerText || '',
    };
  });
  if (audit.scrollW > audit.clientW + 2 || audit.scrollH > audit.clientH + 2) {
    throw new Error(
      `[${label}] Viewport overflow: scroll=${audit.scrollW}x${audit.scrollH} vs client=${audit.clientW}x${audit.clientH}`
    );
  }
  const emojis = audit.text.match(EMOJI_REGEX);
  if (emojis && emojis.length > 0) {
    throw new Error(`[${label}] Forbidden OS emoji found: ${[...new Set(emojis)].join(', ')}`);
  }
}

async function assertInViewport(page, selector, vp, label) {
  const loc = page.locator(selector).first();
  const visible = await loc.isVisible().catch(() => false);
  if (!visible) {
    throw new Error(`[${label}] Expected visible: ${selector}`);
  }
  const box = await loc.boundingBox();
  if (!box) {
    throw new Error(`[${label}] Missing boundingBox: ${selector}`);
  }
  if (
    box.x < -2 ||
    box.y < -2 ||
    box.x + box.width > vp.width + 2 ||
    box.y + box.height > vp.height + 2
  ) {
    throw new Error(
      `[${label}] Out of viewport (${vp.width}x${vp.height}) for ${selector}: ${JSON.stringify(box)}`
    );
  }
  return box;
}

async function performManualRep(page, maxWaitMs = 4500) {
  const startSnap = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
  const startReps = startSnap.save.records.totalReps;
  await page.keyboard.down('Space');
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await page.waitForTimeout(160);
    const snap = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
    if (snap.save.records.totalReps > startReps || snap.physics.lockoutWindow > 0.25 || snap.physics.height >= 0.89) {
      break;
    }
  }
  await page.keyboard.up('Space');
  await page.waitForTimeout(320);
}

async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE || '/usr/bin/google-chrome',
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--no-sandbox',
    ],
  });

  const errors = [];
  const failedRequests = [];
  const summary = {};

  try {
    // =========================================================================
    // 1. Desktop (1280x720) Full Gameplay & Visual Tour
    // =========================================================================
    const desktopVp = { width: 1280, height: 720 };
    const ctxDesktop = await browser.newContext({ viewport: desktopVp, deviceScaleFactor: 1 });
    const page = await ctxDesktop.newPage();

    page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`CONSOLE_ERROR: ${msg.text()}`);
    });
    page.on('requestfailed', (req) => {
      const errText = req.failure()?.errorText || 'unknown';
      if (
        !errText.includes('ERR_ABORTED') &&
        !req.url().includes('fonts.googleapis') &&
        !req.url().includes('fonts.gstatic')
      ) {
        failedRequests.push(`REQ_FAIL: ${req.url()} (${errText})`);
      }
    });
    page.on('response', (res) => {
      if (
        res.status() >= 400 &&
        !res.url().includes('fonts.googleapis') &&
        !res.url().includes('fonts.gstatic')
      ) {
        failedRequests.push(`HTTP_${res.status()}: ${res.url()}`);
      }
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#btn-start-game', { timeout: 15000 });
    await page.waitForTimeout(1400);

    await checkViewportClean(page, 'Desktop Title');
    await assertInViewport(page, '#btn-start-game', desktopVp, 'Desktop Title');

    summary.titleMedia = await page.evaluate(() => {
      const v = document.querySelector('video');
      const img = document.querySelector('#screen-title img');
      const canvas = document.querySelector('#canvas-container canvas');
      return {
        videoPresent: Boolean(v),
        videoReadyState: v ? v.readyState : -1,
        videoWidth: v ? v.videoWidth : 0,
        videoPaused: v ? v.paused : true,
        emblemLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
        emblemNaturalWidth: img ? img.naturalWidth : 0,
        canvasWidth: canvas ? canvas.width : 0,
        canvasHeight: canvas ? canvas.height : 0,
      };
    });

    await page.screenshot({ path: path.join(OUT_DIR, '01_title_desktop.png') });

    // Start play (FTUE Rep 0 State)
    await page.click('#btn-start-game');
    await page.waitForTimeout(600);
    await checkViewportClean(page, 'Desktop Play Start');
    await assertInViewport(page, '#btn-lift-hold', desktopVp, 'Desktop HUD');
    await assertInViewport(page, '#hud-goal-bar', desktopVp, 'Desktop Goal Bar');
    await assertInViewport(page, '#btn-dock-weights', desktopVp, 'Desktop HUD');
    await assertInViewport(page, '#btn-dock-codex', desktopVp, 'Desktop HUD');
    await page.screenshot({ path: path.join(OUT_DIR, '02a_ftue_start_desktop.png') });

    // Open & verify 3-step visual Quick-Guide Modal
    await page.click('#btn-open-guide');
    await page.waitForTimeout(250);
    await checkViewportClean(page, 'Desktop Quick Guide Modal');
    await page.screenshot({ path: path.join(OUT_DIR, '02c_guide_modal_desktop.png') });
    await page.click('#btn-guide-close');
    await page.waitForTimeout(200);

    // Verify real manual lifting increases reps, strength, muscle, pump
    const beforePlay = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
    await performManualRep(page);
    await performManualRep(page);

    // Mid-lift action shot while holding (with Diegetic Ring & 1-click Goal CTA visible!)
    await page.keyboard.down('Space');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '02_gym_lifting_desktop.png') });
    await page.keyboard.up('Space');
    await page.waitForTimeout(320);

    // Verify 1-click Next-Goal CTA button works when actionable (e.g., first upgrade / weight equip)
    const goalActionVisible = await page.locator('#btn-goal-action').isVisible().catch(() => false);
    if (goalActionVisible) {
      await page.screenshot({ path: path.join(OUT_DIR, '02b_ftue_goal_action_desktop.png') });
      await page.click('#btn-goal-action');
      await page.waitForTimeout(250);
    }

    const afterManual = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
    summary.manualProgress = {
      beforeReps: beforePlay.save.records.totalReps,
      afterReps: afterManual.save.records.totalReps,
      beforeStr: beforePlay.save.strength,
      afterStr: afterManual.save.strength,
      afterMuscle: afterManual.save.muscleMass,
      afterPump: afterManual.save.pumpEnergy,
      goalActionTriggered: goalActionVisible,
    };

    // Check audio status after gesture unlock
    await page.waitForTimeout(500);
    summary.audioStatus = await page.evaluate(() => window.__GAME_DEBUG__.getAudioStatus());

    // Area 1: Downtown Avenue + Weights Drawer + Custom Rig Forge
    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.grantResources({ strength: 45000, muscleMass: 4500, pumpEnergy: 150 });
      window.__GAME_DEBUG__.store.jumpToArea(1);
      window.__GAME_DEBUG__.actions.selectWeight('vending_machine');
    });
    await page.waitForTimeout(500);
    await page.click('#btn-dock-weights');
    await page.waitForTimeout(350);
    await checkViewportClean(page, 'Desktop Weights Drawer');
    await page.screenshot({ path: path.join(OUT_DIR, '03_downtown_weights_drawer.png') });

    // Switch to Custom Rig Forge subtab and equip a custom tower rig
    const forgeTab = page.locator('[data-tab="forge"], button:has-text("カスタムリグ工房")').first();
    if (await forgeTab.isVisible().catch(() => false)) {
      await forgeTab.click();
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(OUT_DIR, '04_custom_rig_forge.png') });
    }
    await page.click('#btn-drawer-close');
    await page.waitForTimeout(250);

    // Area 2: Harbor with Custom Rig + Active Shadow Clones!
    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.grantResources({ strength: 5e6, muscleMass: 80000, pumpEnergy: 400 });
      window.__GAME_DEBUG__.store.jumpToArea(2);
      // Master iron_dumbbell & vending_machine so clones can lift them
      const snap = window.__GAME_DEBUG__.store.getSnapshot();
      snap.save.weightMasteryLevel['iron_dumbbell'] = 3;
      snap.save.weightMasteryLevel['vending_machine'] = 3;
      snap.save.weightMasteryLevel['city_bus'] = 2;
      window.__GAME_DEBUG__.actions.unlockAbility('shadow_clones');
      window.__GAME_DEBUG__.actions.unlockCloneSlot(0);
      window.__GAME_DEBUG__.actions.unlockCloneSlot(1);
      window.__GAME_DEBUG__.actions.assignCloneWeight(0, 'vending_machine');
      window.__GAME_DEBUG__.actions.assignCloneWeight(1, 'city_bus');
      window.__GAME_DEBUG__.actions.equipCustomRig({
        id: 'demo_tower',
        name: '家電引っ越しタワー',
        mode: 'stack',
        itemIds: ['retro_fridge', 'vending_machine'],
      });
    });
    await page.waitForTimeout(600);
    await page.keyboard.down('Space');
    await page.waitForTimeout(380);
    await page.screenshot({ path: path.join(OUT_DIR, '05_harbor_clones_custom_rig.png') });
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);

    // Area 3: Metropolis + Upgrades & Abilities Drawer + Gravity Control
    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.grantResources({ strength: 8e10, muscleMass: 5e7, pumpEnergy: 600 });
      window.__GAME_DEBUG__.store.jumpToArea(3);
      window.__GAME_DEBUG__.actions.selectWeight('skyscraper');
      window.__GAME_DEBUG__.actions.unlockAbility('gravity_control');
    });
    await page.waitForTimeout(550);
    await page.click('#btn-dock-upgrades');
    await page.waitForTimeout(350);
    await checkViewportClean(page, 'Desktop Upgrades Drawer');
    await page.screenshot({ path: path.join(OUT_DIR, '06_metropolis_upgrades.png') });
    await page.click('#btn-drawer-close');
    await page.waitForTimeout(250);

    // Area 4: Planetary Orbit lifting Earth!
    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.grantResources({ strength: 9e24, muscleMass: 1e14, pumpEnergy: 900 });
      window.__GAME_DEBUG__.store.jumpToArea(4);
      window.__GAME_DEBUG__.actions.selectWeight('planet_earth');
    });
    await page.waitForTimeout(650);
    await page.keyboard.down('Space');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '07_orbit_earth_lift.png') });
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);

    // Area 5: Cosmic Expanse lifting Spiral Galaxy + Cosmic Victory Modal
    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.grantResources({ strength: 5e42, muscleMass: 1e24, pumpEnergy: 2000 });
      window.__GAME_DEBUG__.store.jumpToArea(5);
      window.__GAME_DEBUG__.actions.selectWeight('spiral_galaxy');
      window.__GAME_DEBUG__.actions.unlockAbility('cosmic_limit_break');
    });
    await page.waitForTimeout(650);
    await page.keyboard.down('Space');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '08_cosmos_galaxy_lift.png') });
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);

    await page.evaluate(() => {
      window.__GAME_DEBUG__.store.forceCompleteRep({ quality: 'perfect' });
    });
    await page.waitForTimeout(550);
    await checkViewportClean(page, 'Desktop Cosmic Victory');
    summary.cosmicVictoryShown = await page.locator('#modal-victory').isVisible().catch(() => false);
    await page.screenshot({ path: path.join(OUT_DIR, '09_cosmic_victory_desktop.png') });

    const continueBtn = page.locator('#btn-continue-endless').first();
    if (await continueBtn.isVisible().catch(() => false)) {
      await continueBtn.click();
      await page.waitForTimeout(300);
    }

    // Open Codex & Prestige drawer
    await page.click('#btn-dock-codex');
    await page.waitForTimeout(350);
    await checkViewportClean(page, 'Desktop Codex Drawer');
    await page.screenshot({ path: path.join(OUT_DIR, '10_codex_desktop.png') });
    await page.click('#btn-drawer-close');
    await page.waitForTimeout(200);

    // Verify real Save/Load Persistence + Offline Progress Modal across full reload!
    await page.evaluate(() => {
      window.__GAME_DEBUG__.actions.saveNow();
      window.__GAME_DEBUG__.actions.pauseBeforeUnloadSave();
      const raw = localStorage.getItem('subete_ga_dumbbell_save_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        parsed.savedAt = Date.now() - 1800 * 1000;
        localStorage.setItem('subete_ga_dumbbell_save_v1', JSON.stringify(parsed));
      }
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#btn-start-game', { timeout: 15000 });
    const titleCtaText = await page.locator('#btn-start-game').innerText();
    await page.click('#btn-start-game');
    await page.waitForTimeout(650);
    const offlineVisible = await page.locator('#modal-offline').isVisible().catch(() => false);
    summary.persistence = {
      titleCtaAfterReload: titleCtaText.trim(),
      offlineModalShown: offlineVisible,
    };
    if (!offlineVisible) {
      throw new Error('Expected Offline Progress Modal (#modal-offline) to appear after 30-min offline reload!');
    }
    await checkViewportClean(page, 'Desktop Offline Modal');
    await page.screenshot({ path: path.join(OUT_DIR, '11_offline_modal_desktop.png') });
    await page.click('#btn-claim-offline');
    await page.waitForTimeout(300);

    // Verify Transfer Code Export (in drawer) -> Wipe localStorage -> Reload -> Restore (on Title Screen)!
    await page.click('#btn-dock-codex');
    await page.waitForTimeout(250);
    await page.click('[data-action="codex-tab"][data-tab="prestige"]');
    await page.waitForTimeout(250);
    await page.click('#btn-export-transfer');
    await page.waitForTimeout(250);
    const exportedCode = await page.locator('#transfer-code-output').inputValue();
    if (!exportedCode.startsWith('SGD1-')) {
      throw new Error(`Invalid exported transfer code: ${exportedCode}`);
    }
    const snapBeforeWipe = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
    await page.screenshot({ path: path.join(OUT_DIR, '16_transfer_drawer_desktop.png') });
    await page.click('#btn-drawer-close');

    // Wipe localStorage completely and reload as a fresh device
    await page.evaluate(() => {
      window.__GAME_DEBUG__.actions.pauseBeforeUnloadSave();
      localStorage.clear();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#btn-title-transfer', { timeout: 15000 });
    await page.click('#btn-title-transfer');
    await page.waitForTimeout(250);
    await checkViewportClean(page, 'Desktop Title Transfer Modal');
    await page.fill('#title-transfer-input', exportedCode);
    await page.screenshot({ path: path.join(OUT_DIR, '17_transfer_modal_title.png') });
    await page.click('#btn-title-transfer-confirm');
    await page.waitForTimeout(350);
    const ctaAfterTransfer = await page.locator('#btn-start-game').innerText();
    await page.click('#btn-start-game');
    await page.waitForTimeout(400);
    const snapAfterRestore = await page.evaluate(() => window.__GAME_DEBUG__.store.getSnapshot());
    summary.transferCode = {
      codeLength: exportedCode.length,
      prefixOk: exportedCode.startsWith('SGD1-'),
      ctaAfterTransfer: ctaAfterTransfer.trim(),
      restoredArea: snapAfterRestore.save.currentArea,
      expectedArea: snapBeforeWipe.save.currentArea,
      restoredReps: snapAfterRestore.save.records.totalReps,
      expectedReps: snapBeforeWipe.save.records.totalReps,
    };
    if (
      snapAfterRestore.save.currentArea !== snapBeforeWipe.save.currentArea ||
      snapAfterRestore.save.records.totalReps !== snapBeforeWipe.save.records.totalReps
    ) {
      throw new Error(`Transfer restore mismatch: ${JSON.stringify(summary.transferCode)}`);
    }

    summary.desktopPerf = await page.evaluate(() => window.__GAME_DEBUG__.getPerf());
    await ctxDesktop.close();

    // =========================================================================
    // 2. Mobile Portrait Verification (390x844)
    // =========================================================================
    const mobilePortVp = { width: 390, height: 844 };
    const ctxMobP = await browser.newContext({
      viewport: mobilePortVp,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await ctxMobP.newPage();
    mPage.on('pageerror', (err) => errors.push(`MOB_P_PAGEERROR: ${err.message}`));
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`MOB_P_CONSOLE_ERROR: ${msg.text()}`);
    });

    await mPage.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await mPage.waitForSelector('#btn-start-game', { timeout: 15000 });
    await mPage.waitForTimeout(900);
    await checkViewportClean(mPage, 'Mobile Portrait Title');
    await assertInViewport(mPage, '#btn-start-game', mobilePortVp, 'Mobile Portrait Title');
    await mPage.screenshot({ path: path.join(OUT_DIR, '12_title_mobile_portrait.png') });

    await mPage.click('#btn-start-game');
    await mPage.waitForTimeout(700);
    await checkViewportClean(mPage, 'Mobile Portrait Play');
    await assertInViewport(mPage, '#btn-lift-hold', mobilePortVp, 'Mobile Portrait HUD');
    await assertInViewport(mPage, '#btn-dock-weights', mobilePortVp, 'Mobile Portrait HUD');
    await mPage.screenshot({ path: path.join(OUT_DIR, '13_play_mobile_portrait.png') });

    await mPage.click('#btn-dock-weights');
    await mPage.waitForTimeout(350);
    await checkViewportClean(mPage, 'Mobile Portrait Drawer');
    await mPage.screenshot({ path: path.join(OUT_DIR, '14_drawer_mobile_portrait.png') });
    await ctxMobP.close();

    // =========================================================================
    // 3. Mobile Landscape Verification (844x390)
    // =========================================================================
    const mobileLandVp = { width: 844, height: 390 };
    const ctxMobL = await browser.newContext({
      viewport: mobileLandVp,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mlPage = await ctxMobL.newPage();
    mlPage.on('pageerror', (err) => errors.push(`MOB_L_PAGEERROR: ${err.message}`));
    mlPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`MOB_L_CONSOLE_ERROR: ${msg.text()}`);
    });

    await mlPage.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await mlPage.waitForSelector('#btn-start-game', { timeout: 15000 });
    await mlPage.waitForTimeout(700);
    await checkViewportClean(mlPage, 'Mobile Landscape Title');
    await assertInViewport(mlPage, '#btn-start-game', mobileLandVp, 'Mobile Landscape Title');
    await mlPage.click('#btn-start-game');
    await mlPage.waitForTimeout(600);
    await checkViewportClean(mlPage, 'Mobile Landscape Play');
    await assertInViewport(mlPage, '#btn-lift-hold', mobileLandVp, 'Mobile Landscape HUD');
    await mlPage.screenshot({ path: path.join(OUT_DIR, '15_play_mobile_landscape.png') });
    await ctxMobL.close();

    console.log('=== VERIFY SUMMARY ===');
    console.log(JSON.stringify(summary, null, 2));
    console.log('ERRORS:', errors.length);
    if (errors.length) console.log(errors.join('\n'));
    console.log('FAILED_REQUESTS:', failedRequests.length);
    if (failedRequests.length) console.log(failedRequests.join('\n'));

    if (errors.length > 0 || failedRequests.length > 0) {
      process.exitCode = 1;
    }
    if (summary.manualProgress.afterReps <= summary.manualProgress.beforeReps) {
      throw new Error('Manual Spacebar lifting failed to complete any reps!');
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
