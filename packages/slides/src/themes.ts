/**
 * The slide stylesheet: one base layer for the 1280×720 canvas and the ten layouts, then one
 * block per theme. A theme only sets variables and a few signature touches, so every layout
 * works in every theme. Logical properties only (`inset-inline-start`, `margin-inline`…), so
 * a right-to-left deck mirrors itself. No `backdrop-filter`: it does not survive the PDF export.
 *
 * Kept as a string so the same CSS can be placed in a page, a shadow root or a PDF page image.
 */

const FALLBACK = `'Segoe UI','Noto Sans','Nirmala UI','Noto Sans Devanagari','Yu Gothic UI','Hiragino Sans','Malgun Gothic','Apple SD Gothic Neo','Microsoft YaHei','PingFang SC',system-ui,sans-serif`;
const INTER = `'NX Inter',${FALLBACK}`;
const JAKARTA = `'NX Jakarta','NX Inter',${FALLBACK}`;
const NEWSREADER = `'NX Newsreader',Georgia,'Noto Serif','Yu Mincho','Songti SC',serif`;
const CAVEAT = `'NX Caveat','Segoe Print','Comic Sans MS',${FALLBACK}`;
const MONO = `'NX Mono',Consolas,'Cascadia Mono',ui-monospace,monospace`;
const PLEX_AR = (latin: string) => `'NX Plex Arabic',${latin.replace(FALLBACK, `'Segoe UI','Noto Sans Arabic',${FALLBACK}`)}`;
const NASKH = `'NX Naskh',${NEWSREADER.replace('serif', `'Noto Naskh Arabic',serif`)}`;
const CAIRO = `'NX Cairo',${JAKARTA}`;
const RUQAA = `'NX Ruqaa',${CAVEAT}`;

