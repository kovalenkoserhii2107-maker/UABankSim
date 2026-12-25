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
import { createSimulation, saveGame } from '../data/dist/index.js';
import { isShaky, livingRivals, takeoverPlan, takeoverRefusal } from '../modules/dist/index.js';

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

/** Живе `turns` тижнів, відповідаючи на справи першим варіантом. */
async function live(tab, turns) {
  for (let i = 0; i < turns; i += 1) {
    while ((await tab.locator('.case .option').count()) > 0) await tab.locator('.case .option').first().click();
    const next = tab.locator('#step-week');
    if (await next.isDisabled()) return;
    await next.click();
  }
}

const TABS = ['bank', 'map', 'market', 'board', 'reports'];
const SHEETS = ['accounts', 'term', 'usd', 'firms', 'debts', 'capital', 'retail', 'secured', 'corporate', 'nbu', 'bonds', 'foreign', 'cash', 'premises', 'profit'];
const VITALS = ['h2', 'lcr', 'confidence', 'mood', 'attention', 'weather'];

const openSheet = async (tab, id) => {
  await tab.click(`#${id}`);
  await tab.waitForSelector('#sheet');
};
const closeSheet = (tab) => tab.keyboard.press('Escape');

/** Кожна панель відкривається, вміщується в екран і закривається. */
async function visitSheets(tab, prefix) {
  for (const id of [...SHEETS.map((s) => `node-${s}`), ...VITALS.map((v) => `vital-${v}`), 'open-team']) {
    await openSheet(tab, id);
    const wide = await tab.$eval('.sheet__body', (e) => e.scrollWidth - e.clientWidth);
    assert.ok(wide <= 0, `${id}: панель їздить убік на ${wide}px`);
    await tab.waitForTimeout(260);
    await tab.screenshot({ path: `${shots}/${prefix}${id}.png` });
    await closeSheet(tab);
    assert.equal(await tab.locator('#sheet').count(), 0, `${id}: панель не закрилась`);
    assert.equal(await tab.evaluate(() => document.activeElement?.id), id, 'фокус не повернувся на кнопку');
  }
}

