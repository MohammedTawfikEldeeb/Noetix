import type { Deck } from './schema';

/**
 * Sample decks with every layout, in English and Arabic: for tests and the visual check of
 * every layout × theme × direction. Built from "The Rust Book, Chapter 1".
 */

export const SAMPLE_DECK_EN: Deck = {
  v: 1, language: 'en', dir: 'ltr', theme: 'aurora', title: 'Getting started with Rust', source: "Let's Get Rusty · The Rust Book, Chapter 1",
  labels: { part: 'Part', vs: 'vs' },
  slides: [
    { id: 's1', layout: 'cover', kicker: 'The Rust Book · Chapter 1', title: 'Getting started with *Rust*', subtitle: 'Install the toolchain, write your first program, and meet Cargo — the build tool that makes Rust feel modern.', src: { t: 0 } },
    { id: 's2', layout: 'section', number: '01', title: 'Install Rust', subtitle: 'One command on Linux and macOS — plus an editor that understands your code.', src: { t: 39 } },
    { id: 's3', layout: 'cards', title: 'Set up in *three moves*', cards: [
      { icon: 'terminal', heading: 'Run the installer', text: 'Paste the rustup command from the book into your terminal and press Enter.', src: { t: 62 } },
      { icon: 'refresh', heading: 'Open a fresh terminal', text: 'rustc wasn’t found until the terminal reloaded and picked up the new PATH.', src: { t: 207 } },
      { icon: 'code', heading: 'Add rust-analyzer', text: 'Completion and go-to-definition in VS Code. Skip the deprecated extension.', src: { t: 89 } }] },
    { id: 's4', layout: 'bullets', title: 'Why *rustup*?', bullets: [
      { text: 'One installer for the compiler, Cargo and the standard library docs', src: { t: 70 } },
      { text: 'Switch between *stable*, beta and nightly toolchains in one command' },
      { text: 'Keeps everything current with rustup update', src: { t: 101 } }] },
    { id: 's5', layout: 'code', title: 'Your first *Rust* program', src: { t: 145 },
      steps: ['Create main.rs in a new hello_world folder', 'fn main runs when the program starts', 'println! is a macro. Don’t forget the semicolon', 'Compile with rustc, then run the binary'],
      file: 'main.rs', code: ['fn main() {', '    println!("Let\'s get rusty!");', '}'], terminal: ['$ rustc main.rs', '$ ./main', "Let's get rusty!"] },
    { id: 's6', layout: 'stat', value: '1', label: 'command to *build and run*', context: 'cargo run compiles the project if anything changed, then starts the binary.', src: { t: 380 } },
    { id: 's7', layout: 'quote', quote: 'This is a pain point with other low-level languages. Luckily for us, Rust just has it built in.', speaker: "Let's Get Rusty, on Cargo", src: { t: 247 } },
    { id: 's8', layout: 'compare', title: 'rustc *vs* Cargo', src: { t: 234 },
      left: { heading: 'rustc', points: ['Compiles one file at a time', 'You manage files and dependencies yourself', 'Fine for Hello World'] },
      right: { heading: 'Cargo', points: ['Creates, builds and runs whole projects', 'Tracks dependencies in Cargo.toml', 'How real Rust projects are built'] } },
    { id: 's9', layout: 'timeline', title: 'The everyday *Cargo* loop', steps: [
      { label: 'cargo new', text: 'Scaffold a new package', src: { t: 260 } },
      { label: 'cargo build', text: 'Compile to target/debug and write Cargo.lock', src: { t: 350 } },
      { label: 'cargo run', text: 'Build and run in one step', src: { t: 380 } },
      { label: 'cargo check', text: 'Find errors fast, without a binary', src: { t: 388 } }] },
    { id: 's10', layout: 'closing', title: 'Chapter 1, *done*', subtitle: 'Next: Chapter 2', src: { t: 400 },
      takeaways: ['Install Rust with rustup, then add rust-analyzer to your editor', 'rustc compiles a single file. Perfect for Hello World', 'For real projects use Cargo: new, build, run and check'] },
  ],
};