const BASE = `
.nx-frame{position:relative;overflow:hidden;flex:none}
.nx-frame>.nx-deck{position:absolute;top:0;left:0;transform-origin:0 0}
.nx-deck{width:1280px;height:720px;--mono:${MONO};text-align:start}
.nx-deck *,.nx-deck *::before,.nx-deck *::after{box-sizing:border-box}
.nx-slide{position:relative;width:1280px;height:720px;overflow:hidden;background:var(--bg);color:var(--ink);font-family:var(--body);padding:88px 100px 110px;display:flex;flex-direction:column;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.nx-slide>*{position:relative;z-index:1}
:where(.nx-slide) :where(p,h1,h2,h3,blockquote,ul,ol,pre){margin:0}
.nx-bg{position:absolute!important;inset:0;z-index:0!important;pointer-events:none}
.nx-progress{position:absolute!important;top:0;inset-inline-start:0;height:6px;width:var(--p);background:var(--progress)}
.nx-foot{position:absolute!important;inset-inline:100px;bottom:40px;display:flex;align-items:center;gap:18px;font-size:16px;color:var(--muted)}
.nx-foot .brand{display:inline-flex;align-items:center;gap:9px;font:700 17px var(--display);color:var(--ink)}
.nx-foot a.brand{text-decoration:none;cursor:pointer}
.nx-foot .brand svg{width:24px;height:24px}
.nx-foot .brand img.nx-brand-logo{height:28px;width:auto;max-width:130px;object-fit:contain;border-radius:4px}
.nx-logo{position:absolute!important;top:56px;inset-inline-end:100px;z-index:3;display:flex;align-items:center;justify-content:center;padding:12px 16px;border-radius:16px;background:#fff;box-shadow:0 10px 30px -12px rgba(0,0,0,.35)}
.nx-logo img{display:block;max-height:76px;max-width:240px;width:auto;height:auto;object-fit:contain}
.nx-foot .src{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nx-foot .num{font:600 15px var(--mono);letter-spacing:.04em;direction:ltr;unicode-bidi:isolate}
.nx-at{display:inline-flex;align-items:center;gap:8px;padding:7px 14px 7px 12px;border-radius:999px;background:var(--chip-bg);color:var(--chip-ink);border:var(--chip-border);font:600 16px var(--mono);direction:ltr;unicode-bidi:isolate;white-space:nowrap;text-decoration:none}
.nx-at svg{width:11px;height:11px}
.nx-at.sm{font-size:14px;padding:5px 11px 5px 10px}
.nx-title{font-family:var(--display);font-weight:var(--tw);font-size:58px;line-height:1.06;letter-spacing:var(--ls);margin:0 0 44px;max-width:1040px}
.nx-sub{font-size:28px;line-height:1.45;color:var(--muted);max-width:820px}
.nx-slide em.hl{font-style:normal}
.nx-slide .nw{white-space:nowrap}
.nx-kicker{align-self:flex-start;display:inline-flex;align-items:center;gap:10px;padding:9px 18px;border-radius:999px;border:1.5px solid var(--line);color:var(--kicker);font:600 17px var(--body);letter-spacing:.14em;text-transform:uppercase;margin-bottom:36px}
.nx-kicker i{width:8px;height:8px;border-radius:50%;background:var(--accent);flex:none}
.nx-orb{position:absolute!important;z-index:0!important;pointer-events:none}

.l-cover{justify-content:center}
.l-cover .nx-title{font-size:96px;max-width:860px;margin-bottom:30px}
.l-cover .nx-sub{max-width:700px}

.l-section{justify-content:center}
.nx-label{font:600 18px var(--mono);letter-spacing:.18em;text-transform:uppercase;color:var(--accent);margin-bottom:22px}
.l-section .nx-title{font-size:92px;margin-bottom:26px;max-width:880px}
.l-section .nx-sub{max-width:640px}
.nx-ghost{position:absolute!important;z-index:0!important;inset-inline-end:64px;bottom:104px;font:800 380px/.8 var(--display);letter-spacing:-.05em;color:var(--ghost-fill);-webkit-text-stroke:2px var(--ghost-stroke);unicode-bidi:isolate}

.l-bullets .nx-title{margin-bottom:40px}
.nx-bullets{list-style:none;padding:0;display:flex;flex-direction:column;gap:24px;max-width:1000px}
.nx-bullets li{display:flex;gap:24px;align-items:flex-start;font-size:29px;line-height:1.4}
.nx-bullets[data-n="4"] li{font-size:27px}
.nx-bullets[data-n="5"]{gap:18px}
.nx-bullets[data-n="5"] li{font-size:25px}
.nx-mark{flex:none;width:14px;height:14px;margin-top:.52em;border-radius:50%;background:var(--accent)}
.nx-btext{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;min-width:0}

.l-stat{justify-content:center}
.nx-statwrap{display:grid;grid-template-columns:auto minmax(0,1fr);gap:72px;align-items:center}
.nx-value{font-family:var(--display);font-weight:var(--tw);font-size:230px;line-height:.92;letter-spacing:-.05em;color:var(--accent);white-space:nowrap;unicode-bidi:isolate}
.nx-statwrap[data-len="m"] .nx-value{font-size:170px}
.nx-statwrap[data-len="l"]{grid-template-columns:minmax(0,1fr);gap:30px}
.nx-statwrap[data-len="l"] .nx-value{font-size:140px;white-space:normal}
.nx-statlabel{font-family:var(--display);font-weight:700;font-size:46px;line-height:1.14;letter-spacing:var(--ls);margin-bottom:22px}
.nx-statbody .nx-sub{font-size:26px}

.nx-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:28px;flex:1;max-height:380px}
.nx-cards[data-n="4"]{grid-template-columns:repeat(4,minmax(0,1fr));gap:22px}
.nx-card{display:flex;flex-direction:column;gap:16px;padding:34px 32px 30px;border-radius:var(--r);background:var(--card);border:var(--card-border);box-shadow:var(--card-shadow);color:var(--card-ink);min-width:0}
.nx-cards[data-n="4"] .nx-card{padding:28px 24px 24px}
.nx-icon{width:62px;height:62px;border-radius:16px;display:grid;place-items:center;background:var(--icon-bg);color:var(--icon-ink);flex:none}
.nx-icon svg{width:30px;height:30px}
.nx-card h3{margin-top:6px;font:700 29px/1.15 var(--display);letter-spacing:var(--ls)}
.nx-card p{font-size:20px;line-height:1.5;color:var(--card-muted)}
.nx-cards[data-n="4"] .nx-card h3{font-size:25px}
.nx-cards[data-n="4"] .nx-card p{font-size:18px}
.nx-card .nx-at{align-self:flex-start;margin-top:auto}

.l-code .nx-title{margin-bottom:38px}
.nx-codegrid{display:grid;grid-template-columns:.85fr 1.15fr;gap:48px;flex:1;align-items:start;min-height:0}
.nx-steps{list-style:none;padding:0;display:flex;flex-direction:column;gap:24px;counter-reset:s}
.nx-steps li{display:flex;gap:18px;align-items:flex-start;font-size:23px;line-height:1.4;counter-increment:s}
.nx-steps li::before{content:counter(s);flex:none;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:var(--step-bg);color:var(--step-ink);font:700 18px var(--mono);margin-top:-3px}
.nx-win{border-radius:20px;background:var(--code-bg);border:var(--code-border);box-shadow:var(--code-shadow);overflow:hidden;direction:ltr;text-align:left;min-width:0}
.nx-win header{display:flex;align-items:center;gap:8px;padding:16px 20px;border-bottom:1px solid var(--code-line)}
.nx-win header i{width:12px;height:12px;border-radius:50%;background:var(--code-dot)}
.nx-win header span{margin-left:10px;font:500 15px var(--mono);color:var(--code-muted)}
.nx-win pre{padding:24px 30px;font:400 21px/1.6 var(--mono);color:var(--code-ink);white-space:pre;overflow:hidden}
.nx-win pre.term{padding-top:18px;border-top:1px solid var(--code-line);font-size:18px;background:var(--term-bg)}
.t-k{color:var(--tok-k)}.t-m{color:var(--tok-m)}.t-s{color:var(--tok-s)}.t-n{color:var(--tok-s)}.t-p{color:var(--tok-p)}.t-o{color:var(--code-muted)}

.l-quote{justify-content:center;padding-inline-start:190px}
.nx-qmark{position:absolute!important;inset-inline-start:84px;top:150px;width:96px;height:96px;color:var(--accent)}
[dir=rtl] .nx-qmark{transform:scaleX(-1)}
.nx-quote{font-family:var(--quote-font);font-style:var(--quote-style);font-weight:var(--quote-w);font-size:58px;line-height:1.22;letter-spacing:calc(var(--ls) * .5);max-width:920px}
.nx-speaker{display:flex;align-items:center;gap:16px;margin-top:40px;font-size:22px;color:var(--muted)}
.nx-speaker::before{content:"";width:56px;height:2px;background:var(--accent);flex:none}

.nx-compare{display:grid;grid-template-columns:minmax(0,1fr) 84px minmax(0,1fr);align-items:stretch;flex:1;max-height:390px}
.nx-col{padding:36px 38px;border-radius:var(--r);display:flex;flex-direction:column;gap:22px;min-width:0}
.nx-col.a{background:var(--card);border:var(--card-border);color:var(--card-ink)}
.nx-col.b{background:var(--win-bg);border:var(--win-border);box-shadow:var(--win-shadow);color:var(--win-ink)}
.nx-col h3{font:700 36px/1.15 var(--display);letter-spacing:var(--ls)}
.nx-col ul{list-style:none;padding:0;display:flex;flex-direction:column;gap:18px}
.nx-col li{display:flex;gap:14px;font-size:22px;line-height:1.4}
.nx-col li svg{flex:none;width:24px;height:24px;margin-top:3px}
.nx-col.a li{color:var(--card-muted)}
.nx-col.a li svg{color:var(--card-muted);opacity:.7}
.nx-col.b li svg{color:var(--win-check)}
.nx-vs{align-self:center;justify-self:center;width:68px;height:68px;border-radius:50%;display:grid;place-items:center;background:var(--bg);border:2px solid var(--line);color:var(--ink);font:700 18px var(--display);z-index:2!important;text-transform:uppercase}

.nx-track{position:relative;display:grid;grid-template-columns:repeat(var(--n,4),minmax(0,1fr));gap:28px;margin-block:auto 40px}
.nx-track::before{content:"";position:absolute;top:31px;inset-inline:31px 12%;height:3px;background:var(--track)}
.nx-node{position:relative;display:flex;flex-direction:column;gap:16px;align-items:flex-start;min-width:0}
.nx-dot{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;background:var(--dot-bg);border:var(--dot-border);color:var(--dot-ink);font:700 22px var(--mono);box-shadow:var(--dot-shadow)}
.nx-cmd{font:700 26px/1.2 var(--display);letter-spacing:var(--ls);color:var(--ink);margin-top:8px}
.nx-node p{font-size:21px;line-height:1.45;color:var(--muted)}

.l-closing{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:72px;align-items:center}
.l-closing .nx-title{font-size:98px;margin-bottom:28px}
.nx-pill{display:inline-flex;align-items:center;gap:10px;padding:12px 20px;border-radius:999px;background:var(--chip-bg);color:var(--chip-ink);border:var(--chip-border);font:600 20px var(--body)}
.nx-take{list-style:none;padding:0;counter-reset:t}
.nx-take li{display:flex;gap:26px;align-items:baseline;padding:26px 0;border-top:1.5px solid var(--line);font-size:25px;line-height:1.4;counter-increment:t}
.nx-take li:last-child{border-bottom:1.5px solid var(--line)}
.nx-take li::before{content:counter(t,decimal-leading-zero);font:800 34px var(--display);color:var(--accent);direction:ltr;unicode-bidi:isolate}

.anim .rv{animation:nx-rv .7s cubic-bezier(.2,.75,.2,1) both;animation-delay:calc(var(--i,0) * 80ms)}
@keyframes nx-rv{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.anim .rv{animation:none}}

.nx-deck[lang^=ar]{--display:var(--display-ar);--body:var(--body-ar);--quote-font:var(--quote-ar);--ls:0}
[lang^=ar] .nx-title{line-height:1.3}
[lang^=ar] .nx-kicker,[lang^=ar] .nx-label{letter-spacing:0}
[lang^=ar] .nx-quote{font-style:normal;line-height:1.55;font-size:52px}
[lang^=ar] .nx-sub{line-height:1.7}
[lang^=ar] .nx-card p,[lang^=ar] .nx-node p,[lang^=ar] .nx-steps li,[lang^=ar] .nx-col li,[lang^=ar] .nx-take li,[lang^=ar] .nx-bullets li{line-height:1.65}
[lang^=ar] .nx-statlabel,[lang^=ar] .nx-cmd,[lang^=ar] .nx-card h3,[lang^=ar] .nx-col h3{line-height:1.4}
[lang^=ja] .nx-title,[lang^=zh] .nx-title,[lang^=ko] .nx-title,[lang^=hi] .nx-title{line-height:1.25;letter-spacing:0}
`;