async function desktop() {
  const tab = await open({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' });
  await tab.click('[data-value="crisis-2022"]');
  await tab.screenshot({ path: `${shots}/intro.png`, fullPage: true });
  await tab.click('#mode-full');
  await tab.click('[data-do="start"]');
  await tab.waitForSelector('.top');
  await tab.screenshot({ path: `${shots}/first-day.png`, fullPage: true });

  // Готовий варіант обирається одним натиском і тримається після закриття панелі.
  await openSheet(tab, 'node-retail');
  await tab.click('#choice-cutoff-2');
  assert.equal(await tab.getAttribute('#choice-cutoff-2', 'aria-pressed'), 'true');
  // Повзунок показує наслідок під час руху.
  await tab.click('#exact-cutoff summary');
  const effect = await tab.textContent('#lever-cutoff-effect');
  await tab.locator('#lever-cutoff').fill('0.8');
  assert.notEqual(await tab.textContent('#lever-cutoff-effect'), effect, 'прогноз не змінився');
  await closeSheet(tab);
  await openSheet(tab, 'node-retail');
  assert.equal(await tab.inputValue('#lever-cutoff'), '0.8');
  await closeSheet(tab);

  // Вулиця — теж керування: банкомат відкриває запас грошей.
  await tab.locator('.street--main [data-value="vital-lcr"]').click();
  assert.match(await tab.textContent('#sheet-title'), /Готові гроші/);
  await closeSheet(tab);
  assert.match(await tab.textContent('.outside figcaption'), /Жовтень/);

  // Порада виконується й зникає.
  const advice = await tab.textContent('.tip-card h3');
  await tab.click('.tip-card .button--main');
  assert.notEqual((await tab.locator('.tip-card h3').allTextContents())[0], advice, 'порада лишилась');

  // Капітал від акціонерів і неможлива валютна угода.
  await openSheet(tab, 'node-capital');
  await tab.click('[data-form="capital"] button');
  await closeSheet(tab);
  assert.match(await tab.textContent('.feed'), /Акціонери внесли/);
  await openSheet(tab, 'node-foreign');
  await tab.click('#more-fx summary');
  await tab.fill('#fx-usd', '900');
  await tab.click('[data-form="fx"] [value="buy"]');
  assert.match(await tab.textContent('.status'), /щонайбільше/);
  await closeSheet(tab);

  // Будівництво на карті.
  await tab.click('#tab-map');
  await tab.click('#region-west');
  await tab.locator('#region-panel [aria-label^="Відкрити"]:enabled').last().click();
  assert.match(await tab.textContent('#region-panel'), /Будується/);

  // Ринок: конкурента видно на вулиці, на карті й у списку, а клієнтів можна переманити.
  await tab.click('#near-kasa');
  assert.match(await tab.textContent('#sheet-title'), /Всеукраїнська Каса/);
  await closeSheet(tab);
  await tab.click('#tab-bank');
  await tab.locator('.street--main [data-value="rival-forsazh"]').click();
  await tab.click('#sheet [data-command="rivals.campaign"]');
  assert.match(await tab.textContent('.sheet__body'), /Наступна кампанія/);
  await tab.waitForTimeout(260);
  await tab.screenshot({ path: `${shots}/rival.png` });
  await closeSheet(tab);
  await tab.click('#tab-market');
  assert.equal(await tab.locator('.city li').count(), 6);
  await openSheet(tab, 'rival-pixel');
  await closeSheet(tab);

  // Стрілка вправо — тиждень; «До події» спиняється сама.
  await tab.click('#tab-bank');
  await tab.locator('body').press('ArrowRight');
  await live(tab, 30);
  while ((await tab.locator('.case .option').count()) > 0) await tab.locator('.case .option').first().click();
  const start = await tab.textContent('.top time');
  await tab.click('#step-event');
  await tab.waitForSelector('#step-event', { timeout: 6000 });
  assert.notEqual(await tab.textContent('.top time'), start);

  for (const id of TABS) {
    await tab.click(`#tab-${id}`);
    await noSidewaysScroll(tab, id);
    await tab.screenshot({ path: `${shots}/${id}.png`, fullPage: true });
  }
  await tab.click('#tab-bank');
  await visitSheets(tab, '');

  // Підказка на графіку.
  await openSheet(tab, 'node-profit');
  await tab.locator('[data-chart="volumes"]').hover();
  assert.equal(await tab.locator('[data-chart="volumes"] .tip').isVisible(), true);
  await closeSheet(tab);

  // Гра переживає перезавантаження сторінки.
  const [date, capital] = [await tab.textContent('.top time'), await tab.textContent('.top__key dd')];
  await tab.reload();
  await tab.click('[data-do="resume"]');
  assert.equal(await tab.textContent('.top time'), date);
  assert.equal(await tab.textContent('.top__key dd'), capital);

  // Гра за старими правилами не відкривається, а пояснює чому.
  await tab.evaluate(() => {
    const key = 'uabanksim.v2';
    window.localStorage.setItem(key, JSON.stringify({ ...JSON.parse(window.localStorage.getItem(key)), version: 2 }));
  });
  await tab.reload();
  assert.match(await tab.textContent('.hero'), /правила змінились/);
  await begin(tab, 'crisis-2022');

  // «Вийти» веде на старт, а звідти можна почати іншу гру.
  await tab.click('[data-do="restart"]');
  await begin(tab, 'sandbox');
  assert.match(await tab.textContent('.top__bank'), /Перший Столичний/);
  assert.match(await tab.textContent('.team-line'), /казначейство/i);
  return { date, capital };
}

async function phone(width, scheme, scenario, prefix) {
  const tab = await open({ viewport: { width, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: scheme });
  await noSidewaysScroll(tab, 'старт на телефоні');
  await tab.screenshot({ path: `${shots}/${prefix}intro.png` });
  await begin(tab, scenario);
  await live(tab, 14);
  for (const id of TABS) {
    await tab.click(`#tab-${id}`);
    await noSidewaysScroll(tab, `${id} на телефоні`);
    await tab.screenshot({ path: `${shots}/${prefix}${id}.png`, fullPage: true });
  }
  await tab.click('#tab-bank');
  await visitSheets(tab, prefix);
}

/** Гра, збережена за крок до купівлі банку: його книги вже перевірено. */
function beforeDeal(seed) {
  const sim = createSimulation('crisis-2014', { seed });
  const act = (type, params) => sim.dispatch({ type, params }).ok;
  for (const area of ['retail', 'corporate', 'treasury', 'network', 'risk']) act('area.delegate', { area, on: true });
  while (sim.state.isAlive) {
    const target = livingRivals(sim).find((r) => r.id === 'chumak' && isShaky(r));
    if (target) {
      if (takeoverRefusal(sim, target) === null && takeoverPlan(sim, target).worst.h2 > 0.2) return { save: saveGame('crisis-2014', seed, sim), sim };
    }
    for (const open of sim.openCases) if (open.area === 'board') act('case.resolve', { id: open.id, option: open.advice?.option ?? open.fallback });
    sim.tick();
  }
  throw new Error('Банк так і не вдалося купити');
}

/** Перевірка, угода, нова вивіска й перенесення рахунків. */
async function deal(options, prefix) {
  const { save } = beforeDeal(101);
  const tab = await open(options);
  await tab.evaluate((game) => window.localStorage.setItem('uabanksim.v2', JSON.stringify(game)), save);
  await tab.reload();
  await tab.click('[data-do="resume"]');
  await tab.click('#tab-market');
  const banks = await tab.locator('.city li').count();
  await tab.screenshot({ path: `${shots}/${prefix}for-sale.png`, fullPage: true });
  await tab.click('.rivals #rival-chumak');
  const shot = async (name) => {
    await tab.waitForTimeout(260);
    assert.ok((await tab.$eval('.sheet__body', (e) => e.scrollWidth - e.clientWidth)) <= 0, `${name}: панель їздить убік`);
    await tab.locator('#sheet').screenshot({ path: `${shots}/${prefix}${name}.png` });
  };
  assert.match(await tab.textContent('.deal'), /невідомо/);
  await shot('deal-rumour');
  await tab.click('[data-command="rivals.audit"]');
  assert.match(await tab.textContent('.deal'), /Аудитори вже там/);
  await closeSheet(tab);
  await tab.click('#tab-bank');
  for (let i = 0; i < 4 && (await tab.locator('.case', { hasText: 'кредитів мертві' }).count()) === 0; i += 1) await tab.click('#step-week');
  await tab.screenshot({ path: `${shots}/${prefix}deal-case.png`, fullPage: true });
  await tab.click('#tab-market');
  await tab.click('.rivals #rival-chumak');
  assert.doesNotMatch(await tab.textContent('.deal'), /невідомо/);
  await shot('deal-audited');
  await tab.click('[data-command="rivals.buy"]');
  assert.match(await tab.textContent('.sheet__body'), /Ви купили цей банк/);
  await shot('deal-done');
  await closeSheet(tab);
  assert.equal(await tab.locator('.city li').count(), banks - 1);
  await tab.click('#tab-bank');
  assert.equal(await tab.locator('.case', { hasText: 'кредитів мертві' }).count(), 0, 'лист про куплений банк лишився на столі');
  assert.match(await tab.textContent('.street--main'), /Тепер/);
  await tab.screenshot({ path: `${shots}/${prefix}deal-street.png`, fullPage: true });
  for (let i = 0; i < 4 && (await tab.locator('.case', { hasText: 'переносимо рахунки' }).count()) === 0; i += 1) await tab.click('#step-week');
  await tab.screenshot({ path: `${shots}/${prefix}merger-case.png`, fullPage: true });
  await tab.locator('.case', { hasText: 'переносимо рахунки' }).locator('.option').last().click();
  await noSidewaysScroll(tab, 'після купівлі');
}

/** Гра напередодні програми «Доступна іпотека»: роздріб веде гравець, решту — заступники. */
function beforeProgram() {
  const sim = createSimulation('career', { seed: 7 });
  const act = (type, params) => sim.dispatch({ type, params }).ok;
  while (sim.state.isAlive && sim.ticks < 103) {
    for (const area of sim.state.granted) if (!sim.state.isDeputised(area)) act('area.delegate', { area, on: true });
    sim.tick();
  }
  act('area.delegate', { area: 'retail', on: false });
  for (const product of ['car', 'home']) act('secured.sell', { product });
  return saveGame('career', 7, sim);
}

/** Іпотека й автокредити: запуск, внесок, державна програма, ножиці ставок. */
async function pledge(options, prefix) {
  const tab = await open(options);
  await begin(tab, 'sandbox');
  await openSheet(tab, 'node-secured');
  await tab.screenshot({ path: `${shots}/${prefix}secured-new.png` });
  await tab.click('#loan-car [data-command="secured.open"]');
  assert.match(await tab.textContent('#loan-car h3'), /видаємо/);
  await tab.click('#choice-down-car-2');
  assert.equal(await tab.getAttribute('#choice-down-car-2', 'aria-pressed'), 'true');
  await tab.locator('#loan-home [data-command="secured.open"]').click();
  await closeSheet(tab);
  await live(tab, 1);
  assert.match(await tab.textContent('.outside figcaption'), /авто й квартири/);

  await tab.evaluate((game) => window.localStorage.setItem('uabanksim.v2', JSON.stringify(game)), beforeProgram());
  await tab.reload();
  await tab.click('[data-do="resume"]');
  const letter = tab.locator('.case', { hasText: 'Доступна іпотека' });
  for (let i = 0; i < 6 && (await letter.count()) === 0; i += 1) await tab.click('#step-week');
  await tab.screenshot({ path: `${shots}/${prefix}program-case.png`, fullPage: true });
  await letter.locator('.option').first().click();
  await tab.click('#step-week');
  await tab.locator('.street--main [data-value="secured"]').first().click();
  assert.match(await tab.textContent('#loan-home'), /ви в програмі/);
  assert.match(await tab.textContent('#loan-home .scissors'), /Чи окупаються/);
  assert.ok((await tab.$eval('.sheet__body', (e) => e.scrollWidth - e.clientWidth)) <= 0, 'панель застави їздить убік');
  await tab.waitForTimeout(260);
  for (const id of ['car', 'home']) {
    await tab.locator(`#loan-${id}`).evaluate((e) => e.scrollIntoView());
    await tab.screenshot({ path: `${shots}/${prefix}secured-${id}.png` });
  }
}

/** Банк із терміналами, куди от-от напише мережа магазинів. */
function beforeTender() {
  const sim = createSimulation('crisis-2022', { seed: 7 });
  const act = (type, params) => sim.dispatch({ type, params }).ok;
  for (const area of ['retail', 'treasury', 'network', 'risk', 'board']) act('area.delegate', { area, on: true });
  act('acquiring.launch', {});
  while (!sim.openCases.some((c) => c.kind === 'chain-tender') || sim.ticks < 30) {
    for (const c of [...sim.openCases]) if (c.area === 'corporate') act('case.resolve', { id: c.id, option: c.advice?.option ?? c.fallback });
    sim.tick();
  }
  return saveGame('crisis-2022', 7, sim);
}

/** Еквайринг: кав'ярня без термінала, запуск, тариф, лист від мережі, договори. */
async function tills(options, prefix) {
  const tab = await open(options);
  const shot = async (name) => {
    await tab.waitForTimeout(260);
    assert.ok((await tab.$eval('.sheet__body', (e) => e.scrollWidth - e.clientWidth)) <= 0, `${name}: панель їздить убік`);
    await tab.screenshot({ path: `${shots}/${prefix}${name}.png` });
  };
  await begin(tab, 'sandbox');
  assert.match(await tab.textContent('.street--main'), /ГОТІВКА/);
  await tab.locator('.street--main [data-value="acquiring"]').first().click();
  assert.equal(await tab.locator('.slip').count(), 2);
  await shot('tills-new');
  await tab.click('[data-command="acquiring.launch"]');
  await tab.click('#choice-tariff-2');
  assert.equal(await tab.getAttribute('#choice-tariff-2', 'aria-pressed'), 'true');
  await closeSheet(tab);
  await live(tab, 2);
  assert.match(await tab.textContent('.outside figcaption'), /карткою через ваш термінал/);

  await tab.evaluate((game) => window.localStorage.setItem('uabanksim.v2', JSON.stringify(game)), beforeTender());
  await tab.reload();
  await tab.click('[data-do="resume"]');
  const letter = tab.locator('.case', { hasText: 'потрібен банк для кас' });
  await letter.scrollIntoViewIfNeeded();
  await tab.screenshot({ path: `${shots}/${prefix}tender-case.png`, fullPage: true });
  await letter.locator('.option').first().click();
  await openSheet(tab, 'node-firms');
  await tab.click('#open-acquiring');
  assert.ok((await tab.locator('.stores li').count()) > 0, 'мереж із договором не видно');
  await shot('tills');
  await tab.locator('.stores').evaluate((e) => e.scrollIntoView({ block: 'end' }));
  await shot('tills-chains');
}

/** Гра до кінця: бездіяльного гравця чекає підсумок, а не порожній екран. */
async function finale() {
  // Без анімації хід «До події» миттєвий: заразом перевіряємо й цей режим.
  const tab = await open({ viewport: { width: 1000, height: 800 }, colorScheme: 'light', reducedMotion: 'reduce' });
  await begin(tab, 'crisis-2022');
  for (let i = 0; i < 80 && (await tab.locator('#finale').count()) === 0; i += 1) {
    await tab.click('#step-event');
    await tab.waitForSelector('#step-event');
  }
  const text = await tab.textContent('#finale');
  await tab.screenshot({ path: `${shots}/finale.png` });
  await tab.click('#finale [data-do="restart"]');
  assert.equal(await tab.locator('[data-do="resume"]').count(), 0, 'завершену гру не можна продовжити');
  return text.replace(/\s+/g, ' ').slice(0, 220);
}

const [played, ending] = await Promise.all([desktop(), finale(), phone(390, 'dark', 'crisis-2022', 'phone-'), phone(360, 'light', 'career', 'small-'),
  pledge({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' }, ''),
  pledge({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' }, 'phone-'),
  tills({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' }, 'phone-'),
  tills({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' }, ''),
  deal({ viewport: { width: 1360, height: 900 }, colorScheme: 'light' }, ''),
  deal({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' }, 'phone-')]);
await browser.close();
assert.deepEqual(errors, [], 'помилки в консолі');
console.log('Інтерфейс працює:', played, ending);
