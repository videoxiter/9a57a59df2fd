// Сборка SVG для сайта и прозрачных PNG для Windows из одних контуров.
const fs = require('node:fs');
const path = require('node:path');

const octagon = 'M24 43 46 21h52l22 22v55l-22 25H46L24 98z';
const shield = 'M72 16 121 40v43c0 20-23 38-49 49-26-11-49-29-49-49V40z';
const prism = 'M74 19 124 61l-13 49-39 18-43-23-10-43z';
const bezel = 'M41 23h62l17 18v62l-17 18H41l-17-18V41z';
const round = 'M72 18a54 54 0 1 1 0 108 54 54 0 1 1 0-108z';
const gold = ['#F8CE78', '#7C3F17'];
const silver = ['#D3E0EC', '#485C74'];
const copper = ['#F5B68B', '#834732'];
const blue = ['#94E8F4', '#225780'];
const green = ['#A9EDB9', '#22624E'];
const purple = ['#C3B2FD', '#524082'];
const rose = ['#FFB0BA', '#862F43'];

const awards = {
  think_different: [prism, ['#68F6D4','#006971'], 'M69 51H46v49h47V77 M59 85l15-15 7 6 22-29 M84 47h19v19'],
  deadline_hero: [shield, ['#FFD284','#B22C20'], 'M79 40 51 77h19l-5 27 29-40H75z M48 49l5 4m43-4-5 4'],
  ai_innovator: [bezel, ['#E1B7FF','#5931AC'], 'M51 67V51h16m10 0h16v16m0 10v16H77m-10 0H51V77 M72 55Q75 69 89 72 75 75 72 89 69 75 55 72 69 69 72 55Z M51 60h-8m8 24h-8m50-24h8m-8 24h8'],
  legend: [octagon, gold, 'm43 61 16 12 13-24 13 24 16-12-7 33H50z M54 103h36'],
  pro: [octagon, silver, 'M48 61h48v35H48z M60 61V50h24v11 M48 74l24 7 24-7 M72 76v9'],
  growing: [prism, copper, 'M46 96h53 M50 86V75m20 11V64m20 22V51'],
  starter: [round, silver, 'M72 98V73m0 10C51 84 45 69 46 59c16 0 26 6 26 22m0-6c0-15 8-25 25-26 1 15-8 26-25 26 M54 99h36'],
  top: [octagon, blue, 'M54 48h36v19c0 13-8 21-18 21s-18-8-18-21z M54 54H41v7c0 10 7 16 15 16m34-23h13v7c0 10-7 16-15 16 M72 88v13m-13 0h26'],
  perfect: [round, gold, 'm72 42 8 18 20 2-15 13 4 20-17-10-17 10 4-20-15-13 20-2z'],
  quality: [shield, blue, 'm45 76 18 17 35-41'],
  learning: [bezel, purple, 'M44 53h13c8 0 12 4 15 8 3-4 7-8 15-8h13v40H86c-7 0-11 3-14 6-3-3-7-6-14-6H44z M72 61v38'],
  initiative: [prism, gold, 'M65 87c0-10-12-14-12-25a19 19 0 0 1 38 0c0 11-12 15-12 25z M65 98h14 M72 37v-4 M43 48l-5-4m63 4 5-4'],
  engagement: [shield, green, 'M61 60a11 11 0 1 1 22 0 11 11 0 1 1-22 0z M48 65a8 8 0 0 0 0 16m48-16a8 8 0 0 1 0 16 M52 98a20 20 0 0 1 40 0 M36 94c1-5 5-8 10-8m62 8c-1-5-5-8-10-8'],
  discipline: [bezel, rose, 'M58 54H51v45h42V54h-7 M61 48h22v14H61z M61 80l7 7 15-16'],
  breakthrough: [prism, green, 'm40 98 26-28 14 13 25-32m-20 0h20v20'],
  stability: [round, blue, 'M65 51a7 7 0 1 1 14 0 7 7 0 1 1-14 0z M72 58v40 M61 70h22 M45 78v8c3 9 12 16 27 16s24-7 27-16v-8 M45 78l9 5m45-5-9 5'],
  hero: [shield, rose, 'M52 60V49h40v11 M43 59h58v39H43z M72 68v21m-10-10h20'],
  changer: [prism, purple, 'M67 47c0 16-7 23-23 23 16 0 23 7 23 23 0-16 7-23 23-23-16 0-23-7-23-23z M95 43v18m-9-9h18 M95 84v16m-8-8h16'],
  seller: [round, green, 'M67 59a16 16 0 1 1 32 0 16 16 0 1 1-32 0z M83 54v10 M43 82h17l10 5h12m-39 9h40l17-13c3-4-1-8-5-5l-13 9'],
  budget: [bezel, blue, 'M49 54v42h48 M60 64l14 10 8-4 15 13M85 83h12V71'],
  ai_leader: [octagon, purple, 'M53 53h38v38H53z M64 65h16v14H64z M62 44v9m20-9v9 M62 91v9m20-9v9 M44 62h9m-9 20h9m38-20h9m-9 20h9'],
  time_keeper: [bezel, purple, 'M52 48h40m-40 49h40M58 51c0 12 3 14 14 21-11 7-14 9-14 22m28-43c0 12-3 14-14 21 11 7 14 9 14 22'],
  praise: [round, gold, 'M46 63h20l24-12v42L66 81H46z M56 81l6 17h12l-6-16 M99 64l7-4m-7 20 7 4'],
};

function svg([frame, [light, dark], mark]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144">
  <defs><linearGradient id="face" x1="25%" y1="15%" x2="79%" y2="92%"><stop stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>
  <path d="${frame}" transform="translate(0 5)" fill="${dark}" stroke="${dark}" stroke-width="5" stroke-linejoin="round"/>
  <path d="${frame}" fill="url(#face)" stroke="${light}" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="${frame}" transform="translate(11 11) scale(.845)" fill="none" stroke="#fff" stroke-opacity=".43" stroke-width="1.6"/>
  <g fill="none" stroke-linejoin="round" stroke-linecap="round">
    <path d="${mark}" stroke="#172330" stroke-opacity=".70" stroke-width="12"/>
    <path d="${mark}" stroke="#fff8e9" stroke-width="6"/>
  </g>
</svg>\n`;
}

async function main() {
  const { chromium } = require(process.argv[2] || 'playwright');
  const root = path.join(__dirname, '..');
  const web = path.join(root, 'assets/img/awards/digital');
  const desktop = path.join(root, 'app/tray/icons/awards');
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    const page = await browser.newPage({ viewport: { width: 80, height: 80 } });
    fs.mkdirSync(web, { recursive: true });
    fs.mkdirSync(desktop, { recursive: true });
    for (const [id, spec] of Object.entries(awards)) {
      if (process.argv.length > 3 && !process.argv.slice(3).includes(id)) continue;
      const source = svg(spec);
      await page.setContent(`<style>body{margin:0}svg{display:block;width:80px;height:80px}</style>${source}`);
      const png = await page.screenshot({ omitBackground: true });
      fs.writeFileSync(path.join(web, `${id}.svg`), source);
      fs.writeFileSync(path.join(desktop, `${id}.png`), png);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