const AURORA = `
.t-aurora{--bg:#070b19;--ink:#f3f5ff;--muted:#9aa5c9;--accent:#5b8cff;--line:rgba(255,255,255,.14);--kicker:#bcd0ff;
  --display:${JAKARTA};--body:${INTER};--display-ar:${PLEX_AR(JAKARTA)};--body-ar:${PLEX_AR(INTER)};--quote-font:var(--display);--quote-ar:${PLEX_AR(JAKARTA)};--quote-style:normal;--quote-w:600;
  --tw:800;--ls:-.03em;--r:22px;--progress:linear-gradient(90deg,#5b8cff,#b18cff);
  --chip-bg:rgba(91,140,255,.16);--chip-ink:#c4d5ff;--chip-border:1px solid rgba(91,140,255,.35);
  --card:rgba(255,255,255,.045);--card-border:1px solid rgba(255,255,255,.1);--card-shadow:inset 0 1px 0 rgba(255,255,255,.06);--card-ink:#f3f5ff;--card-muted:#9aa5c9;
  --icon-bg:linear-gradient(140deg,#5b8cff,#8b5cf6);--icon-ink:#fff;
  --ghost-fill:transparent;--ghost-stroke:rgba(140,170,255,.22);
  --step-bg:rgba(91,140,255,.18);--step-ink:#c4d5ff;
  --code-bg:#0d1328;--code-border:1px solid rgba(255,255,255,.1);--code-shadow:0 30px 60px -20px rgba(31,95,243,.45);--code-line:rgba(255,255,255,.08);--code-dot:rgba(255,255,255,.18);--code-ink:#e6ebff;--code-muted:#7d88ad;--term-bg:rgba(0,0,0,.25);
  --tok-k:#c79bff;--tok-m:#5ee1ff;--tok-s:#ffd27a;--tok-p:#5b8cff;
  --win-bg:linear-gradient(160deg,rgba(91,140,255,.32),rgba(139,92,246,.16));--win-border:1px solid rgba(140,170,255,.45);--win-shadow:0 30px 70px -25px rgba(31,95,243,.6);--win-ink:#fff;--win-check:#7cf0c0;
  --track:linear-gradient(90deg,#5b8cff,#b18cff);--dot-bg:#0d1328;--dot-border:2px solid #5b8cff;--dot-ink:#c4d5ff;--dot-shadow:0 0 0 8px rgba(91,140,255,.12),0 0 40px rgba(91,140,255,.45)}
.t-aurora em.hl,.t-aurora .nx-value{background:linear-gradient(95deg,#7aa2ff 10%,#c4a2ff 90%);-webkit-background-clip:text;background-clip:text;color:transparent}
.t-aurora .nx-bg{--x1:88%;--x2:6%;background:
  radial-gradient(620px 460px at var(--x1) 8%,rgba(31,95,243,.55),transparent 70%),
  radial-gradient(560px 420px at var(--x2) 100%,rgba(139,92,246,.38),transparent 70%),
  radial-gradient(420px 300px at 62% 118%,rgba(34,211,238,.16),transparent 70%)}
[dir=rtl].t-aurora .nx-bg{--x1:12%;--x2:94%}
.t-aurora .nx-bg::after{content:"";position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px);background-size:64px 64px;-webkit-mask-image:radial-gradient(ellipse 70% 70% at 50% 45%,#000 20%,transparent 75%);mask-image:radial-gradient(ellipse 70% 70% at 50% 45%,#000 20%,transparent 75%)}
.t-aurora .l-cover .nx-orb{width:520px;height:520px;inset-inline-end:-90px;top:96px;border-radius:50%;background:radial-gradient(circle at 32% 28%,#a9c2ff 0,#3b74ff 30%,#4a2bb8 66%,#170c3d 100%);box-shadow:0 0 140px rgba(59,116,255,.55),inset -30px -40px 80px rgba(0,0,0,.45)}
.t-aurora .l-cover .nx-orb::after{content:"";position:absolute;inset:-46px;border-radius:50%;border:1.5px solid rgba(160,185,255,.28)}
.t-aurora .l-cover .nx-orb::before{content:"";position:absolute;inset:-110px;border-radius:50%;border:1px dashed rgba(160,185,255,.16)}
.t-aurora .nx-mark{background:linear-gradient(140deg,#5b8cff,#b18cff);box-shadow:0 0 18px rgba(91,140,255,.7)}
`;

const EDITORIAL = `
.t-editorial{--bg:#fcf9f4;--ink:#1c1c19;--muted:#6c6a62;--accent:#1f5ff3;--line:#1c1c1926;--kicker:#1c1c19;
  --display:${NEWSREADER};--body:${INTER};--display-ar:${NASKH};--body-ar:${PLEX_AR(INTER)};--quote-font:${NEWSREADER};--quote-ar:${NASKH};--quote-style:italic;--quote-w:500;
  --tw:600;--ls:-.025em;--r:6px;--progress:#1f5ff3;
  --chip-bg:#ffe27a;--chip-ink:#1c1c19;--chip-border:1.5px solid #1c1c19;
  --card:#fffdf9;--card-border:1.5px solid #1c1c19;--card-shadow:6px 6px 0 #1c1c19;--card-ink:#1c1c19;--card-muted:#5d5b54;
  --icon-bg:#bcd6ff;--icon-ink:#1c1c19;
  --ghost-fill:#ffe27a;--ghost-stroke:#1c1c19;
  --step-bg:#1c1c19;--step-ink:#fcf9f4;
  --code-bg:#1c1c19;--code-border:1.5px solid #1c1c19;--code-shadow:8px 8px 0 #1f5ff3;--code-line:rgba(255,255,255,.1);--code-dot:rgba(255,255,255,.22);--code-ink:#f4efe4;--code-muted:#9a968b;--term-bg:rgba(255,255,255,.04);
  --tok-k:#ff9bb8;--tok-m:#8fc1ff;--tok-s:#ffe27a;--tok-p:#b5ebcb;
  --win-bg:#1f5ff3;--win-border:1.5px solid #1c1c19;--win-shadow:8px 8px 0 #1c1c19;--win-ink:#fff;--win-check:#ffe27a;
  --track:#1c1c19;--dot-bg:#fffdf9;--dot-border:1.5px solid #1c1c19;--dot-ink:#1c1c19;--dot-shadow:4px 4px 0 #1c1c19}
.t-editorial .nx-title{font-weight:600}
.t-editorial em.hl{font-style:italic;background:linear-gradient(transparent 58%,#ffe27a 58%,#ffe27a 92%,transparent 92%);padding:0 .06em}
[lang^=ar].t-editorial em.hl{font-style:normal}
.t-editorial .nx-bg::before{content:"";position:absolute;inset:26px;border:1.5px solid #1c1c19;border-radius:4px}
.t-editorial .nx-progress{top:26px;inset-inline-start:26px;height:5px;width:calc((100% - 52px) * var(--pp))}
.t-editorial .nx-ghost{font-family:${NEWSREADER};font-style:italic;font-weight:600;-webkit-text-stroke:2.5px #1c1c19}
.t-editorial .l-cover .nx-orb{width:330px;height:330px;inset-inline-end:90px;top:120px;border-radius:50%;background:#ffe27a;border:1.5px solid #1c1c19;box-shadow:10px 10px 0 #1c1c19}
.t-editorial .l-cover .nx-orb::after{content:"";position:absolute;width:150px;height:150px;border-radius:50%;background:#1f5ff3;border:1.5px solid #1c1c19;inset-inline-start:10px;bottom:-110px}
.t-editorial .l-cover .nx-orb::before{content:"";position:absolute;width:120px;height:120px;background:#ffc9d9;border:1.5px solid #1c1c19;inset-inline-end:-40px;top:-30px;transform:rotate(14deg)}
.t-editorial .nx-kicker{border-color:#1c1c19;background:#fffdf9}
.t-editorial.nx-deck .l-cover .nx-title{max-width:720px}
.t-editorial .nx-col.a{box-shadow:6px 6px 0 #1c1c19}
.t-editorial .nx-vs{background:#ffe27a;border:1.5px solid #1c1c19;font-family:${NEWSREADER};font-style:italic;text-transform:none;font-size:24px}
[lang^=ar].t-editorial .nx-vs{font-family:${NASKH};font-style:normal}
.t-editorial .nx-mark{border-radius:2px;background:#1c1c19;box-shadow:3px 3px 0 #ffe27a}
.t-editorial .nx-value{color:#1f5ff3;font-style:italic}
[lang^=ar].t-editorial .nx-value{font-style:normal}
`;

