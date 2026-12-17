// Draws every panel of the profile README from live data.
//   GH_TOKEN=<token> node tools/build.mjs      (or: node tools/build.mjs raw.json, for cached data)
// Moving panels are rendered frame by frame in Chrome and saved as animated WebP;
// still ones are SVG with their fonts inside.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { fetchRaw, LOGIN } from "./data.mjs";
import { camera, render, prism, rotY, rotX, rotZ, add, mul, norm, mix, hex, hash } from "./three.mjs";

const ASSETS = new URL("../assets/", import.meta.url);
const FONTS = new URL("./fonts/", import.meta.url);
const W = 880;
const C = {
  bg0: "#121c58", bg1: "#060a24", frame: "#2a3890", ink: "#f3f5ff", faint: "#8f9ad8", dim: "#4c58a0",
  cyan: "#5ee6ff", violet: "#a78bff", pink: "#ff5fa8", amber: "#ffc24a", mint: "#5effc2",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fmt = n => Math.round(n).toLocaleString("en-US");
const r1 = n => Math.round(n * 10) / 10;
const ampm = h => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;

/* ----------------------------------------------------------------- data */
function shape(u) {
  const c = u.contributionsCollection;
  const days = c.contributionCalendar.weeks.flatMap((w, wi) => w.contributionDays.map(d => ({ ...d, n: d.contributionCount, w: wi, wd: new Date(d.date + "T12:00:00Z").getUTCDay() })));
  const NW = c.contributionCalendar.weeks.length, start = days[0].date;
  let longest = 0, run = 0;
  for (const d of days) { run = d.n ? run + 1 : 0; longest = Math.max(longest, run); }
  let current = 0, k = days.length - 1;
  if (!days[k].n) k--;
  for (; k >= 0 && days[k].n; k--) current++;
  const langs = {};
  for (const r of u.repositories.nodes) if (r.name !== LOGIN) for (const e of r.languages.edges) langs[e.node.name] = (langs[e.node.name] || 0) + e.size;
  const lt = Object.values(langs).reduce((a, b) => a + b, 0) || 1;

  const commits = u.commits.filter(x => x.at.slice(0, 10) >= start);
  const hours = Array(24).fill(0), weekdays = Array(7).fill(0), add = Array(NW).fill(0), del = Array(NW).fill(0);
  for (const x of commits) {
    hours[+x.at.slice(11, 13)]++;
    weekdays[new Date(x.at.slice(0, 10) + "T12:00:00Z").getUTCDay()]++;
    const w = Math.floor((Date.parse(x.at.slice(0, 10)) - Date.parse(start)) / 864e5 / 7);
    if (w >= 0 && w < NW) { add[w] += x.add; del[w] += x.del; }
  }
  // Lines in and out, day by day, from the first day with code to today.
  const byDay = new Map();
  for (const x of commits) { const d = x.at.slice(0, 10), e = byDay.get(d) || { add: 0, del: 0 }; e.add += x.add; e.del += x.del; byDay.set(d, e); }
  const first = [...byDay.keys()].sort()[0] || days.at(-1).date;
  const lineDays = days.filter(d => d.date >= first).map(d => ({ date: d.date, ...(byDay.get(d.date) || { add: 0, del: 0 }) }));
  const prs = u.prs.map(p => ({ created: p.createdAt, mins: p.mergedAt ? (Date.parse(p.mergedAt) - Date.parse(p.createdAt)) / 6e4 : null, lines: p.additions + p.deletions, files: p.changedFiles, state: p.state }));
  const merged = prs.filter(p => p.mins != null).map(p => p.mins).sort((a, b) => a - b);
  return {
    days, NW, start, longest, current,
    total: c.contributionCalendar.totalContributions, active: days.filter(d => d.n).length,
    busiest: days.reduce((a, b) => (b.n > a.n ? b : a)), last: days[days.length - 1],
    commits: c.totalCommitContributions, reviews: c.totalPullRequestReviewContributions,
    hours, weekdays, add, del, lineDays, linesAdded: add.reduce((a, b) => a + b, 0), linesDeleted: del.reduce((a, b) => a + b, 0),
    prs, prCount: prs.length, mergedCount: merged.length, closedCount: prs.filter(p => p.state === "CLOSED").length,
    medianMerge: merged[merged.length >> 1] ?? 0, under10: merged.filter(m => m < 10).length,
    repos: u.repositories.totalCount, stars: u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
    followers: u.followers.totalCount, joined: new Date(u.createdAt).getUTCFullYear(),
    langs: Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([n, v]) => [n, v / lt]).filter(([, f]) => f >= .005),
  };
}

