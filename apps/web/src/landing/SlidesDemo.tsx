import { useEffect, useState, type CSSProperties } from 'react';
import { Pause, Play } from 'lucide-react';
import { getLocale } from '../i18n';
import appIcon from '../../../../assets/n_icon_withoutbackground.png';

/** Ten of the real deck themes, reduced to their colors. */
const THEMES = [
  { id: 'aurora', name: 'Aurora', bg: 'linear-gradient(135deg,#070b19,#1b2a63)', ink: '#f3f5ff', muted: '#9aa5c9', accent: '#5b8cff', card: '#ffffff14', font: 'Plus Jakarta Sans' },
  { id: 'editorial', name: 'Editorial', bg: '#fcf9f4', ink: '#1c1c19', muted: '#6c6a62', accent: '#1f5ff3', card: '#ffffff', font: 'Newsreader' },
  { id: 'bold', name: 'Bold', bg: '#1f5ff3', ink: '#ffffff', muted: '#d4e1ff', accent: '#ffe27a', card: '#ffffff1f', font: 'Plus Jakarta Sans' },
  { id: 'sunset', name: 'Sunset', bg: 'linear-gradient(135deg,#ff7a5c,#e8457c)', ink: '#ffffff', muted: '#ffffffe0', accent: '#fff1a8', card: '#ffffff26', font: 'Plus Jakarta Sans' },
  { id: 'notebook', name: 'Notebook', bg: '#fdfdf8', ink: '#1f2a44', muted: '#566079', accent: '#2f6bff', card: '#fff3b8', font: 'Newsreader' },
  { id: 'forest', name: 'Forest', bg: '#0e2a22', ink: '#f4efe0', muted: '#a9c2b3', accent: '#8fd694', card: '#ffffff14', font: 'Newsreader' },
  { id: 'ocean', name: 'Ocean', bg: '#eaf6fb', ink: '#0b2b3b', muted: '#4c6b7a', accent: '#0891b2', card: '#ffffff', font: 'Plus Jakarta Sans' },
  { id: 'terminal', name: 'Terminal', bg: '#050a06', ink: '#d4f7d9', muted: '#7fa886', accent: '#39ff7a', card: '#39ff7a14', font: 'JetBrains Mono' },
  { id: 'royal', name: 'Royal', bg: '#1a1033', ink: '#faf3e3', muted: '#b9acd6', accent: '#e6c26a', card: '#ffffff12', font: 'Newsreader' },
  { id: 'swiss', name: 'Swiss', bg: '#ffffff', ink: '#0a0a0a', muted: '#545454', accent: '#e2231a', card: '#f2f2f2', font: 'Plus Jakarta Sans' },
];