const BOLD = `
.t-bold{--bg:#1f5ff3;--ink:#ffffff;--muted:#d4e1ff;--accent:#ffe27a;--line:rgba(255,255,255,.28);--kicker:#ffe27a;
  --display:${JAKARTA};--body:${INTER};--display-ar:${PLEX_AR(JAKARTA)};--body-ar:${PLEX_AR(INTER)};--quote-font:var(--display);--quote-ar:${PLEX_AR(JAKARTA)};--quote-style:normal;--quote-w:800;
  --tw:800;--ls:-.035em;--r:0px;--progress:#ffe27a;
  --chip-bg:#ffe27a;--chip-ink:#0b1640;--chip-border:0;
  --card:#ffffff;--card-border:0;--card-shadow:0 24px 50px -24px rgba(5,14,50,.55);--card-ink:#0b1640;--card-muted:#4a5577;
  --icon-bg:#0b1640;--icon-ink:#ffe27a;
  --ghost-fill:#ffe27a;--ghost-stroke:transparent;
  --step-bg:#ffe27a;--step-ink:#0b1640;
  --code-bg:#0b1640;--code-border:0;--code-shadow:0 30px 60px -20px rgba(0,0,0,.5);--code-line:rgba(255,255,255,.1);--code-dot:#ffe27a;--code-ink:#eef3ff;--code-muted:#8d9cc7;--term-bg:rgba(0,0,0,.22);
  --tok-k:#ffe27a;--tok-m:#7fd8ff;--tok-s:#b5ebcb;--tok-p:#ffe27a;
  --win-bg:#ffe27a;--win-border:0;--win-shadow:0 24px 50px -24px rgba(5,14,50,.55);--win-ink:#0b1640;--win-check:#1f5ff3;
  --track:#ffe27a;--dot-bg:#0b1640;--dot-border:3px solid #ffe27a;--dot-ink:#ffe27a;--dot-shadow:none}
.t-bold em.hl{color:#ffe27a}
.t-bold .nx-bg::before{content:"";position:absolute;inset-block:0;inset-inline-end:0;width:44%;background:#0b1640;clip-path:polygon(26% 0,100% 0,100% 100%,0 100%)}
[dir=rtl].t-bold .nx-bg::before{clip-path:polygon(0 0,74% 0,100% 100%,0 100%)}
.t-bold .l-cards .nx-bg::before,.t-bold .l-compare .nx-bg::before,.t-bold .l-timeline .nx-bg::before,.t-bold .l-code .nx-bg::before,.t-bold .l-bullets .nx-bg::before{width:22%;opacity:.9}
.t-bold .l-stat .nx-bg::before{width:22%;opacity:.9}
.t-bold .nx-bullets,.t-bold .l-stat .nx-statwrap{max-width:860px}
.t-bold .nx-ghost{opacity:.95;color:#ffe27a}
.t-bold .l-cover .nx-orb{width:520px;height:520px;inset-inline-end:-150px;top:-170px;border-radius:50%;background:#ffe27a}
.t-bold .l-cover .nx-orb::after{content:"";position:absolute;width:150px;height:150px;border-radius:50%;border:16px solid #fff;inset-inline-start:20px;bottom:-150px}
.t-bold .nx-kicker{background:#0b1640;border:0}
.t-bold .nx-vs{background:#0b1640;border:3px solid #ffe27a;color:#ffe27a}
.t-bold .nx-foot .brand{color:#fff}
.t-bold .nx-mark{border-radius:0;background:#ffe27a}
`;

const SWISS = `
.t-swiss{--bg:#ffffff;--ink:#0a0a0a;--muted:#545454;--accent:#e2231a;--line:#0a0a0a;--kicker:#e2231a;
  --display:${INTER};--body:${INTER};--display-ar:${PLEX_AR(INTER)};--body-ar:${PLEX_AR(INTER)};--quote-font:${INTER};--quote-ar:${PLEX_AR(INTER)};--quote-style:normal;--quote-w:700;
  --tw:800;--ls:-.045em;--r:0px;--progress:#e2231a;
  --chip-bg:#0a0a0a;--chip-ink:#fff;--chip-border:0;
  --card:transparent;--card-border:0;--card-shadow:none;--card-ink:#0a0a0a;--card-muted:#545454;
  --icon-bg:#e2231a;--icon-ink:#fff;
  --ghost-fill:#e2231a;--ghost-stroke:transparent;
  --step-bg:#0a0a0a;--step-ink:#fff;
  --code-bg:#0a0a0a;--code-border:0;--code-shadow:none;--code-line:rgba(255,255,255,.12);--code-dot:#e2231a;--code-ink:#f2f2f2;--code-muted:#8a8a8a;--term-bg:#151515;
  --tok-k:#ff5a4f;--tok-m:#ffffff;--tok-s:#b9b9b9;--tok-p:#e2231a;
  --win-bg:#e2231a;--win-border:0;--win-shadow:none;--win-ink:#fff;--win-check:#fff;
  --track:#0a0a0a;--dot-bg:#fff;--dot-border:3px solid #0a0a0a;--dot-ink:#0a0a0a;--dot-shadow:none}
.t-swiss em.hl{color:#e2231a}
.t-swiss .nx-bg{background:linear-gradient(90deg,rgba(0,0,0,.05) 1px,transparent 1px) 100px 0/90px 100%}
.t-swiss .nx-foot{border-top:2px solid #0a0a0a;padding-top:14px;bottom:30px}
.t-swiss .nx-kicker{border:0;border-radius:0;padding:0;font-weight:700}
.t-swiss .nx-kicker i{border-radius:0;width:14px;height:14px}
.t-swiss .nx-card{border-top:6px solid #0a0a0a;padding:26px 0 0}
.t-swiss .nx-icon,.t-swiss .nx-at,.t-swiss .nx-dot,.t-swiss .nx-pill{border-radius:0}
.t-swiss .nx-col.a{border-top:6px solid #0a0a0a;padding-inline:0}
.t-swiss .nx-vs{background:#0a0a0a;color:#fff;border:0;border-radius:0}
.t-swiss .l-cover .nx-orb{inset-block:0;inset-inline-end:0;width:330px;background:#e2231a}
.t-swiss .l-cover .nx-orb::after{content:"";position:absolute;width:190px;height:190px;border-radius:50%;background:#0a0a0a;inset-inline-start:-95px;bottom:150px}
.t-swiss.nx-deck .l-cover .nx-title{max-width:760px}
.t-swiss.nx-deck .l-cover .nx-sub{max-width:640px}
.t-swiss.nx-deck .l-cover .nx-foot{inset-inline-end:430px}
.t-swiss .nx-quote{max-width:900px}
.t-swiss .nx-mark{border-radius:0;width:16px;height:16px}
`;

