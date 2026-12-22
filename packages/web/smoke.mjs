/**
 * Димовий тест веб-інтерфейсу: справжній браузер, справжні кліки.
 *
 *   npm run web:smoke
 *
 * Перевіряє зшитий в один файл UABankSim.html, відкритий з диска: саме так його
 * запускає користувач. Знімки екрана лягають у dist-web/shots.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const page = pathToFileURL(resolve('dist-web/UABankSim.html')).href;
const shots = 'dist-web/shots';
mkdirSync(shots, { recursive: true });

// У хмарному контейнері браузер лежить окремо; деінде Playwright знайде свій.
const bundled = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(existsSync(bundled) ? { executablePath: bundled } : {});
const errors = [];

async function open(options) {
  const context = await browser.newContext(options);
  // Шрифти — єдиний зовнішній ресурс; тест не має залежати від мережі.
  await context.route(/^https?:/, (route) => route.abort());
  const tab = await context.newPage();
  tab.on('pageerror', (e) => errors.push(String(e)));
  tab.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_FAILED') && errors.push(m.text()));
  await tab.goto(page);
  return tab;
}

const noSidewaysScroll = async (tab, where) =>
  assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${where}: сторінка їздить убік`);

async function begin(tab, scenario) {
  await tab.click(`[data-value="${scenario}"]`);
  await tab.click('[data-do="start"]');
  await tab.waitForSelector('.top');
}

/** Живе `turns` ходів, відповідаючи на справи першим варіантом. */
async function live(tab, turns, weeks = 4) {
  for (let i = 0; i < turns; i += 1) {
    while ((await tab.locator('.case .option').count()) > 0) await tab.locator('.case .option').first().click();
    const next = tab.locator(`[data-do="advance"][data-value="${weeks}"]`);
    if (await next.isDisabled()) return;
    await next.click();
  }
}

const TABS = ['cabinet', 'retail', 'business', 'treasury', 'network', 'risk', 'reports'];

async function desktop() {
  const tab = await open({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  await tab.screenshot({ path: `${shots}/intro.png`, fullPage: true });
  await begin(tab, 'crisis-2022');

  // Повзунок показує наслідок під час руху, а рішення лишається після вкладки.
  await tab.click('#tab-retail');
  const before = await tab.textContent('#lever-cutoff-effect');
  await tab.locator('#lever-cutoff').fill('0.8');
  assert.notEqual(await tab.textContent('#lever-cutoff-effect'), before, 'прогноз не змінився');
  await tab.click('#tab-treasury');
  await tab.click('#tab-retail');
  assert.equal(await tab.inputValue('#lever-cutoff'), '0.8');

  // Капітал від акціонерів і неможлива валютна угода.
  await tab.click('#tab-cabinet');
  await tab.click('[data-form="capital"] button');
  assert.match(await tab.textContent('.feed'), /Акціонери внесли/);
  await tab.click('#tab-treasury');
  await tab.fill('#fx-usd', '900');
  await tab.click('[data-form="fx"] [value="buy"]');
  assert.match(await tab.textContent('.status'), /щонайбільше/);

  await live(tab, 9);
  for (const id of TABS) {
    await tab.click(`#tab-${id}`);
    await noSidewaysScroll(tab, id);
    await tab.screenshot({ path: `${shots}/${id}.png`, fullPage: true });
  }

  // Підказка на графіку.
  await tab.click('#tab-cabinet');
  await tab.locator('[data-chart="volumes"]').hover();
  assert.equal(await tab.locator('[data-chart="volumes"] .tip').isVisible(), true);

  // Гра переживає перезавантаження сторінки.
  const [date, capital] = [await tab.textContent('.top time'), await tab.textContent('.top__key dd')];
  await tab.reload();
  await tab.click('[data-do="resume"]');
  assert.equal(await tab.textContent('.top time'), date);
  assert.equal(await tab.textContent('.top__key dd'), capital);

  // «Вийти» веде на старт, а звідти можна почати іншу гру.
  await tab.click('[data-do="restart"]');
  await begin(tab, 'sandbox');
  assert.match(await tab.textContent('.top__bank'), /Перший Столичний/);
  return { date, capital };
}

async function phone() {
  const tab = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await noSidewaysScroll(tab, 'старт на телефоні');
  await tab.screenshot({ path: `${shots}/phone-intro.png` });
  await begin(tab, 'career');
  await live(tab, 5);
  for (const id of TABS) {
    await tab.click(`#tab-${id}`);
    await noSidewaysScroll(tab, `${id} на телефоні`);
    await tab.screenshot({ path: `${shots}/phone-${id}.png`, fullPage: true });
  }
}

/** Гра до кінця: бездіяльного гравця чекає підсумок, а не порожній екран. */
async function finale() {
  const tab = await open({ viewport: { width: 1000, height: 800 }, colorScheme: 'light' });
  await begin(tab, 'crisis-2022');
  for (let i = 0; i < 60 && (await tab.locator('#finale').count()) === 0; i += 1) await tab.click('[data-do="advance"][data-value="12"]');
  const text = await tab.textContent('#finale');
  await tab.screenshot({ path: `${shots}/finale.png` });
  await tab.click('#finale [data-do="restart"]');
  assert.equal(await tab.locator('[data-do="resume"]').count(), 0, 'завершену гру не можна продовжити');
  return text.replace(/\s+/g, ' ').slice(0, 220);
}

const [played, , ending] = await Promise.all([desktop(), phone(), finale()]);
await browser.close();
assert.deepEqual(errors, [], 'помилки в консолі');
console.log('Інтерфейс працює:', played, ending);