/** The same deck in other languages. Names like Rust stay in Latin letters, as the real prompts require. */
const LANGS = [
  { id: 'en', label: 'English', dir: 'ltr', tag: 'The Rust Book · Chapter 1', title: 'Getting started with Rust', cards: ['Install the toolchain', 'Write your first program', 'Meet Cargo'] },
  { id: 'ar', label: 'العربية', dir: 'rtl', tag: 'كتاب Rust · الفصل الأول', title: 'البدء مع Rust', cards: ['ثبّت أدوات اللغة', 'اكتب أول برنامج', 'تعرّف على Cargo'] },
  { id: 'zh', label: '中文', dir: 'ltr', tag: 'Rust 之书 · 第 1 章', title: 'Rust 入门', cards: ['安装工具链', '编写第一个程序', '认识 Cargo'] },
  { id: 'es', label: 'Español', dir: 'ltr', tag: 'El libro de Rust · Capítulo 1', title: 'Primeros pasos con Rust', cards: ['Instala la toolchain', 'Escribe tu primer programa', 'Conoce Cargo'] },
  { id: 'ja', label: '日本語', dir: 'ltr', tag: 'Rust本 · 第1章', title: 'Rustをはじめよう', cards: ['ツールチェーンを入れる', '最初のプログラム', 'Cargoを知る'] },
  { id: 'hi', label: 'हिन्दी', dir: 'ltr', tag: 'Rust किताब · अध्याय 1', title: 'Rust के साथ शुरुआत', cards: ['टूलचेन इंस्टॉल करें', 'पहला प्रोग्राम लिखें', 'Cargo से मिलें'] },
  { id: 'pt', label: 'Português', dir: 'ltr', tag: 'O livro Rust · Capítulo 1', title: 'Primeiros passos com Rust', cards: ['Instale a toolchain', 'Escreva o primeiro programa', 'Conheça o Cargo'] },
  { id: 'ko', label: '한국어', dir: 'ltr', tag: 'Rust 책 · 1장', title: 'Rust 시작하기', cards: ['툴체인 설치', '첫 프로그램 작성', 'Cargo 알아보기'] },
  { id: 'fr', label: 'Français', dir: 'ltr', tag: 'Le livre Rust · Chapitre 1', title: 'Débuter avec Rust', cards: ['Installer la toolchain', 'Écrire un premier programme', 'Découvrir Cargo'] },
  { id: 'de', label: 'Deutsch', dir: 'ltr', tag: 'Das Rust-Buch · Kapitel 1', title: 'Einstieg in Rust', cards: ['Toolchain installieren', 'Erstes Programm schreiben', 'Cargo kennenlernen'] },
];

export function SlidesDemo() {
  const [theme, setTheme] = useState(0);
  // Starts in the language the visitor picked for the site, then drifts through the others.
  const [lang, setLang] = useState(() => Math.max(0, LANGS.findIndex((x) => x.id === getLocale())));
  const [playing, setPlaying] = useState(true);
  const [tick, setTick] = useState(0);

  // Themes change every beat; the language changes every second beat, so all combinations drift past.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setTick((n) => n + 1);
      setTheme((n) => (n + 1) % THEMES.length);
      setLang((n) => (n + 1) % LANGS.length);
    }, 2600);
    return () => window.clearInterval(id);
  }, [playing]);

  const th = THEMES[theme];
  const lg = LANGS[lang];
  const style = { '--bg': th.bg, '--ink': th.ink, '--muted': th.muted, '--accent': th.accent, '--card': th.card, '--font': `'${th.font}', 'Plus Jakarta Sans', sans-serif` } as CSSProperties;
  const mono = th.id === 'terminal';

  return <div className="sd" dir="ltr">
    <div className="sd-stage">
      <div className="sd-slide" style={style} dir={lg.dir} lang={lg.id} key={`${theme}-${lang}`}>
        <span className="sd-tag">{lg.tag}</span>
        <h3>{lg.title.split(' ').map((w, i, a) => i === a.length - 1 ? <mark key={i}>{w}</mark> : `${w} `)}</h3>
        <div className="sd-cards">{lg.cards.map((c, i) => <div key={c} style={{ '--i': i } as CSSProperties}><em>{mono ? `0${i + 1}` : i + 1}</em><b>{c}</b></div>)}</div>
        <footer><span><img src={appIcon} alt="" width="16" height="16"/>Noetix</span><span>{String(1 + (tick % 9)).padStart(2, '0')} / 09</span></footer>
      </div>
      <button type="button" className="sd-play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={14}/> : <Play size={14}/>}</button>
    </div>
    <div className="sd-pick">
      <div className="sd-row" role="group" aria-label="Theme">{THEMES.map((x, i) => <button key={x.id} type="button" className={i === theme ? 'on' : ''} onClick={() => { setTheme(i); setPlaying(false); }}><i style={{ background: x.bg }}><u style={{ background: x.accent }}/></i>{x.name}</button>)}</div>
      <div className="sd-row langs" role="group" aria-label="Language">{LANGS.map((x, i) => <button key={x.id} type="button" className={i === lang ? 'on' : ''} lang={x.id} onClick={() => { setLang(i); setPlaying(false); }}>{x.label}</button>)}</div>
    </div>
  </div>;
}