const SUNSET = `
.t-sunset{--bg:#ff7a5c;--ink:#ffffff;--muted:rgba(255,255,255,.88);--accent:#fff1a8;--line:rgba(255,255,255,.42);--kicker:#fff;
  --display:${JAKARTA};--body:${INTER};--display-ar:${CAIRO};--body-ar:${PLEX_AR(INTER)};--quote-font:${JAKARTA};--quote-ar:${CAIRO};--quote-style:normal;--quote-w:700;
  --tw:800;--ls:-.03em;--r:30px;--progress:#fff1a8;
  --chip-bg:rgba(255,255,255,.95);--chip-ink:#a6326b;--chip-border:0;
  --card:rgba(255,255,255,.95);--card-border:0;--card-shadow:0 30px 60px -28px rgba(110,20,80,.55);--card-ink:#3b1240;--card-muted:#7b4b7c;
  --icon-bg:linear-gradient(140deg,#ff9a62,#e0569b);--icon-ink:#fff;
  --ghost-fill:rgba(255,255,255,.24);--ghost-stroke:transparent;
  --step-bg:#fff;--step-ink:#c2457a;
  --code-bg:#2b0f35;--code-border:0;--code-shadow:0 30px 60px -25px rgba(70,10,60,.6);--code-line:rgba(255,255,255,.1);--code-dot:#ff9a7a;--code-ink:#fde9f1;--code-muted:#b28aa8;--term-bg:rgba(0,0,0,.2);
  --tok-k:#ff9ac1;--tok-m:#ffd27a;--tok-s:#9ff0d0;--tok-p:#ff9a7a;
  --win-bg:#2b0f35;--win-border:0;--win-shadow:0 30px 60px -25px rgba(70,10,60,.6);--win-ink:#fff;--win-check:#ffd27a;
  --track:rgba(255,255,255,.8);--dot-bg:#fff;--dot-border:0;--dot-ink:#c2457a;--dot-shadow:0 10px 24px -8px rgba(110,20,80,.5)}
.t-sunset .nx-bg{background:linear-gradient(160deg,#ff7d5a 0%,#f2557e 48%,#9a4fd0 100%)}
[dir=rtl].t-sunset .nx-bg{background:linear-gradient(200deg,#ff7d5a 0%,#f2557e 48%,#9a4fd0 100%)}
.t-sunset .nx-bg::after{content:"";position:absolute;width:700px;height:700px;border-radius:50%;inset-inline-end:-180px;bottom:-380px;background:radial-gradient(circle,rgba(255,231,163,.9) 0%,rgba(255,194,122,.55) 40%,rgba(255,194,122,0) 70%)}
.t-sunset em.hl{color:#3b0f45}
.t-sunset .nx-card .nx-at{background:#ffe3ee}
.t-sunset .nx-kicker{background:rgba(255,255,255,.18);border-color:rgba(255,255,255,.5)}
.t-sunset .l-cover .nx-orb{width:400px;height:400px;inset-inline-end:-30px;top:150px;border-radius:50%;background:linear-gradient(#fff4b8,#ffbe6e 52%,#ff7c7c);
  -webkit-mask-image:linear-gradient(#000 54%,transparent 54%,transparent 59%,#000 59%,#000 68%,transparent 68%,transparent 73%,#000 73%,#000 81%,transparent 81%,transparent 86%,#000 86%);
  mask-image:linear-gradient(#000 54%,transparent 54%,transparent 59%,#000 59%,#000 68%,transparent 68%,transparent 73%,#000 73%,#000 81%,transparent 81%,transparent 86%,#000 86%)}
.t-sunset.nx-deck .l-cover .nx-title{max-width:800px}
.t-sunset .nx-vs{background:#fff;color:#c2457a;border:0}
.t-sunset .nx-col.a{box-shadow:var(--card-shadow)}
.t-sunset .nx-foot .brand{color:#fff}
.t-sunset .nx-take li::before{color:#fff1a8}
.t-sunset .nx-mark{background:#fff;box-shadow:0 0 0 6px rgba(255,255,255,.25)}
.t-sunset .nx-value{color:#fff;text-shadow:0 18px 50px rgba(90,10,70,.35)}
`;