export const SAMPLE_DECK_AR: Deck = {
  v: 1, language: 'ar', dir: 'rtl', theme: 'aurora', title: 'البداية مع Rust', source: 'Let’s Get Rusty · كتاب Rust، الفصل الأول',
  labels: { part: 'الجزء', vs: 'أم' },
  slides: [
    { id: 's1', layout: 'cover', kicker: 'كتاب Rust · الفصل الأول', title: 'البداية مع *Rust*', subtitle: 'ثبّت الأدوات، واكتب أول برنامج لك، وتعرّف على Cargo، أداة البناء التي تجعل Rust لغة عصرية.', src: { t: 0 } },
    { id: 's2', layout: 'section', number: '01', title: 'تثبيت Rust', subtitle: 'أمر واحد على Linux وmacOS، ومحرر يفهم الكود الذي تكتبه.', src: { t: 39 } },
    { id: 's3', layout: 'cards', title: 'الإعداد في *ثلاث خطوات*', cards: [
      { icon: 'terminal', heading: 'شغّل المثبّت', text: 'الصق أمر rustup من الكتاب في الطرفية واضغط Enter.', src: { t: 62 } },
      { icon: 'refresh', heading: 'افتح طرفية جديدة', text: 'لم يُعثر على rustc إلا بعد فتح طرفية جديدة لتحديث المسار PATH.', src: { t: 207 } },
      { icon: 'code', heading: 'أضف rust-analyzer', text: 'إكمال تلقائي وانتقال للتعريف في VS Code، وتجاهل الإضافة القديمة.', src: { t: 89 } }] },
    { id: 's4', layout: 'bullets', title: 'لماذا *rustup*؟', bullets: [
      { text: 'مثبّت واحد للمترجم وCargo ووثائق المكتبة القياسية', src: { t: 70 } },
      { text: 'انتقل بين إصدارات *stable* وbeta وnightly بأمر واحد' },
      { text: 'يبقي كل شيء محدّثًا عبر rustup update', src: { t: 101 } }] },
    { id: 's5', layout: 'code', title: 'أول برنامج لك بلغة *Rust*', src: { t: 145 },
      steps: ['أنشئ الملف main.rs داخل مجلد hello_world', 'الدالة main تعمل عند بدء البرنامج', 'println! ماكرو، ولا تنسَ الفاصلة المنقوطة', 'ترجم بـ rustc ثم شغّل الملف التنفيذي'],
      file: 'main.rs', code: ['fn main() {', '    println!("Let\'s get rusty!");', '}'], terminal: ['$ rustc main.rs', '$ ./main', "Let's get rusty!"] },
    { id: 's6', layout: 'stat', value: '1', label: 'أمر واحد *للبناء والتشغيل*', context: 'يترجم cargo run المشروع إن تغيّر شيء، ثم يشغّل الملف التنفيذي.', src: { t: 380 } },
    { id: 's7', layout: 'quote', quote: 'هذه نقطة ألم في لغات البرمجة منخفضة المستوى الأخرى، ولحسن حظنا أن Rust تأتي بها مدمجة.', speaker: 'Let’s Get Rusty، عن Cargo', src: { t: 247 } },
    { id: 's8', layout: 'compare', title: 'rustc *أم* Cargo', src: { t: 234 },
      left: { heading: 'rustc', points: ['يترجم ملفًا واحدًا في كل مرة', 'تدير الملفات والاعتماديات بنفسك', 'يكفي لبرنامج Hello World'] },
      right: { heading: 'Cargo', points: ['ينشئ المشاريع كاملة ويبنيها ويشغّلها', 'يتتبع الاعتماديات في Cargo.toml', 'الطريقة التي تُبنى بها مشاريع Rust الحقيقية'] } },
    { id: 's9', layout: 'timeline', title: 'دورة العمل اليومية مع *Cargo*', steps: [
      { label: 'cargo new', text: 'إنشاء حزمة جديدة', src: { t: 260 } },
      { label: 'cargo build', text: 'الترجمة إلى target/debug وكتابة Cargo.lock', src: { t: 350 } },
      { label: 'cargo run', text: 'البناء والتشغيل بخطوة واحدة', src: { t: 380 } },
      { label: 'cargo check', text: 'اكتشاف الأخطاء بسرعة دون ملف تنفيذي', src: { t: 388 } }] },
    { id: 's10', layout: 'closing', title: 'انتهى الفصل *الأول*', subtitle: 'التالي: الفصل الثاني', src: { t: 400 },
      takeaways: ['ثبّت Rust بأداة rustup، ثم أضف rust-analyzer إلى محررك', 'rustc يترجم ملفًا واحدًا، وهذا مثالي لبرنامج Hello World', 'للمشاريع الحقيقية استخدم Cargo لإنشاء المشروع وبنائه وتشغيله وفحصه'] },
  ],
};
