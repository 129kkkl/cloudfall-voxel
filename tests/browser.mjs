import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as THREE from 'three';
import { createTerrain, WATER } from '../src/terrain.js';

// A waterfall must have a shallow upstream bed and connect to the next basin.
// This catches detached water planes even when the browser can render them successfully.
const terrainCheck = createTerrain(new THREE.Scene());
for (const fall of WATER.falls) {
  const upstream = terrainCheck.heightAt(fall.x,fall.z-1.8);
  const downstream = terrainCheck.heightAt(fall.x,fall.z+1.8);
  assert(upstream<=fall.top && fall.top-upstream<=1.6,'The stream must rest on the carved upstream bed');
  assert(downstream<=fall.bottom && fall.bottom-downstream<=3.2,'The waterfall must reach the next basin');
}
terrainCheck.surface.mesh.geometry.dispose();
terrainCheck.surface.mesh.material.dispose();
terrainCheck.ridges.mesh.geometry.dispose();
terrainCheck.ridges.mesh.material.dispose();

const project=fileURLToPath(new URL('../',import.meta.url));
const output=fileURLToPath(new URL('../test-results/',import.meta.url));
await mkdir(output,{recursive:true});
let server;
const baseUrl=process.env.TEST_URL??'http://127.0.0.1:4178';
if(!process.env.TEST_URL){server=spawn(process.execPath,[fileURLToPath(new URL('../node_modules/vite/bin/vite.js',import.meta.url)),'preview','--host','127.0.0.1'],{cwd:project,stdio:'pipe'});}
const errors=[],report={testedAt:new Date().toISOString(),url:baseUrl};
let browser;
try {
  for(let i=0;i<40;i++){
    try {if((await fetch(baseUrl)).ok)break;}catch{}
    if(i===39)throw new Error('Preview server did not start.');
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  const launch={headless:true};
  if(process.env.BROWSER_BIN)launch.executablePath=process.env.BROWSER_BIN;
  else if(process.platform==='win32'&&existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe'))launch.channel='chrome';
  browser=await chromium.launch(launch);
  report.browser=browser.version();
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.goto(baseUrl,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.__CLOUDFALL__?.snapshot().ready,null,{timeout:30000});
  await page.locator('#loading').waitFor({state:'hidden'});
  const snapshot=()=>page.evaluate(()=>window.__CLOUDFALL__.snapshot());
  const initial=await snapshot();
  assert(initial.webgl2,'WebGL 2 context must be active');
  assert(initial.visibleVoxels>10000,'The generated scene must contain substantial voxel terrain');
  assert(initial.triangles>50000,'A real 3D terrain must be rendered');
  report.gpu=await page.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);});
  await page.waitForTimeout(2200);
  await page.screenshot({path:output+'overview.png'});
  assert.notDeepEqual((await snapshot()).camera,initial.camera,'Automatic orbit must move the camera');
  console.log('Scene rendered; measuring performance during camera rotation.');

  await page.locator('#auto-orbit').uncheck();
  for(let pass=0;pass<3;pass++) {
    await page.mouse.move(560,510);
    await page.mouse.down();
    for(let i=0;i<=34;i++){await page.mouse.move(560+i*11,510+Math.sin(i*.13)*25);await page.waitForTimeout(40);}
    await page.mouse.up();
    await page.waitForTimeout(300);
  }
  report.rotation=await snapshot();
  console.log(JSON.stringify({rotation:report.rotation,gpu:report.gpu},null,2));
  await page.locator('#reset-view').click();
  await page.locator('[data-mood="sunset"]').click();
  assert.equal((await snapshot()).mood,'sunset');
  await page.waitForFunction(()=>!document.querySelector('#toast').classList.contains('show'));
  await page.waitForTimeout(500);
  await page.screenshot({path:output+'sunset.png'});
  await page.locator('[data-mood="blue"]').click();
  assert.equal((await snapshot()).mood,'blue');
  await page.waitForTimeout(500);
  await page.screenshot({path:output+'blue-hour.png'});
  await page.locator('[data-mood="dawn"]').click();

  await page.locator('#cloud-density').evaluate(input=>{input.value='0';input.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal((await snapshot()).cloudDensity,0);
  await page.locator('#cloud-density').evaluate(input=>{input.value='55';input.dispatchEvent(new Event('input',{bubbles:true}));});
  const beforeForest=(await snapshot()).visibleVoxels;
  await page.locator('#forest-density').evaluate(input=>{input.value='35';input.dispatchEvent(new Event('input',{bubbles:true}));});
  assert((await snapshot()).visibleVoxels<beforeForest,'Forest slider must change rendered instance counts');
  await page.locator('#forest-density').evaluate(input=>{input.value='80';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.locator('#quality').selectOption('eco');
  assert.equal((await snapshot()).quality,'eco');
  await page.locator('#quality').selectOption('auto');
  await page.locator('#pause').click();
  assert.equal((await snapshot()).paused,true);
  await page.locator('#pause').click();
  assert.equal((await snapshot()).paused,false);

  const downloadWait=page.waitForEvent('download');
  await page.locator('#capture').click();
  const download=await downloadWait;
  await download.saveAs(output+'capture.png');
  const png=await readFile(output+'capture.png');
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
  assert(png.length>50000,'Exported screenshot must contain scene pixels');
  await page.locator('#nav-about').click();
  assert(await page.locator('#about-dialog').isVisible());
  await page.locator('#close-about').click();

  console.log('Starting and completing the cloud fly-through.');
  await page.locator('#start-tour').click();
  assert((await snapshot()).touring);
  await page.waitForFunction(()=>Number(document.querySelector('#cloud-veil').style.opacity)>.1,null,{timeout:35000});
  report.cloudVeil=await page.locator('#cloud-veil').evaluate(element=>Number(element.style.opacity));
  report.tour=await snapshot();
  await page.screenshot({path:output+'cloud-flight.png'});
  await page.waitForFunction(()=>!window.__CLOUDFALL__.snapshot().touring,null,{timeout:50000});
  assert.equal(await page.locator('#tour-hud').isVisible(),false);

  await page.setViewportSize({width:390,height:844});
  await page.reload({waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.__CLOUDFALL__?.snapshot().ready);
  await page.locator('#loading').waitFor({state:'hidden'});
  await page.waitForTimeout(1100);
  assert.equal(await page.locator('#settings-toggle').getAttribute('aria-expanded'),'false');
  await page.screenshot({path:output+'mobile.png'});
  await page.locator('#settings-toggle').click();
  assert(await page.locator('#cloud-density').isVisible());
  report.mobile=await snapshot();
  report.errors=errors;
  assert.deepEqual(errors,[],'No JavaScript or WebGL shader errors are allowed');
  report.rotationMeets30Fps=report.rotation.medianFps>=30&&report.rotation.p95FrameMs<=1000/30;
  await writeFile(output+'report.json',JSON.stringify(report,null,2));
  console.log(`PASS: rendered terrain, rotation, moods, density controls, pause, PNG export, complete fly-through, mobile layout; ${errors.length} console errors.`);
  console.log(`Rotation: median ${report.rotation.medianFps.toFixed(1)} FPS, p95 ${report.rotation.p95FrameMs.toFixed(2)} ms, ${report.rotation.drawCalls} draw calls.`);
  if(!report.rotationMeets30Fps)console.log('Performance below the 30 FPS target on this test renderer; see test-results/report.json.');
} finally {
  await browser?.close();
  server?.kill();
}