const NOTEBOOK = `
.t-notebook{--bg:#fdfdf8;--ink:#1f2a44;--muted:#566079;--accent:#2f6bff;--line:rgba(31,42,68,.22);--kicker:#1f2a44;
  --display:${CAVEAT};--body:${INTER};--display-ar:${RUQAA};--body-ar:${PLEX_AR(INTER)};--quote-font:${CAVEAT};--quote-ar:${RUQAA};--quote-style:normal;--quote-w:700;
  --tw:700;--ls:0;--r:4px;--progress:#2f6bff;
  --chip-bg:#fff176;--chip-ink:#1f2a44;--chip-border:1.5px solid #1f2a44;
  --card:#fff7b0;--card-border:0;--card-shadow:0 18px 26px -18px rgba(31,42,68,.5);--card-ink:#1f2a44;--card-muted:#4a5470;
  --icon-bg:rgba(255,255,255,.75);--icon-ink:#1f2a44;
  --ghost-fill:rgba(47,107,255,.16);--ghost-stroke:transparent;
  --step-bg:#2f6bff;--step-ink:#fff;
  --code-bg:#1f2a44;--code-border:0;--code-shadow:8px 8px 0 rgba(31,42,68,.15);--code-line:rgba(255,255,255,.1);--code-dot:#fff176;--code-ink:#eef2ff;--code-muted:#93a0bf;--term-bg:rgba(0,0,0,.18);
  --tok-k:#ff9ec4;--tok-m:#8fd3ff;--tok-s:#fff176;--tok-p:#7ee2a8;
  --win-bg:#d3f5df;--win-border:0;--win-shadow:0 18px 26px -18px rgba(31,42,68,.5);--win-ink:#1f2a44;--win-check:#13915a;
  --track:transparent;--dot-bg:#fff;--dot-border:2.5px solid #1f2a44;--dot-ink:#1f2a44;--dot-shadow:none}
.t-notebook .nx-bg{background-color:#fdfdf8;background-image:radial-gradient(#c5cad8 1.4px,transparent 1.7px);background-size:30px 30px;background-position:15px 15px}
.t-notebook .nx-bg::before{content:"";position:absolute;inset-block:0;inset-inline-start:64px;width:2px;background:#ff8fa3;opacity:.75}
.t-notebook .nx-title{font-size:78px;line-height:1}
.t-notebook.nx-deck .l-cover .nx-title{font-size:124px;max-width:780px}
.t-notebook.nx-deck .l-cover .nx-sub{max-width:620px}
.t-notebook.nx-deck .l-section .nx-title{font-size:124px}
.t-notebook.nx-deck .l-closing .nx-title{font-size:120px}
.t-notebook em.hl{background:linear-gradient(100deg,transparent 1%,#fff176 2%,#fff176 97%,transparent 98%) 0 78%/100% 50% no-repeat;padding:0 .08em}
.t-notebook .nx-kicker{border:1.5px solid #1f2a44;border-radius:6px;background:#fff;rotate:-1.2deg}
.t-notebook .nx-card{position:relative}
.t-notebook .nx-card:nth-child(1){background:#fff7b0;rotate:-1.6deg}
.t-notebook .nx-card:nth-child(2){background:#ffd9e6;rotate:1.2deg}
.t-notebook .nx-card:nth-child(3){background:#d3f5df;rotate:-.6deg}
.t-notebook .nx-card:nth-child(4){background:#dbe8ff;rotate:1deg}
.t-notebook .nx-card::before{content:"";position:absolute;top:-15px;left:50%;width:112px;height:30px;translate:-50% 0;rotate:-3deg;background:rgba(255,255,255,.7);box-shadow:0 1px 2px rgba(31,42,68,.12)}
.t-notebook .nx-card h3{font-size:40px;line-height:1}
.t-notebook .nx-cards[data-n="4"] .nx-card h3{font-size:34px}
.t-notebook .nx-icon{border:2px solid #1f2a44;border-radius:50%}
.t-notebook .nx-at,.t-notebook .nx-pill{border-radius:6px}
.t-notebook .nx-track::before{background:none;border-top:3px dashed #1f2a44;height:0}
.t-notebook .nx-dot{font:700 34px ${CAVEAT}}
.t-notebook .nx-cmd{font-size:36px;line-height:1}
.t-notebook .nx-col.a{background:#fff;border:2px dashed rgba(31,42,68,.4)}
.t-notebook .nx-col.b{rotate:1deg}
.t-notebook .nx-col h3{font-size:44px;line-height:1}
.t-notebook .nx-vs{font:700 30px ${CAVEAT};text-transform:none;background:#fff176;border:2px solid #1f2a44}
.t-notebook .nx-quote{font-size:76px;line-height:1.08}
.t-notebook .nx-ghost{font-family:${CAVEAT};font-weight:700;inset-inline-end:120px}
.t-notebook .nx-foot .brand{font-family:${INTER}}
.t-notebook .nx-take li::before{font-size:44px}
.t-notebook .nx-statlabel{font-size:60px;line-height:1.05}
.t-notebook .nx-mark{background:none;border:3px solid #2f6bff;width:18px;height:18px;rotate:-8deg;border-radius:50% 45% 55% 50%}
.t-notebook .l-cover .nx-orb{width:420px;height:370px;inset-inline-end:80px;top:150px;border:5px solid #2f6bff;border-radius:58% 42% 61% 39%/47% 55% 45% 53%;rotate:-8deg}
.t-notebook .l-cover .nx-orb::after{content:"";position:absolute;inset:-16px 8px 12px -12px;border:3px solid #2f6bff;border-radius:45% 55% 40% 60%/55% 45% 55% 45%;rotate:7deg;opacity:.55}
.t-notebook .l-cover .nx-orb::before{content:"";position:absolute;width:150px;height:150px;inset-inline-end:-50px;bottom:-40px;background:#ffd9e6;rotate:8deg;box-shadow:0 14px 22px -14px rgba(31,42,68,.5)}
[lang^=ar].t-notebook .nx-title{line-height:1.45;font-size:64px}
[lang^=ar].t-notebook.nx-deck .l-cover .nx-title,[lang^=ar].t-notebook.nx-deck .l-section .nx-title,[lang^=ar].t-notebook.nx-deck .l-closing .nx-title{font-size:96px}
[lang^=ar].t-notebook .nx-card h3,[lang^=ar].t-notebook .nx-col h3{font-size:32px;line-height:1.4}
[lang^=ar].t-notebook .nx-cmd{font-size:28px;line-height:1.4}
[lang^=ar].t-notebook .nx-statlabel{font-size:44px;line-height:1.4}
[lang^=ar].t-notebook .nx-quote{font-size:54px;line-height:1.6}
[lang^=ar].t-notebook .nx-dot,[lang^=ar].t-notebook .nx-vs{font-family:${RUQAA};font-size:26px}
`;

const FOREST = `
.t-forest{--bg:#0e2a22;--ink:#f4efe0;--muted:#a9c2b3;--accent:#8fd694;--line:rgba(244,239,224,.2);--kicker:#c9e8c4;
  --display:${NEWSREADER};--body:${INTER};--display-ar:${NASKH};--body-ar:${PLEX_AR(INTER)};--quote-font:${NEWSREADER};--quote-ar:${NASKH};--quote-style:italic;--quote-w:500;
  --tw:600;--ls:-.025em;--r:18px;--progress:linear-gradient(90deg,#8fd694,#e8d48a);
  --chip-bg:rgba(143,214,148,.16);--chip-ink:#c9e8c4;--chip-border:1px solid rgba(143,214,148,.4);
  --card:rgba(244,239,224,.06);--card-border:1px solid rgba(244,239,224,.16);--card-shadow:0 24px 40px -28px rgba(0,0,0,.6);--card-ink:#f4efe0;--card-muted:#a9c2b3;
  --icon-bg:linear-gradient(140deg,#8fd694,#3f9e6b);--icon-ink:#0e2a22;
  --ghost-fill:transparent;--ghost-stroke:rgba(143,214,148,.22);
  --step-bg:rgba(143,214,148,.18);--step-ink:#c9e8c4;
  --code-bg:#08201a;--code-border:1px solid rgba(244,239,224,.12);--code-shadow:0 30px 60px -24px rgba(0,0,0,.6);--code-line:rgba(244,239,224,.1);--code-dot:rgba(244,239,224,.2);--code-ink:#eaf3e4;--code-muted:#86a594;--term-bg:rgba(0,0,0,.28);
  --tok-k:#e8d48a;--tok-m:#8fd694;--tok-s:#f0b48a;--tok-p:#7fd0c6;
  --win-bg:linear-gradient(160deg,rgba(143,214,148,.3),rgba(63,158,107,.14));--win-border:1px solid rgba(143,214,148,.45);--win-shadow:0 30px 60px -26px rgba(0,0,0,.6);--win-ink:#f4efe0;--win-check:#e8d48a;
  --track:linear-gradient(90deg,#8fd694,#e8d48a);--dot-bg:#0e2a22;--dot-border:2px solid #8fd694;--dot-ink:#c9e8c4;--dot-shadow:0 0 0 8px rgba(143,214,148,.12)}
.t-forest em.hl{font-style:italic;color:#e8d48a}
[lang^=ar].t-forest em.hl{font-style:normal}
.t-forest .nx-bg{background:radial-gradient(640px 460px at 90% 6%,rgba(63,158,107,.5),transparent 70%),radial-gradient(520px 420px at 4% 104%,rgba(232,212,138,.18),transparent 70%)}
[dir=rtl].t-forest .nx-bg{background:radial-gradient(640px 460px at 10% 6%,rgba(63,158,107,.5),transparent 70%),radial-gradient(520px 420px at 96% 104%,rgba(232,212,138,.18),transparent 70%)}
.t-forest .nx-bg::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(115deg,transparent 0 46px,rgba(244,239,224,.03) 46px 47px)}
.t-forest .nx-kicker{background:rgba(143,214,148,.1)}
.t-forest .nx-ghost{font-family:${NEWSREADER};font-style:italic;font-weight:600}
.t-forest .l-cover .nx-orb{width:470px;height:470px;inset-inline-end:-60px;top:110px;border-radius:50%;background:radial-gradient(circle at 34% 30%,#d9f0c2 0,#8fd694 28%,#2f8a5e 62%,#0b3a2c 100%);box-shadow:0 0 120px rgba(143,214,148,.35),inset -26px -34px 70px rgba(0,0,0,.4)}
.t-forest .l-cover .nx-orb::after{content:"";position:absolute;inset:-42px;border-radius:50%;border:1.5px solid rgba(232,212,138,.35)}
.t-forest .l-cover .nx-orb::before{content:"";position:absolute;inset:-96px;border-radius:50%;border:1px dashed rgba(232,212,138,.2)}
.t-forest .nx-mark{background:#e8d48a;box-shadow:0 0 16px rgba(232,212,138,.6)}
.t-forest .nx-value{color:#e8d48a;font-style:italic}
[lang^=ar].t-forest .nx-value{font-style:normal}
`;