/* ------------------------------------------------------- shared pieces */
const font = (name, file) => `@font-face{font-family:${name};font-weight:100 900;src:url(data:font/woff2;base64,${fs.readFileSync(new URL(file, FONTS)).toString("base64")}) format("woff2")}`;
const FONT_CSS = font("U", "unbounded-latin.woff2") + font("B", "bricolage-latin.woff2");
const TEXT_CSS = `.u{font-family:U,'Arial Black',sans-serif}.b{font-family:B,'Segoe UI',Arial,sans-serif}`;
const bg = (H, id = "g") => `<defs><radialGradient id="${id}" cx="70%" cy="35%" r="85%"><stop offset="0" stop-color="${C.bg0}"/><stop offset="1" stop-color="${C.bg1}"/></radialGradient></defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="url(#${id})" stroke="${C.frame}" stroke-width="2"/>`;
const stars = (H, n, seed = 1) => Array.from({ length: n }, (_, k) => {
  const x = 20 + hash(k * 3.1 + seed) * (W - 40), y = 16 + hash(k * 7.7 + seed) * (H - 32), r = .5 + hash(k * 1.3 + seed) * 1.1;
  return `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="#fff" opacity="${r1(.15 + hash(k + seed) * .5)}"/>`;
}).join("");
const title = (x, y, s) => `<text x="${x}" y="${y}" class="u" font-size="15" font-weight="500" fill="${C.faint}" letter-spacing=".5">${s}</text>`;
// Every panel is signed in its corner, so a copy carries its credit.
const sig = H => `<text x="${W - 30}" y="${H - 16}" text-anchor="end" class="b" font-size="11" fill="${C.faint}" opacity=".75">design © 2026 Tred · CC BY 4.0</text>`;
const svgDoc = (H, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${label}"><style>${FONT_CSS}${TEXT_CSS}</style>${body}${sig(H)}</svg>`;
const rgb = c => `rgb(${c.map(v => Math.max(0, Math.min(255, Math.round(v)))).join(",")})`;

/* ------------------------------------------------- 1. the year, a planet */
// The year wraps the planet once: weeks round the equator, the seven days from north to south.
// Quiet days are sea; a day with work is land, as high as its count.
function planetModel(S) {
  const SUB = 2, NLON = S.NW * SUB, BAND = 38, ND = 7;
  const lats = [90, 76, 63, 50];
  for (let j = 0; j <= ND * SUB; j++) lats.push(BAND - (2 * BAND) * j / (ND * SUB));
  lats.push(-50, -63, -76, -90);
  const max = Math.max(...S.days.map(d => d.n), 1);
  const cell = new Map(S.days.map(d => [`${d.w},${d.wd}`, Math.pow(d.n / max, .5)]));
  // A value at every vertex of the band: a tent over the neighbouring days.
  const value = (i, j) => {
    if (j < 4 || j > 4 + ND * SUB) return 0;
    const w = i / SUB, d = (j - 4) / SUB;
    let s = 0, ws = 0;
    for (let cw = Math.floor(w) - 1; cw <= Math.floor(w) + 1; cw++) for (let cd = Math.floor(d) - 1; cd <= Math.floor(d) + 1; cd++) {
      if (cd < 0 || cd >= ND) continue;
      const k = Math.max(0, 1 - Math.abs(w - (cw + .5))) * Math.max(0, 1 - Math.abs(d - (cd + .5)));
      s += k * (cell.get(`${(cw + S.NW) % S.NW},${cd}`) || 0); ws += k;
    }
    return ws ? s / ws : 0;
  };
  const lon = i => (i / NLON) * 2 * Math.PI;
  const V = lats.map((lat, j) => Array.from({ length: NLON }, (_, i) => {
    const v = value(i, j), la = lat * Math.PI / 180, lo = lon(i);
    const r = 1 + (v > .001 ? .34 * v : Math.abs(lat) > 70 ? 0 : (Math.abs(lat) > 60 ? .012 : .006) * hash(i * 31 + j * 7));
    return { p: [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)], v, lat };
  }));
  const SEA = hex("#2348d8"), SEA2 = hex("#1b37b0"), SAND = hex("#ffd98c"), MINT = hex("#55e3ac"), LILAC = hex("#a48cff"), SNOW = hex("#f6f7ff"), ICE = hex("#e2eaff");
  const land = h => h < .25 ? mix(MINT, hex("#3fc49a"), h / .25) : h < .6 ? mix(hex("#3fc49a"), LILAC, (h - .25) / .35) : mix(LILAC, SNOW, Math.min(1, (h - .6) / .3));
  const tris = [];
  // Each polar cap is one polygon: a fan of hair-thin triangles leaves seams at the pole.
  tris.push({ p: V[1].map(x => x.p), c: ICE, o: [0, 0, 0] }, { p: V[lats.length - 2].map(x => x.p), c: ICE, o: [0, 0, 0] });
  for (let j = 1; j < lats.length - 2; j++) for (let i = 0; i < NLON; i++) {
    const a = V[j][i], b = V[j][(i + 1) % NLON], c = V[j + 1][(i + 1) % NLON], d = V[j + 1][i];
    for (const q of [[a, b, c], [a, c, d]]) {
      const vs = q.map(x => x.v), vmax = Math.max(...vs), vavg = (vs[0] + vs[1] + vs[2]) / 3, lat = Math.abs(lats[j] + lats[j + 1]) / 2;
      const col = lat > 58 ? ICE : vmax < .02 ? mix(SEA, SEA2, hash(i * 13 + j * 5) * .6) : vavg < .05 ? SAND : land(vavg / .9);
      const sea = lat <= 58 && vmax < .02;
      tris.push({ p: q.map(x => x.p), c: col, o: [0, 0, 0], ...(sea ? { spec: .55, shin: 40 } : {}) });
    }
  }
  // A beacon on today.
  const la = (BAND - (2 * BAND) * (S.last.wd + .5) / ND) * Math.PI / 180, lo = (S.last.w + .5) / S.NW * 2 * Math.PI;
  const up = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  const base = mul(up, 1 + .34 * (cell.get(`${S.last.w},${S.last.wd}`) || 0)), tip = mul(up, 1.5);
  const side = norm([Math.cos(lo), 0, -Math.sin(lo)]), fwd = norm([up[1] * side[2] - up[2] * side[1], up[2] * side[0] - up[0] * side[2], up[0] * side[1] - up[1] * side[0]]);
  const ring = [0, 1, 2].map(k => add(base, add(mul(side, .022 * Math.cos(k * 2.094)), mul(fwd, .022 * Math.sin(k * 2.094)))));
  const beacon = ring.map((p, k) => ({ p: [p, ring[(k + 1) % 3], tip], c: hex(C.pink), e: true, two: true }));
  return { tris, beacon, tip };
}