const OCEAN = `
.t-ocean{--bg:#eaf6fb;--ink:#0b2b3b;--muted:#4c6b7a;--accent:#0891b2;--line:rgba(11,43,59,.16);--kicker:#0b6a85;
  --display:${JAKARTA};--body:${INTER};--display-ar:${CAIRO};--body-ar:${PLEX_AR(INTER)};--quote-font:${JAKARTA};--quote-ar:${CAIRO};--quote-style:normal;--quote-w:700;
  --tw:800;--ls:-.03em;--r:26px;--progress:linear-gradient(90deg,#0891b2,#2563eb);
  --chip-bg:#d4f0f7;--chip-ink:#0b5d76;--chip-border:0;
  --card:#ffffff;--card-border:0;--card-shadow:0 26px 50px -30px rgba(8,100,130,.45);--card-ink:#0b2b3b;--card-muted:#4c6b7a;
  --icon-bg:linear-gradient(140deg,#22c3dd,#2563eb);--icon-ink:#fff;
  --ghost-fill:rgba(8,145,178,.12);--ghost-stroke:transparent;
  --step-bg:#0891b2;--step-ink:#fff;
  --code-bg:#0b2b3b;--code-border:0;--code-shadow:0 30px 60px -28px rgba(8,60,90,.6);--code-line:rgba(255,255,255,.1);--code-dot:#22c3dd;--code-ink:#e6f6fb;--code-muted:#8fb0bf;--term-bg:rgba(0,0,0,.25);
  --tok-k:#7fe0f0;--tok-m:#ffd27a;--tok-s:#a6f0c8;--tok-p:#9bb8ff;
  --win-bg:linear-gradient(150deg,#0891b2,#2563eb);--win-border:0;--win-shadow:0 30px 60px -28px rgba(8,80,130,.6);--win-ink:#fff;--win-check:#a6f0c8;
  --track:#0891b2;--dot-bg:#fff;--dot-border:3px solid #0891b2;--dot-ink:#0b6a85;--dot-shadow:0 10px 22px -10px rgba(8,100,130,.5)}
.t-ocean em.hl{color:#0891b2}
.t-ocean .nx-bg{background:linear-gradient(180deg,#f3fbfe 0%,#e1f3fa 100%)}
.t-ocean .nx-bg::after{content:"";position:absolute;inset-inline:-10%;bottom:-120px;height:300px;border-radius:50% 50% 0 0/100% 100% 0 0;background:linear-gradient(180deg,rgba(34,195,221,.2),rgba(37,99,235,.14))}
.t-ocean .nx-bg::before{content:"";position:absolute;inset-inline:-20%;bottom:-170px;height:300px;border-radius:50% 50% 0 0/100% 100% 0 0;background:linear-gradient(180deg,rgba(37,99,235,.12),rgba(8,145,178,.1))}
.t-ocean .nx-kicker{background:#fff;border-color:rgba(8,145,178,.3)}
.t-ocean .l-cover .nx-orb{width:430px;height:430px;inset-inline-end:-40px;top:130px;border-radius:50%;background:radial-gradient(circle at 34% 28%,#bff3fb 0,#22c3dd 34%,#2563eb 100%);box-shadow:0 40px 90px -30px rgba(37,99,235,.55)}
.t-ocean .l-cover .nx-orb::after{content:"";position:absolute;inset:-38px;border-radius:50%;border:2px solid rgba(8,145,178,.3)}
.t-ocean .l-cover .nx-orb::before{content:"";position:absolute;width:120px;height:120px;border-radius:50%;background:#fff;opacity:.9;inset-inline-start:-50px;bottom:30px;box-shadow:0 20px 40px -20px rgba(8,100,130,.5)}
.t-ocean .nx-mark{background:#0891b2;box-shadow:0 0 0 6px rgba(8,145,178,.18)}
.t-ocean .nx-vs{background:#0b2b3b;color:#fff;border:0}
.t-ocean .nx-value{color:#0891b2}
`;

const TERMINAL = `
.t-terminal{--bg:#050a06;--ink:#d4f7d9;--muted:#7fa886;--accent:#39ff7a;--line:rgba(57,255,122,.26);--kicker:#39ff7a;
  --display:${MONO};--body:${MONO};--display-ar:${PLEX_AR(MONO)};--body-ar:${PLEX_AR(MONO)};--quote-font:${MONO};--quote-ar:${PLEX_AR(MONO)};--quote-style:normal;--quote-w:600;
  --tw:700;--ls:-.04em;--r:4px;--progress:#39ff7a;
  --chip-bg:rgba(57,255,122,.12);--chip-ink:#39ff7a;--chip-border:1px solid rgba(57,255,122,.5);
  --card:rgba(57,255,122,.04);--card-border:1px solid rgba(57,255,122,.3);--card-shadow:none;--card-ink:#d4f7d9;--card-muted:#7fa886;
  --icon-bg:transparent;--icon-ink:#39ff7a;
  --ghost-fill:transparent;--ghost-stroke:rgba(57,255,122,.2);
  --step-bg:rgba(57,255,122,.16);--step-ink:#39ff7a;
  --code-bg:#020503;--code-border:1px solid rgba(57,255,122,.35);--code-shadow:0 0 40px -10px rgba(57,255,122,.3);--code-line:rgba(57,255,122,.14);--code-dot:rgba(57,255,122,.5);--code-ink:#d4f7d9;--code-muted:#5f8a67;--term-bg:rgba(57,255,122,.05);
  --tok-k:#ff79c6;--tok-m:#39ff7a;--tok-s:#f1fa8c;--tok-p:#8be9fd;
  --win-bg:#39ff7a;--win-border:0;--win-shadow:0 0 50px -12px rgba(57,255,122,.6);--win-ink:#031207;--win-check:#031207;
  --track:rgba(57,255,122,.7);--dot-bg:#050a06;--dot-border:2px solid #39ff7a;--dot-ink:#39ff7a;--dot-shadow:0 0 22px rgba(57,255,122,.5)}
.t-terminal em.hl{color:#39ff7a;text-shadow:0 0 22px rgba(57,255,122,.55)}
.t-terminal .nx-title{font-weight:700;letter-spacing:-.05em}
.t-terminal .nx-bg{background:radial-gradient(700px 480px at 85% 0%,rgba(57,255,122,.14),transparent 70%)}
.t-terminal .nx-bg::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(57,255,122,.045) 0 1px,transparent 1px 4px)}
.t-terminal .nx-kicker{border-radius:2px;text-transform:none;letter-spacing:.04em}
.t-terminal .nx-kicker::before{content:"$";color:#39ff7a;font-weight:700}
.t-terminal .nx-title::after{content:"_";color:#39ff7a;margin-inline-start:.08em}
.t-terminal .nx-icon,.t-terminal .nx-at,.t-terminal .nx-dot,.t-terminal .nx-pill{border-radius:2px}
.t-terminal .nx-icon{border:1px solid #39ff7a}
.t-terminal .nx-vs{background:#39ff7a;color:#031207;border:0;border-radius:2px}
.t-terminal .nx-mark{border-radius:0;background:#39ff7a;box-shadow:0 0 14px rgba(57,255,122,.7)}
.t-terminal .nx-value{color:#39ff7a;text-shadow:0 0 40px rgba(57,255,122,.5)}
.t-terminal.nx-deck .l-cover .nx-title{font-size:84px;max-width:880px}
.t-terminal.nx-deck .l-section .nx-title{font-size:80px}
.t-terminal .nx-title{font-size:50px}
.t-terminal .l-cover .nx-orb{width:360px;height:360px;inset-inline-end:60px;top:150px;border:2px solid #39ff7a;border-radius:6px;box-shadow:0 0 70px -10px rgba(57,255,122,.55),inset 0 0 50px rgba(57,255,122,.18);background:repeating-linear-gradient(0deg,rgba(57,255,122,.12) 0 2px,transparent 2px 22px)}
.t-terminal .l-cover .nx-orb::after{content:"> _";position:absolute;inset:auto auto 22px 24px;font:700 54px ${MONO};color:#39ff7a}
`;

const ROYAL = `
.t-royal{--bg:#1a1033;--ink:#faf3e3;--muted:#b9acd6;--accent:#e6c26a;--line:rgba(230,194,106,.3);--kicker:#e6c26a;
  --display:${NEWSREADER};--body:${INTER};--display-ar:${NASKH};--body-ar:${PLEX_AR(INTER)};--quote-font:${NEWSREADER};--quote-ar:${NASKH};--quote-style:italic;--quote-w:500;
  --tw:600;--ls:-.02em;--r:14px;--progress:linear-gradient(90deg,#e6c26a,#f7e3a3);
  --chip-bg:rgba(230,194,106,.14);--chip-ink:#f1d48a;--chip-border:1px solid rgba(230,194,106,.5);
  --card:rgba(255,255,255,.05);--card-border:1px solid rgba(230,194,106,.35);--card-shadow:0 24px 44px -28px rgba(0,0,0,.7);--card-ink:#faf3e3;--card-muted:#b9acd6;
  --icon-bg:linear-gradient(140deg,#f7e3a3,#d6a93e);--icon-ink:#2a1550;
  --ghost-fill:transparent;--ghost-stroke:rgba(230,194,106,.26);
  --step-bg:rgba(230,194,106,.18);--step-ink:#f1d48a;
  --code-bg:#110a24;--code-border:1px solid rgba(230,194,106,.3);--code-shadow:0 30px 60px -24px rgba(0,0,0,.7);--code-line:rgba(255,255,255,.08);--code-dot:rgba(230,194,106,.6);--code-ink:#f2ecff;--code-muted:#8f82ad;--term-bg:rgba(0,0,0,.3);
  --tok-k:#f1d48a;--tok-m:#a7e6ff;--tok-s:#ffb4c8;--tok-p:#c6b1ff;
  --win-bg:linear-gradient(160deg,#e6c26a,#c9953a);--win-border:0;--win-shadow:0 30px 60px -26px rgba(0,0,0,.7);--win-ink:#2a1550;--win-check:#2a1550;
  --track:linear-gradient(90deg,#e6c26a,#f7e3a3);--dot-bg:#1a1033;--dot-border:2px solid #e6c26a;--dot-ink:#f1d48a;--dot-shadow:0 0 0 8px rgba(230,194,106,.12)}
.t-royal em.hl{font-style:italic;color:#f1d48a}
[lang^=ar].t-royal em.hl{font-style:normal}
.t-royal .nx-bg{background:radial-gradient(600px 440px at 88% 4%,rgba(124,77,255,.42),transparent 70%),radial-gradient(520px 400px at 6% 104%,rgba(230,194,106,.16),transparent 70%)}
[dir=rtl].t-royal .nx-bg{background:radial-gradient(600px 440px at 12% 4%,rgba(124,77,255,.42),transparent 70%),radial-gradient(520px 400px at 94% 104%,rgba(230,194,106,.16),transparent 70%)}
.t-royal .nx-bg::before{content:"";position:absolute;inset:22px;border:1px solid rgba(230,194,106,.4);border-radius:6px}
.t-royal .nx-bg::after{content:"";position:absolute;inset:32px;border:1px solid rgba(230,194,106,.16);border-radius:3px}
.t-royal .nx-progress{top:22px;inset-inline-start:22px;height:4px;width:calc((100% - 44px) * var(--pp))}
.t-royal .nx-kicker{background:rgba(230,194,106,.08)}
.t-royal .nx-ghost{font-family:${NEWSREADER};font-style:italic;font-weight:600}
.t-royal .l-cover .nx-orb{width:400px;height:400px;inset-inline-end:60px;top:130px;border-radius:50%;background:radial-gradient(circle at 34% 28%,#fff4c9 0,#e6c26a 30%,#a8741f 68%,#4a2b08 100%);box-shadow:0 0 110px rgba(230,194,106,.4),inset -24px -34px 70px rgba(0,0,0,.4)}
.t-royal .l-cover .nx-orb::after{content:"";position:absolute;inset:-34px;border-radius:50%;border:1px solid rgba(230,194,106,.5)}
.t-royal .l-cover .nx-orb::before{content:"";position:absolute;inset:-80px;border-radius:50%;border:1px dashed rgba(230,194,106,.25)}
.t-royal .nx-mark{border-radius:2px;rotate:45deg;background:#e6c26a;box-shadow:0 0 14px rgba(230,194,106,.6)}
.t-royal .nx-value{color:#f1d48a;font-style:italic}
[lang^=ar].t-royal .nx-value{font-style:normal}
.t-royal .nx-vs{background:#e6c26a;color:#2a1550;border:0}
`;

export const SLIDES_CSS = [BASE, AURORA, EDITORIAL, BOLD, SWISS, SUNSET, NOTEBOOK, FOREST, OCEAN, TERMINAL, ROYAL].join('\n').replace(/\n\s*/g, '\n').trim();