function planetFrame(S, M, t, H) {
  // The first frame faces the busiest week.
  const spin = -t * 2 * Math.PI - (S.busiest.w + .5) / S.NW * 2 * Math.PI, tilt = .34;
  const xf = p => rotX(rotZ(rotY(p, spin), .2), tilt);
  const cam = camera([0, 0, 5.1], [0, 0, 0], 30, H, 600, H / 2 + 6);
  const tris = M.tris.map(x => ({ ...x, p: x.p.map(xf) }));
  const planet = render(tris, cam, { light: [-.7, .55, .6], amb: .26, dif: .86, fog: { c: hex("#0b1240"), near: 4.1, far: 5.3, amt: .55 } });
  const tipW = xf(M.tip), tipVisible = tipW[2] > -.2;
  const beacon = tipVisible ? render(M.beacon.map(x => ({ ...x, p: x.p.map(xf) })), cam) : "";
  // Month names ride above the band, fading round the back.
  let months = "";
  for (let m = 0; m < 12; m++) {
    const d = S.days.find(x => +x.date.slice(5, 7) === m + 1 && +x.date.slice(8, 10) <= 7);
    if (!d) continue;
    const lo = (d.w + .5) / S.NW * 2 * Math.PI, p = xf([1.16 * Math.sin(lo) * Math.cos(.82), 1.16 * Math.sin(.82), 1.16 * Math.cos(lo) * Math.cos(.82)]);
    if (p[2] < .25) continue;
    const [x, y] = cam.project(p);
    months += `<text x="${r1(x)}" y="${r1(y)}" text-anchor="middle" class="u" font-size="12" font-weight="500" fill="#fff" opacity="${r1(Math.min(1, (p[2] - .25) * 2.2))}">${MONTHS[m]}</text>`;
  }
  const [px, py] = cam.project([0, 0, 0]), [ex] = cam.project([1, 0, 0]), R = Math.abs(ex - px);
  const tip = cam.project(tipW), pulse = .5 + .5 * Math.sin(t * 2 * Math.PI * 6);
  const busy = new Date(S.busiest.date + "T12:00:00Z");
  return `<defs><radialGradient id="atm"><stop offset=".8" stop-color="#4d7bff" stop-opacity=".5"/><stop offset="1" stop-color="#4d7bff" stop-opacity="0"/></radialGradient></defs>
${bg(H)}${stars(H, 90)}
<circle cx="${r1(px)}" cy="${r1(py)}" r="${r1(R * 1.3)}" fill="url(#atm)"/>
${planet}${beacon}
${tipVisible ? `<circle cx="${r1(tip[0])}" cy="${r1(tip[1])}" r="${r1(4 + pulse * 5)}" fill="${C.pink}" opacity="${r1(.9 - pulse * .6)}"/>` : ""}
${months}
<text x="44" y="70" class="u" font-size="20" font-weight="600" fill="${C.ink}">ItsTreh</text>
<text x="40" y="186" class="u" font-size="96" font-weight="800" letter-spacing="-4" fill="${C.ink}">${fmt(S.total)}</text>
<text x="46" y="222" class="b" font-size="21" fill="${C.ink}">contributions this year</text>
<text x="46" y="276" class="b" font-size="16" fill="${C.faint}">One tile a day, once round the planet.</text>
<text x="46" y="298" class="b" font-size="16" fill="${C.faint}">Quiet days are sea, busy days mountains.</text>
<g transform="translate(46 360)">
  <text class="u" font-size="34" font-weight="700" fill="${C.mint}">${S.active}</text><text x="2" y="24" class="b" font-size="14" fill="${C.faint}">days on dry land</text>
  <text x="150" class="u" font-size="34" font-weight="700" fill="${C.amber}">${S.busiest.n}</text><text x="152" y="24" class="b" font-size="14" fill="${C.faint}">on the highest peak,</text><text x="152" y="42" class="b" font-size="14" fill="${C.faint}">${MONTHS[busy.getUTCMonth()]} ${busy.getUTCDate()}</text>
</g>
<g transform="translate(46 ${H - 40})"><circle r="5" cy="-5" fill="${C.pink}"/><text x="14" class="b" font-size="14" fill="${C.faint}">today</text></g>`;
}

/* ------------------------------------------------------ 2. the numbers */
function cube(x, y, s, col, lit) {
  const c = hex(col), top = lit ? mix(c, [255, 255, 255], .35) : hex("#26307a"), l = lit ? c : hex("#1b2463"), r = lit ? mix(c, [0, 0, 40], .3) : hex("#141b4e");
  const P = pts => pts.map(([a, b]) => `${r1(x + a * s)},${r1(y + b * s)}`).join(" ");
  return `<polygon points="${P([[0, -.5], [.87, 0], [0, .5], [-.87, 0]])}" fill="${rgb(top)}"/><polygon points="${P([[-.87, 0], [0, .5], [0, 1.5], [-.87, 1]])}" fill="${rgb(l)}"/><polygon points="${P([[0, .5], [.87, 0], [.87, 1], [0, 1.5]])}" fill="${rgb(r)}"/>`;
}
function numbers(S) {
  const H = 440;
  const big = (x, y, n, col, size = 64) => `<text x="${x}" y="${y}" class="u" font-size="${size}" font-weight="800" letter-spacing="-2" fill="${col}">${n}</text>`;
  const small = (x, y, s, col = C.faint, size = 16) => `<text x="${x}" y="${y}" class="b" font-size="${size}" fill="${col}">${s}</text>`;
  let s = bg(H, "gn") + stars(H, 30, 7);
  s += big(44, 108, fmt(S.commits), C.ink) + small(48, 138, "commits this year", C.ink, 18);
  s += big(330, 108, fmt(S.prCount), C.ink) + small(334, 138, "pull requests", C.ink, 18) + small(334, 162, `${S.mergedCount} merged, ${S.closedCount} closed`);
  s += big(616, 108, S.current, C.pink) + small(620, 138, "day streak right now", C.ink, 18);
  for (let k = 0; k < Math.max(7, S.longest); k++) s += cube(700 + k * 21, 66, 11, C.pink, k < S.current);
  s += small(620, 162, `best run: ${S.longest} days`);
  s += `<line x1="44" y1="200" x2="${W - 44}" y2="200" stroke="${C.frame}" stroke-width="1.5" stroke-dasharray="2 6"/>`;
  s += big(44, 290, `+${fmt(S.linesAdded)}`, C.cyan, 52) + small(48, 320, "lines written", C.ink, 18);
  s += big(44, 378, `−${fmt(S.linesDeleted)}`, C.violet, 38) + small(48, 400, "lines deleted, which counts too");
  const m = S.medianMerge, mv = m < 60 ? m.toFixed(1) : (m / 60).toFixed(1);
  s += big(470, 290, `${mv}<tspan font-size="24" dx="6" letter-spacing="0">${m < 60 ? "min" : "h"}</tspan>`, C.amber, 52);
  s += small(474, 320, "from opening a pull request to merging it,", C.ink, 18) + small(474, 342, "on a typical one");
  s += `<g transform="translate(474 384)">${[[S.repos, "public repos"], [S.stars, "stars"], [S.followers, "followers"], [S.joined, "joined"]].map(([n, l], k) => `<text x="${k * 92}" class="u" font-size="22" font-weight="700" fill="${C.ink}">${n}</text><text x="${k * 92}" y="20" class="b" font-size="13" fill="${C.faint}">${l}</text>`).join("")}</g>`;
  return svgDoc(H, `${S.commits} commits this year, ${S.prCount} pull requests (${S.mergedCount} merged), a ${S.current}-day streak (best ${S.longest}), ${fmt(S.linesAdded)} lines written and ${fmt(S.linesDeleted)} deleted, pull requests merged in a median ${S.medianMerge.toFixed(1)} minutes. ${S.repos} public repos, ${S.stars} stars, ${S.followers} followers, joined ${S.joined}.`, s);
}

/* --------------------------------------------------- 3. when, a dial */
const HOUR_COLS = ["#8f7bff", "#ff6fb0", "#ffc24a", "#5ee6ff"].map(hex);
const hourCol = h => { const f = (h / 24) * 4, k = Math.floor(f) % 4; return mix(HOUR_COLS[k], HOUR_COLS[(k + 1) % 4], f - Math.floor(f)); };
function dialFrame(S, t, H) {
  const cam = camera([0, 3.4, 3.4], [0, 0, .12], 34, H, 290, H / 2 + 8);
  const max = Math.max(...S.hours, 1), tris = [], blocks = [];
  const hand = t * 2 * Math.PI;
  const ang = h => (h / 24) * 2 * Math.PI;
  const at = (r, a, y) => [r * Math.sin(a), y, -r * Math.cos(a)];
  const N = 48, plateTop = Array.from({ length: N }, (_, k) => at(1.16, k / N * 2 * Math.PI, 0)), plateBot = plateTop.map(p => [p[0], -.09, p[2]]);
  tris.push(...prism(plateBot, plateTop, hex("#1c2873"), [0, -.05, 0]));
  // An hour a block, as high as its commits; the hand lights each one as it passes.
  for (let h = 0; h < 24; h++) {
    const a0 = ang(h) + .025, a1 = ang(h + 1) - .025, ht = .03 + .62 * S.hours[h] / max;
    const since = ((hand - ang(h + .5)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    const col = mix(hourCol(h), [255, 255, 255], Math.exp(-since * 2.2) * .55);
    const outline = [at(.36, a0, 0), at(.36, a1, 0), at(1.05, a1, 0), at(1.05, (a0 + a1) / 2, 0), at(1.05, a0, 0)];
    const ctr = [Math.sin((a0 + a1) / 2) * .7, ht / 2, -Math.cos((a0 + a1) / 2) * .7];
    blocks.push({ ctr, tris: prism(outline, outline.map(p => [p[0], ht, p[2]]), col, ctr) });
  }
  const hb = [at(.04, hand - 1.57, 0), at(.04, hand + 1.57, 0), at(1.1, hand, 0)];
  tris.push(...prism(hb.map(p => [p[0], .01, p[2]]), hb.map(p => [p[0], .05, p[2]]), hex("#ffffff"), [0, .03, 0]));
  // The plate and the hand lie under everything, so they go first; then each block whole,
  // the farthest first. Sorting single faces let the plate's big triangles cut into the blocks.
  const look = { light: [-.4, .9, .5], amb: .42, dif: .7 };
  const dist = p => Math.hypot(p[0] - cam.eye[0], p[1] - cam.eye[1], p[2] - cam.eye[2]);
  const scene = render(tris, cam, look) + blocks.sort((x, y) => dist(y.ctr) - dist(x.ctr)).map(k => render(k.tris, cam, look)).join("");
  const labels = [0, 6, 12, 18].map(h => { const [x, y] = cam.project(at(1.34, ang(h), 0)); return `<text x="${r1(x)}" y="${r1(y + 5)}" text-anchor="middle" class="u" font-size="13" font-weight="600" fill="${C.faint}">${ampm(h)}</text>`; }).join("");
  const peak = S.hours.indexOf(max), total = S.hours.reduce((a, b) => a + b, 0) || 1;
  const day = S.hours.slice(9, 17).reduce((a, b) => a + b, 0) / total, late = (S.hours.slice(22).reduce((a, b) => a + b, 0) + S.hours.slice(0, 5).reduce((a, b) => a + b, 0)) / total;
  const wd = S.weekdays.indexOf(Math.max(...S.weekdays));
  return `${bg(H, "gd")}${stars(H, 40, 3)}
${title(44, 54, "when i code")}${scene}${labels}
<text x="560" y="128" class="u" font-size="64" font-weight="800" letter-spacing="-2" fill="${rgb(hourCol(peak))}">${ampm(peak).replace(" ", "")}</text>
<text x="564" y="158" class="b" font-size="18" fill="${C.ink}">is my busiest hour</text>
<text x="560" y="226" class="u" font-size="34" font-weight="700" fill="${C.ink}">${Math.round(day * 100)}%</text>
<text x="564" y="250" class="b" font-size="15" fill="${C.faint}">of commits land between 9 and 5</text>
<text x="560" y="306" class="u" font-size="34" font-weight="700" fill="${C.ink}">${Math.round(late * 100)}%</text>
<text x="564" y="330" class="b" font-size="15" fill="${C.faint}">after 10 at night</text>
<text x="560" y="386" class="u" font-size="26" font-weight="700" fill="${C.ink}">${DAYS[wd]}s</text>
<text x="564" y="408" class="b" font-size="15" fill="${C.faint}">are the busiest day</text>`;
}

/* ---------------------------------------------- 4. languages, as gems */
const LANG_COLS = [C.amber, C.cyan, C.pink, C.mint, C.violet, "#ff9b6a"].map(hex);
function gem(r, col) {
  const N = 6, ring = Array.from({ length: N }, (_, k) => [r * .78 * Math.cos(k / N * 2 * Math.PI), r * .18, r * .78 * Math.sin(k / N * 2 * Math.PI)]);
  const crown = Array.from({ length: N }, (_, k) => [r * .42 * Math.cos((k + .5) / N * 2 * Math.PI), r * .52, r * .42 * Math.sin((k + .5) / N * 2 * Math.PI)]);
  const tip = [0, -r * 1.15, 0], top = [0, r * .52, 0], tris = [], o = [0, 0, 0];
  for (let k = 0; k < N; k++) {
    const a = ring[k], b = ring[(k + 1) % N], c = crown[k], d = crown[(k + N - 1) % N];
    tris.push({ p: [a, b, tip], c: mix(col, [10, 10, 60], .12), o });
    tris.push({ p: [a, b, c], c: mix(col, [255, 255, 255], .1 * (k % 2)), o }, { p: [a, c, d], c: mix(col, [255, 255, 255], .2), o });
    tris.push({ p: [c, crown[(k + 1) % N], top], c: mix(col, [255, 255, 255], .3), o: [0, -r, 0] });
  }
  return tris;
}
function gemsFrame(S, t, H) {
  const L = S.langs.slice(0, 6), maxF = L[0][1];
  const xs = [170, 370, 510, 640, 770, 850];
  let s = `${bg(H, "gg")}${stars(H, 40, 11)}${title(44, 54, "what i write in")}`;
  L.forEach(([name, f], k) => {
    const r = .32 + .68 * Math.cbrt(f / maxF), cx = xs[k], baseY = 150;
    const bob = Math.sin(t * 2 * Math.PI + k * 1.3) * .09, lift = [0, bob + r * .25, 0], a = t * Math.PI / 3 + k;
    const cam = camera([0, .5, 5.6], [0, 0, 0], 30, H, cx, baseY);
    const tris = gem(r, LANG_COLS[k]).map(x => ({ ...x, p: x.p.map(p => add(rotY(p, a), lift)), o: add(rotY(x.o, a), lift) }));
    const shadowY = cam.project([0, -1.15, 0])[1];
    s += `<ellipse cx="${cx}" cy="${r1(shadowY)}" rx="${r1(r * 52 * (1 - bob))}" ry="${r1(r * 9 * (1 - bob))}" fill="#000" opacity=".35"/>`;
    s += render(tris, cam, { light: [-.5, .8, .6], amb: .45, dif: .65, spec: .9, shin: 18 });
    s += `<text x="${cx}" y="${H - 60}" text-anchor="middle" class="u" font-size="${k ? 20 : 34}" font-weight="800" fill="${rgb(LANG_COLS[k])}">${(f * 100).toFixed(1)}%</text>`;
    s += `<text x="${cx}" y="${H - 34}" text-anchor="middle" class="b" font-size="${k ? 14 : 17}" fill="${C.ink}">${name}</text>`;
  });
  return s;
}

/* ----------------------------------------------- 5. lines in, lines out */
function tide(S) {
  const H = 380, x0 = 300, x1 = W - 44, base = 200, D = S.lineDays, N = D.length;
  const k = 118 / Math.sqrt(Math.max(...D.map(d => Math.max(d.add, d.del)), 1));
  const X = i => x0 + (x1 - x0) * i / (N - 1);
  let s = `${bg(H, "gt")}${stars(H, 30, 5)}${title(44, 54, "lines in, lines out")}`;
  const tri = (p, col, light) => { const c = rgb(mix(col, light > 0 ? [255, 255, 255] : [8, 10, 50], Math.abs(light))); return `<polygon points="${p.map(([x, y]) => `${r1(x)},${r1(y)}`).join(" ")}" fill="${c}" stroke="${c}" stroke-width=".6" stroke-linejoin="round"/>`; };
  // Each day a peak, cut into facets that catch the light on the rise and darken on the fall.
  const ridge = (key, dir, col) => {
    let out = "";
    for (let i = 0; i < N - 1; i++) {
      const a = D[i][key], c = D[i + 1][key];
      if (!a && !c) continue;
      const xa = X(i), xb = X(i + 1), xm = (xa + xb) / 2;
      const ya = base - dir * k * Math.sqrt(a), yb = base - dir * k * Math.sqrt(c), ym = base - dir * k * Math.sqrt((a + c) / 2) * (.85 + .3 * hash(i));
      const rising = (dir > 0) === (c > a);
      out += tri([[xa, base], [xa, ya], [xm, ym]], col, dir > 0 ? .28 : -.15) + tri([[xa, base], [xm, ym], [xm, base]], col, rising ? .1 : -.25);
      out += tri([[xm, base], [xm, ym], [xb, yb]], col, dir > 0 ? -.1 : -.45) + tri([[xm, base], [xb, yb], [xb, base]], col, rising ? -.2 : -.5);
    }
    return out;
  };
  s += ridge("del", -1, hex(C.violet)) + ridge("add", 1, hex(C.cyan));
  s += `<line x1="${x0}" y1="${base}" x2="${x1}" y2="${base}" stroke="#fff" stroke-opacity=".5"/>`;
  let seen = -1;
  D.forEach((d, i) => { const m = +d.date.slice(5, 7) - 1; if (m !== seen) s += `<text x="${r1(X(i))}" y="${H - 30}" class="b" font-size="12" fill="${C.faint}">${MONTHS[m]}</text>`; seen = m; });
  const top = D.reduce((a, c) => (c.add > a.add ? c : a)), td = new Date(top.date + "T12:00:00Z");
  s += `<text x="44" y="132" class="u" font-size="44" font-weight="800" letter-spacing="-1.5" fill="${C.cyan}">+${fmt(S.linesAdded)}</text><text x="46" y="158" class="b" font-size="16" fill="${C.ink}">lines in</text>`;
  s += `<text x="44" y="234" class="u" font-size="32" font-weight="800" letter-spacing="-1" fill="${C.violet}">−${fmt(S.linesDeleted)}</text><text x="46" y="258" class="b" font-size="16" fill="${C.ink}">lines out</text>`;
  s += `<text x="44" y="314" class="u" font-size="22" font-weight="700" fill="${C.ink}">+${fmt(top.add)}</text><text x="46" y="336" class="b" font-size="14" fill="${C.faint}">on the biggest day, ${MONTHS[td.getUTCMonth()]} ${td.getUTCDate()}</text>`;
  return svgDoc(H, `Lines added and deleted each day since the first commit of the year: ${fmt(S.linesAdded)} added, ${fmt(S.linesDeleted)} deleted.`, s);
}

/* ------------------------------------------- 6. pull requests, scattered */
function prsPanel(S) {
  const H = 380, x0 = 110, x1 = W - 44, y0 = 100, y1 = H - 64;
  const times = S.prs.map(p => Date.parse(p.created)), t0 = Math.min(...times), t1 = Math.max(...times);
  const lo = Math.log10(.2), hi = Math.log10(3000);
  const X = d => x0 + (x1 - x0) * (Date.parse(d) - t0) / (t1 - t0 || 1), Y = m => y1 - (y1 - y0) * (Math.log10(Math.max(.2, m)) - lo) / (hi - lo);
  let s = `${bg(H, "gp")}${stars(H, 30, 9)}${title(44, 54, "pull requests, and how fast they went in")}`;
  for (const [m, l] of [[1, "1 min"], [60, "1 hour"], [1440, "1 day"]]) s += `<line x1="${x0}" y1="${r1(Y(m))}" x2="${x1}" y2="${r1(Y(m))}" stroke="${C.frame}" stroke-dasharray="3 5"/><text x="${x0 - 12}" y="${r1(Y(m) + 4)}" text-anchor="end" class="b" font-size="12" fill="${C.faint}">${l}</text>`;
  const gemD = (x, y, r, col) => {
    const c = hex(col), P = pts => pts.map(([a, b]) => `${r1(x + a * r)},${r1(y + b * r)}`).join(" ");
    return `<polygon points="${P([[0, -1.2], [-1, 0], [0, 0]])}" fill="${rgb(mix(c, [255, 255, 255], .45))}"/><polygon points="${P([[0, -1.2], [1, 0], [0, 0]])}" fill="${rgb(c)}"/><polygon points="${P([[-1, 0], [0, 1.2], [0, 0]])}" fill="${rgb(mix(c, [10, 10, 60], .25))}"/><polygon points="${P([[1, 0], [0, 1.2], [0, 0]])}" fill="${rgb(mix(c, [10, 10, 60], .5))}"/>`;
  };
  for (const p of [...S.prs].sort((a, b) => b.lines - a.lines)) s += gemD(X(p.created), p.mins == null ? y0 - 22 : Y(p.mins), 2.5 + 1.6 * Math.log10(1 + p.lines), p.mins == null ? C.pink : C.cyan);
  const first = new Date(t0), last = new Date(t1);
  s += `<text x="${x0}" y="${H - 34}" class="b" font-size="12" fill="${C.faint}">${MONTHS[first.getUTCMonth()]} ${first.getUTCDate()}</text><text x="${x1}" y="${H - 34}" text-anchor="end" class="b" font-size="12" fill="${C.faint}">${MONTHS[last.getUTCMonth()]} ${last.getUTCDate()}</text>`;
  s += `<text x="${x1}" y="56" text-anchor="end" class="b" font-size="13" fill="${C.faint}">bigger gem, bigger change.  <tspan fill="${C.pink}">pink:</tspan> closed without merging</text>`;
  s += `<text x="${(x0 + x1) / 2}" y="${H - 34}" text-anchor="middle" class="b" font-size="15" fill="${C.ink}"><tspan class="u" font-weight="700" fill="${C.cyan}">${S.under10}</tspan> of ${S.mergedCount} merged within 10 minutes</text>`;
  return svgDoc(H, `${S.prCount} pull requests plotted by date and by time to merge; ${S.under10} of ${S.mergedCount} merged within 10 minutes, the median in ${S.medianMerge.toFixed(1)} minutes.`, s);
}

/* -------------------------------------------- frames → animated WebP */
const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
async function animate(browser, name, H, frames, fps, frame) {
  const p = await browser.newPage({ viewport: { width: W, height: H } });
  await p.setContent(`<style>${FONT_CSS}${TEXT_CSS}body{margin:0}</style><div id="s"></div><span class="u">a</span><span class="b">a</span>`);
  await p.evaluate(() => document.fonts.ready);
  const raws = [];
  for (let i = 0; i < frames; i++) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block">${frame(i / frames, H)}${sig(H)}</svg>`;
    await p.evaluate(s => { document.getElementById("s").innerHTML = s; }, svg);
    raws.push(await sharp(await p.screenshot({ clip: { x: 0, y: 0, width: W, height: H }, omitBackground: true })).ensureAlpha().raw().toBuffer());
  }
  await sharp(Buffer.concat(raws), { raw: { width: W, height: H * frames, channels: 4, pageHeight: H } })
    .webp({ quality: 86, alphaQuality: 100, loop: 0, delay: Array(frames).fill(Math.round(1000 / fps)), effort: 4 })
    .toFile(fileURLToPath(new URL(`${name}.webp`, ASSETS)));
  await p.close();
}

/* ------------------------------------------------------------------ run */
const raw = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : await fetchRaw();
const S = shape(raw);
fs.mkdirSync(ASSETS, { recursive: true });
fs.writeFileSync(new URL("numbers.svg", ASSETS), numbers(S));
fs.writeFileSync(new URL("lines.svg", ASSETS), tide(S));
fs.writeFileSync(new URL("pulls.svg", ASSETS), prsPanel(S));
const only = process.env.ONLY ? process.env.ONLY.split(",") : ["planet", "clock", "languages"];
const frames = n => +(process.env.FRAMES || n);
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
if (only.includes("planet")) { const M = planetModel(S); await animate(browser, "planet", 500, frames(120), 12, (t, H) => planetFrame(S, M, t, H)); }
if (only.includes("clock")) await animate(browser, "clock", 440, frames(72), 12, (t, H) => dialFrame(S, t, H));
if (only.includes("languages")) await animate(browser, "languages", 340, frames(48), 12, (t, H) => gemsFrame(S, t, H));
await browser.close();
console.log(`${S.total} contributions, ${S.active} days, busiest ${S.busiest.date} (${S.busiest.n}); ${S.commits} commits; +${S.linesAdded}/-${S.linesDeleted}; median merge ${S.medianMerge.toFixed(1)} min`);
