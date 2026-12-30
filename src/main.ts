import './style.css';
import {
  MAX_LENGTH,
  RANKS,
  REJECTION_MESSAGES,
  allLetters,
  checkWord,
  weekIndex,
  isPangram,
  maxScore,
  rankIndex,
  rankThresholds,
  shuffled,
  totalScore,
  type Puzzle,
  type PuzzleSet,
  type Rejection,
  keepsCounting,
} from './game';
import {
  ApiError,
  createInvite,
  finishSignIn,
  getBoard,
  getInvite,
  getMe,
  postReveal,
  postWords,
  updateProfile,
  signOut,
  startSignIn,
  takeInviteFromUrl,
  type Board,
  type Me,
} from './sync';
import { CODE_LENGTH } from './auth-code';
import { PLAYER_COLORS } from './colors';

const POLL_MS = 20_000;

// Outer hex positions, clockwise from top-left, as multiples of the center-to-center distance.
const S60 = Math.sqrt(3) / 2;
const OUTER_POS: [number, number][] = [
  [-0.5, -S60],
  [0.5, -S60],
  [1, 0],
  [0.5, S60],
  [-0.5, S60],
  [-1, 0],
];

const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(`petals:${key}`);
      return v === null ? fallback : (JSON.parse(v) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`petals:${key}`, JSON.stringify(value));
    } catch {
      /* storage unavailable: play continues, progress just isn't saved */
    }
  },
};

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header class="top">
    <h1 class="brand"><span class="brand-mark" aria-hidden="true"></span>Petals</h1>
    <nav class="nav" aria-label="Puzzle">
      <button class="icon-btn" data-act="prev" id="prev-btn" aria-label="Previous puzzle">‹</button>
      <span class="nav-label" id="nav-label"></span>
      <button class="icon-btn" data-act="next" id="next-btn" aria-label="Next puzzle">›</button>
    </nav>
    <div class="top-actions">
      <button class="text-btn" data-act="today" id="today-btn">This week</button>
      <button class="icon-btn" data-act="help" aria-label="How to play">?</button>
      <button class="icon-btn" data-act="menu" aria-label="More">⋯</button>
    </div>
  </header>

  <main class="layout">
    <section class="side">
      <div class="progress" id="progress">
        <div class="rank-line">
          <span class="rank" id="rank"></span>
          <span class="score-note" id="score-note"></span>
        </div>
        <div class="track" id="track"></div>
      </div>
      <div class="words" id="words">
        <button class="words-head" id="words-head" aria-expanded="false">
          <span id="words-summary"></span><span class="chev" aria-hidden="true">▾</span>
        </button>
        <ol class="family" id="family" hidden></ol>
        <ul class="word-list" id="word-list"></ul>
      </div>
    </section>

    <section class="play">
      <div class="entry-wrap">
        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <div class="entry" id="entry" aria-label="Current word"></div>
      </div>
      <div class="hive" id="hive"></div>
      <div class="controls">
        <button class="pill" data-act="delete">Delete</button>
        <button class="pill round" data-act="shuffle" aria-label="Shuffle">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>
        </button>
        <button class="pill" data-act="enter">Enter</button>
      </div>
    </section>
  </main>

  <div class="a2hs" id="a2hs" role="note" hidden>
    <span>Add Petals to your Home Screen: tap <b>Share</b>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>
      (in Safari it may be under <b>⋯</b>), then <b>Add to Home Screen</b>.</span>
    <button class="pill small" data-act="a2hs-ok">Got it</button>
  </div>

  <dialog id="help-dialog" class="sheet">
    <h2>How to play</h2>
    <p>Make words using the seven letters.</p>
    <ul>
      <li>Words must be at least 4 letters long.</li>
      <li>Every word must use the <b class="gold">center letter</b>.</li>
      <li>Letters can be used more than once.</li>
      <li>No proper nouns, hyphens, or rude words.</li>
    </ul>
    <h3>Scoring</h3>
    <ul>
      <li>4-letter words are worth 1 point.</li>
      <li>Longer words earn 1 point per letter.</li>
      <li>Each puzzle has at least one word that uses all seven letters. Find one for <b class="gold">7 bonus points</b>.</li>
    </ul>
    <p class="muted">Tap the petals or type on a keyboard. Tap a word you’ve found to see what it means. Stuck? Tap <span class="inline-icon" aria-label="Shuffle"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg></span> to shuffle the letters. A new puzzle every Sunday.</p>
    <form method="dialog"><button class="pill solid">Let’s play</button></form>
  </dialog>

  <dialog id="welcome-dialog" class="sheet welcome">
    <div class="welcome-mark" aria-hidden="true"></div>
    <p id="welcome-text"></p>
    <form method="dialog"><button class="pill solid">Let’s play</button></form>
  </dialog>

  <dialog id="menu-dialog" class="sheet">
    <h2>Puzzle <span id="menu-num"></span></h2>
    <p class="muted" id="menu-stats"></p>
    <h3>Ranks</h3>
    <ol class="rank-table" id="rank-table"></ol>
    <div class="sheet-actions">
      <button class="pill" data-act="invite" id="invite-btn">Invite someone</button>
      <button class="pill danger" data-act="reveal" id="reveal-btn">Reveal answers</button>
    </div>
    <div class="account" id="account"></div>
    <form method="dialog"><button class="pill solid">Close</button></form>
  </dialog>

  <dialog id="define-dialog" class="sheet define">
    <h2 id="define-word"></h2>
    <p class="muted define-note" id="define-note"></p>
    <ol class="define-list" id="define-list"></ol>
    <p class="define-more"><a id="define-more" target="_blank" rel="noopener">Look it up in Merriam-Webster ↗</a></p>
    <form method="dialog"><button class="pill solid">Close</button></form>
  </dialog>

  <dialog id="reveal-dialog" class="sheet">
    <h2>Reveal all answers?</h2>
    <p><b>This can’t be undone.</b> It ends puzzle <span id="reveal-num"></span> for you, and you won’t earn any more points on it.</p>
    <p class="muted" id="reveal-family"></p>
    <div class="sheet-actions">
      <button class="pill" data-act="reveal-cancel">Keep playing</button>
      <button class="pill danger" data-act="reveal-confirm">Reveal answers</button>
    </div>
  </dialog>

  <dialog id="auth-dialog" class="sheet">
    <form id="auth-email-form" novalidate>
      <h2 id="auth-title">Sign in</h2>
      <p class="muted" id="auth-intro"></p>
      <label class="field">Email
        <input type="email" id="auth-email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required />
      </label>
      <p class="form-error" id="auth-email-error" role="alert"></p>
      <div class="sheet-actions">
        <button class="pill solid" id="auth-send">Send code</button>
      </div>
    </form>
    <form id="auth-code-form" novalidate hidden>
      <h2>Check your email</h2>
      <p class="muted" id="auth-code-intro"></p>
      <label class="field">${CODE_LENGTH}-digit code
        <input id="auth-code" inputmode="numeric" autocomplete="one-time-code" maxlength="${CODE_LENGTH}" required />
      </label>
      <p class="form-error" id="auth-code-error" role="alert"></p>
      <div class="sheet-actions">
        <button type="button" class="pill" data-act="auth-back">Different email</button>
        <button class="pill solid" id="auth-verify">Sign in</button>
      </div>
    </form>
  </dialog>

  <dialog id="name-dialog" class="sheet">
    <form id="name-form" novalidate>
      <h2>Your name and color</h2>
      <p class="muted">This is how you appear on everyone’s scoreboard.</p>
      <label class="field">Name
        <input id="name-input" maxlength="24" autocomplete="nickname" required />
      </label>
      <fieldset class="field swatches" id="swatches">
        <legend>Color</legend>
      </fieldset>
      <p class="form-error" id="name-error" role="alert"></p>
      <div class="sheet-actions">
        <button type="button" class="pill" data-act="name-close">Cancel</button>
        <button class="pill solid" id="name-save">Save</button>
      </div>
    </form>
  </dialog>

  <dialog id="invite-dialog" class="sheet">
    <form id="invite-form" novalidate>
      <h2>Invite someone</h2>
      <p class="muted">They’ll join your family’s scoreboard and can play every week, past ones too.</p>
      <label class="field">Their name
        <input id="invite-name" maxlength="24" autocomplete="off" required />
      </label>
      <p class="form-error" id="invite-error" role="alert"></p>
      <div class="sheet-actions">
        <button type="button" class="pill" data-act="invite-close">Cancel</button>
        <button class="pill solid">Create link</button>
      </div>
    </form>
    <div id="invite-done" hidden>
      <h2>Invite for <span id="invite-who"></span></h2>
      <p class="muted">Send them this link however you like. It works once, within 30 days.</p>
      <input class="link-box" id="invite-link" readonly />
      <div class="sheet-actions">
        <button type="button" class="pill" data-act="invite-close">Done</button>
        <button type="button" class="pill solid" data-act="invite-share" id="invite-share"></button>
      </div>
    </div>
  </dialog>
`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const els = {
  navLabel: $('nav-label'),
  todayBtn: $<HTMLButtonElement>('today-btn'),
  prevBtn: $<HTMLButtonElement>('prev-btn'),
  nextBtn: $<HTMLButtonElement>('next-btn'),
  rank: $('rank'),
  scoreNote: $('score-note'),
  track: $('track'),
  layout: document.querySelector<HTMLElement>('.layout')!,
  words: $('words'),
  wordsHead: $<HTMLButtonElement>('words-head'),
  wordsSummary: $('words-summary'),
  wordList: $<HTMLUListElement>('word-list'),
  family: $<HTMLOListElement>('family'),
  toast: $('toast'),
  entry: $('entry'),
  hive: $('hive'),
  help: $<HTMLDialogElement>('help-dialog'),
  welcome: $<HTMLDialogElement>('welcome-dialog'),
  welcomeText: $('welcome-text'),
  menu: $<HTMLDialogElement>('menu-dialog'),
  menuNum: $('menu-num'),
  account: $('account'),
  inviteBtn: $<HTMLButtonElement>('invite-btn'),
  revealDialog: $<HTMLDialogElement>('reveal-dialog'),
  define: $<HTMLDialogElement>('define-dialog'),
  defineWord: $('define-word'),
  defineNote: $('define-note'),
  defineList: $<HTMLOListElement>('define-list'),
  defineMore: $<HTMLAnchorElement>('define-more'),
  revealNum: $('reveal-num'),
  revealFamily: $('reveal-family'),
  auth: $<HTMLDialogElement>('auth-dialog'),
  authTitle: $('auth-title'),
  authIntro: $('auth-intro'),
  authEmailForm: $<HTMLFormElement>('auth-email-form'),
  authEmail: $<HTMLInputElement>('auth-email'),
  authEmailError: $('auth-email-error'),
  authSend: $<HTMLButtonElement>('auth-send'),
  authCodeForm: $<HTMLFormElement>('auth-code-form'),
  authCodeIntro: $('auth-code-intro'),
  authCode: $<HTMLInputElement>('auth-code'),
  authCodeError: $('auth-code-error'),
  authVerify: $<HTMLButtonElement>('auth-verify'),
  nameDialog: $<HTMLDialogElement>('name-dialog'),
  nameForm: $<HTMLFormElement>('name-form'),
  nameInput: $<HTMLInputElement>('name-input'),
  nameError: $('name-error'),
  nameSave: $<HTMLButtonElement>('name-save'),
  swatches: $('swatches'),
  invite: $<HTMLDialogElement>('invite-dialog'),
  inviteForm: $<HTMLFormElement>('invite-form'),
  inviteName: $<HTMLInputElement>('invite-name'),
  inviteError: $('invite-error'),
  inviteDone: $('invite-done'),
  inviteWho: $('invite-who'),
  inviteLink: $<HTMLInputElement>('invite-link'),
  inviteShare: $<HTMLButtonElement>('invite-share'),
  a2hs: $('a2hs'),
  menuStats: $('menu-stats'),
  rankTable: $<HTMLOListElement>('rank-table'),
  revealBtn: $<HTMLButtonElement>('reveal-btn'),
};

let set: PuzzleSet;
let todayIdx = 0;
let idx = 0;
let puzzle: Puzzle;
let outer: string[] = [];
let found: string[] = []; // in the order found

// This device's copy of progress, per player, so a second person signing in on the
// same phone never inherits (or uploads) someone else's words.
const foundKey = (id: number) => `found:${me?.id ?? 'none'}:${id}`;
const revealedKey = (id: number) => `revealed:${me?.id ?? 'none'}:${id}`;
let revealed = false;
let input = '';
let max = 0;
let toastTimer = 0;
let busy = false; // briefly true while a submitted word is being shown
let me: Me | null = null; // signed in by email; null means solo play
let board: Board | null = null; // family scoreboard for the current puzzle

function loadPuzzle(i: number) {
  idx = ((i % set.puzzles.length) + set.puzzles.length) % set.puzzles.length;
  puzzle = set.puzzles[idx];
  outer = shuffled([...puzzle.outer]);
  found = store.get<string[]>(foundKey(puzzle.id), []).filter((w) => keepsCounting(w, puzzle));
  revealed = store.get<boolean>(revealedKey(puzzle.id), false);
  board = null;
  max = maxScore(puzzle);
  input = '';
  hideToast();
  renderHive();
  renderAll();
  void syncBoard();
}

/** Fetch the family board and merge it with local progress (local words not yet on the server get sent). */
async function syncBoard() {
  if (!me) return;
  const id = puzzle.id;
  try {
    let b = await getBoard(id);
    const mine = b.players.find((p) => p.isMe)?.words ?? [];
    const missing = found.filter((w) => !mine.includes(w));
    if (missing.length && !b.revealed) b = await postWords(id, missing);
    if (id !== puzzle.id) return; // the player moved to another puzzle meanwhile
    applyBoard(b);
  } catch (err) {
    handleApiError(err);
  }
}

function applyBoard(b: Board) {
  board = b;
  const mine = b.players.find((p) => p.isMe)?.words ?? [];
  found = [...mine, ...found.filter((w) => !mine.includes(w))];
  store.set(foundKey(puzzle.id), found);
  if (b.revealed && !revealed) {
    revealed = true;
    store.set(revealedKey(puzzle.id), true);
  }
  if (!busy) renderAll();
}

function handleApiError(err: unknown) {
  if (err instanceof ApiError && err.status === 401) {
    if (els.auth.open) return;
    openAuth({ intro: `You’ve been signed out. ${SIGN_IN_INTRO}` });
  } else {
    console.warn('Petals sync failed; will retry', err); // offline: keep playing locally
  }
}

function renderHive() {
  const cells: string[] = [];
  const hex = (letter: string, x: number, y: number, center: boolean) =>
    `<button class="hex${center ? ' center' : ''}" style="--cx:${x};--cy:${y}" data-letter="${letter}" aria-label="${letter.toUpperCase()}"><span>${letter}</span></button>`;
  cells.push(hex(puzzle.center, 0, 0, true));
  outer.forEach((l, i) => cells.push(hex(l, OUTER_POS[i][0], OUTER_POS[i][1], false)));
  els.hive.innerHTML = cells.join('');
}

function renderEntry() {
  const letters = allLetters(puzzle);
  els.entry.innerHTML =
    [...input]
      .map((ch) => {
        const cls = ch === puzzle.center ? 'c' : letters.includes(ch) ? '' : 'bad';
        return `<span class="${cls}">${ch}</span>`;
      })
      .join('') + '<i class="caret" aria-hidden="true"></i>';
  els.entry.style.setProperty('--len', String(Math.max(input.length, 8)));
}

function renderProgress() {
  const score = totalScore(found, puzzle);
  const ri = rankIndex(score, max);
  const t = rankThresholds(max);
  els.rank.textContent = RANKS[ri].name;
  const next = t[ri + 1];
  els.scoreNote.textContent =
    next === undefined ? `${score} points · ${puzzle.answers.every((w) => found.includes(w)) ? 'every word found!' : 'top rank!'}` : `${score} pts · ${next - score} to ${RANKS[ri + 1].name}`;
  // The last rank (100%) stays off the track as a hidden goal; the track spans the first 8.
  const shown = RANKS.length - 1;
  // Dots are evenly spaced but thresholds aren't, so interpolate within the current segment.
  const seg = ri >= shown - 1 ? 0 : (score - t[ri]) / Math.max(1, t[ri + 1] - t[ri]);
  const fill = Math.min(1, (ri + seg) / (shown - 1));
  els.track.innerHTML =
    `<div class="track-fill" style="width:${fill * 100}%"></div>` +
    Array.from({ length: shown }, (_, i) => {
      const cls = i < ri ? 'done' : i === ri ? 'now' : '';
      return `<span class="dot ${cls}" style="left:${(i / (shown - 1)) * 100}%">${i === ri ? score : ''}</span>`;
    }).join('');
  els.track.setAttribute('aria-label', `${score} points, rank ${RANKS[ri].name}`);
}

function renderWords() {
  const n = found.length;
  const others = board?.players.filter((p) => !p.isMe) ?? [];
  const latest = [...found].reverse().slice(0, 6);
  const count = `<b>${n} ${n === 1 ? 'word' : 'words'}</b>`;
  els.wordsSummary.innerHTML = others.length
    ? `${count}<span class="chips">${others
        .map((p) => `<span class="chip" style="--c:${p.color}">${esc(p.name)} ${p.count}</span>`)
        .join('')}</span>`
    : n === 0
      ? '<span class="muted">Your words will appear here</span>'
      : `${count}<span class="latest">${latest.map(cap).join(' ')}</span>`;

  // Revealing shows every answer, plus any retired words somebody had found.
  const everyone = revealed ? (board?.players ?? []).flatMap((p) => p.words ?? []) : [];
  const shown = [...new Set([...(revealed ? puzzle.answers : []), ...found, ...everyone])].sort();
  const foundSet = new Set(found);
  const late = new Set(board?.late ?? []);
  // Tag words with who found them: once revealed, every word and everyone; before
  // that, only my own words and the others who found them too.
  const finders = new Map<string, { name: string; color: string }[]>();
  if (revealed && board) {
    for (const p of board.players) for (const w of p.words ?? []) {
      if (!finders.has(w)) finders.set(w, []);
      finders.get(w)!.push(p);
    }
  } else if (board) {
    const byId = new Map(board.players.map((p) => [p.id, p]));
    for (const [w, ids] of Object.entries(board.alsoFound)) {
      finders.set(w, ids.map((id) => byId.get(id)).filter((p) => p !== undefined));
    }
  }
  els.wordList.innerHTML = shown
    .map((w) => {
      const who = finders.get(w) ?? [];
      const missed = revealed && board ? who.length === 0 : !foundSet.has(w);
      const lateMark = late.has(w) ? '<span class="late-mark" title="Found after its week ended">later</span>' : '';
      const cls = [isPangram(w, puzzle) ? 'pangram' : '', missed ? 'missed' : '', foundSet.has(w) ? 'mine' : '']
        .join(' ')
        .trim();
      const tags = who
        .map((p) => `<span class="tag" style="--c:${p.color}" title="${esc(p.name)}" aria-label="${esc(p.name)}">${esc([...p.name][0].toUpperCase())}</span>`)
        .join('');
      return `<li class="${cls}" data-act="define" data-word="${w}"><span>${cap(w)}${lateMark}</span>${tags ? `<span class="tags">${tags}</span>` : ''}</li>`;
    })
    .join('');
}

function renderFamily() {
  els.family.hidden = !board;
  if (!board) return;
  els.family.innerHTML = board.players
    .map((p) => {
      const rank = RANKS[rankIndex(p.score, max)].name;
      const words = `${p.count} ${p.count === 1 ? 'word' : 'words'}${p.lateCount ? ` (${p.lateCount} found later)` : ''}`;
      const detail = p.isMe
        ? words
        : p.count === 0
          ? 'No words yet'
          : `${words} · ${p.shared} in common with yours${p.count - p.shared ? ` · ${p.count - p.shared} you haven’t found` : ''}`;
      return `<li class="${p.isMe ? 'me' : ''}" style="--c:${p.color}">
        <span class="swatch" aria-hidden="true"></span>
        <span class="who"><b>${p.isMe ? 'You' : esc(p.name)}</b><small>${detail}</small></span>
        <span class="pts"><b>${p.score}</b><small>${p.revealed ? 'Revealed' : rank}</small></span>
      </li>`;
    })
    .join('');
}

function renderNav() {
  const isToday = idx === todayIdx;
  els.navLabel.innerHTML = `No. ${puzzle.id}${isToday ? ' <em>This week</em>' : ''}`;
  els.todayBtn.hidden = isToday;
  // Only this week's puzzle and earlier ones can be played, so nobody gets a head start.
  els.prevBtn.disabled = idx === 0;
  els.nextBtn.disabled = idx >= todayIdx;
}

function renderAll() {
  renderEntry();
  renderProgress();
  renderWords();
  renderFamily();
  renderNav();
}

const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function showToast(text: string, kind: 'bad' | 'good' | 'great', ms = 1400) {
  window.clearTimeout(toastTimer);
  els.toast.textContent = text;
  els.toast.className = `toast show ${kind}`;
  toastTimer = window.setTimeout(hideToast, ms);
}

function hideToast() {
  els.toast.className = 'toast';
}

function addLetter(ch: string) {
  if (busy) return;
  if (els.layout.classList.contains('words-open') && window.innerWidth < 860) setWordsOpen(false);
  if (input.length >= MAX_LENGTH + 1) return;
  input += ch;
  renderEntry();
}

function deleteLetter() {
  if (busy) return;
  input = input.slice(0, -1);
  renderEntry();
}

function submit() {
  if (busy || input.length === 0) return;
  const before = rankIndex(totalScore(found, puzzle), max);
  const result = checkWord(input, puzzle, new Set(found));
  busy = true;
  if (!result.ok || revealed) {
    showToast(revealed ? 'Answers revealed: puzzle over' : REJECTION_MESSAGES[(result as { reason: Rejection }).reason], 'bad');
    els.entry.classList.remove('shake');
    void els.entry.offsetWidth; // restart the animation
    els.entry.classList.add('shake');
    window.setTimeout(() => {
      busy = false;
      input = '';
      els.entry.classList.remove('shake');
      renderEntry();
    }, 650);
    return;
  }
  found.push(result.word);
  store.set(foundKey(puzzle.id), found);
  store.set('words-total', store.get<number>('words-total', 0) + 1);
  maybeShowHomeScreenTip();
  if (me) {
    const id = puzzle.id;
    postWords(id, [result.word])
      .then((b) => id === puzzle.id && applyBoard(b))
      .catch(handleApiError); // if offline, the word is sent with the next sync
  }
  const after = rankIndex(totalScore(found, puzzle), max);
  const praise = result.pangram ? 'Pangram!' : result.word.length >= 7 ? 'Wonderful!' : result.word.length >= 5 ? 'Lovely!' : 'Nice!';
  showToast(`${praise}  +${result.score}`, result.pangram ? 'great' : 'good', result.pangram ? 2200 : 1300);
  if (result.pangram) els.hive.classList.add('celebrate');
  window.setTimeout(() => {
    busy = false;
    input = '';
    els.hive.classList.remove('celebrate');
    renderAll();
    if (after > before) {
      els.rank.classList.remove('level-up');
      void els.rank.offsetWidth;
      els.rank.classList.add('level-up');
    }
  }, 450);
}

function shuffleOuter() {
  els.hive.classList.add('shuffling');
  window.setTimeout(() => {
    outer = shuffled(outer);
    renderHive();
    els.hive.classList.remove('shuffling');
  }, 180);
}

function openMenu() {
  const score = totalScore(found, puzzle);
  const answersFound = found.filter((w) => puzzle.answers.includes(w)).length;
  const pangrams = puzzle.answers.filter((w) => isPangram(w, puzzle)).length;
  els.menuNum.textContent = String(puzzle.id);
  els.menuStats.textContent = `${answersFound} of ${puzzle.answers.length} words · ${score} of ${max} points · ${pangrams} pangram${pangrams === 1 ? '' : 's'}`;
  const t = rankThresholds(max);
  const ri = rankIndex(score, max);
  els.rankTable.innerHTML = RANKS.map(
    (r, i) => `<li class="${i === ri ? 'now' : ''}"><span>${r.name}</span><span>${t[i]}</span></li>`,
  ).join('');
  els.revealBtn.disabled = revealed;
  els.revealBtn.textContent = revealed ? 'Answers revealed' : 'Reveal answers';
  els.inviteBtn.hidden = !me;
  els.account.innerHTML = me
    ? `<p class="me-line"><span class="me-dot" style="--c:${me.color}" aria-hidden="true"></span><b>${esc(me.name)}</b>
         · <button class="link-btn inline" data-act="rename">Edit name &amp; color</button></p>
       <button class="link-btn" data-act="signout">Sign out on this device</button>`
    : '';
  els.menu.showModal();
}

function askReveal() {
  els.menu.close();
  els.revealNum.textContent = String(puzzle.id);
  els.revealFamily.textContent = me ? 'You’ll see every answer, and which ones each player found.' : 'You’ll see every answer.';
  els.revealDialog.showModal();
}

async function reveal() {
  els.revealDialog.close();
  if (me) {
    try {
      board = await postReveal(puzzle.id);
    } catch (err) {
      handleApiError(err);
      showToast('Couldn’t reach the server. Try again.', 'bad', 2500);
      return;
    }
  }
  revealed = true;
  store.set(revealedKey(puzzle.id), true);
  setWordsOpen(true);
  renderAll();
}

function act(name: string, el?: HTMLElement) {
  switch (name) {
    case 'define':
      return void showDefinition(el?.dataset.word ?? '');
    case 'delete':
      return deleteLetter();
    case 'enter':
      return submit();
    case 'shuffle':
      return shuffleOuter();
    case 'prev':
      return idx > 0 ? loadPuzzle(idx - 1) : undefined;
    case 'next':
      return idx < todayIdx ? loadPuzzle(idx + 1) : undefined;
    case 'today':
      return loadPuzzle(todayIdx);
    case 'help':
      return els.help.showModal();
    case 'menu':
      return openMenu();
    case 'reveal':
      return askReveal();
    case 'reveal-cancel':
      return els.revealDialog.close();
    case 'reveal-confirm':
      return void reveal();
    case 'invite':
      return openInvite();
    case 'invite-close':
      return els.invite.close();
    case 'invite-share':
      return void shareInvite();
    case 'signout':
      return void doSignOut();
    case 'rename':
      return void openRename();
    case 'name-close':
      return els.nameDialog.close();
    case 'auth-back':
      return showAuthStep('email');
    case 'a2hs-ok':
      store.set('a2hs-dismissed', true);
      els.a2hs.hidden = true;
      return;
  }
}

document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const hex = target.closest<HTMLElement>('.hex');
  if (hex) {
    hex.classList.remove('tap');
    void hex.offsetWidth;
    hex.classList.add('tap');
    return addLetter(hex.dataset.letter!);
  }
  const btn = target.closest<HTMLElement>('[data-act]');
  if (btn) {
    btn.blur(); // so Enter on the keyboard submits a word instead of re-clicking
    act(btn.dataset.act!, btn);
  }
});

function setWordsOpen(open: boolean) {
  els.words.classList.toggle('open', open);
  els.layout.classList.toggle('words-open', open);
  els.wordsHead.setAttribute('aria-expanded', String(open));
}

els.wordsHead.addEventListener('click', () => setWordsOpen(!els.words.classList.contains('open')));

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector('dialog[open]')) return; // typing goes to the dialog's inputs
  if (e.key === 'Enter') {
    e.preventDefault();
    submit();
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    deleteLetter();
  } else if (e.key === ' ') {
    e.preventDefault();
    shuffleOuter();
  } else if (/^[a-z]$/i.test(e.key)) {
    addLetter(e.key.toLowerCase());
  }
});

// ---------- signing in ----------

let authEmail = '';
let authSession = '';
let pendingInvite: string | undefined;

function showAuthStep(step: 'email' | 'code') {
  els.authEmailForm.hidden = step !== 'email';
  els.authCodeForm.hidden = step !== 'code';
  els.authEmailError.textContent = '';
  els.authCodeError.textContent = '';
  (step === 'email' ? els.authEmail : els.authCode).focus();
}

const SIGN_IN_INTRO =
  'Petals is played with family and friends. Sign in with the email you joined with and we’ll send you a code, no password needed. New here? Ask someone who plays to send you an invite.';

/**
 * The email-code dialog. Petals can't be played without signing in, so this can't be
 * dismissed: it's how you join from an invite, sign in on a new device, or come back
 * after signing out.
 */
function openAuth(opts: { invite?: string; title?: string; intro?: string } = {}) {
  pendingInvite = opts.invite;
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
  me = null;
  board = null;
  els.authTitle.textContent = opts.title ?? 'Sign in';
  els.authIntro.textContent = opts.intro ?? SIGN_IN_INTRO;
  els.authEmail.value = '';
  els.authCode.value = '';
  els.auth.showModal();
  showAuthStep('email');
}

// Escape would close it and reveal the board; signing in is the only way through.
els.auth.addEventListener('cancel', (e) => e.preventDefault());

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Couldn’t reach the server. Check your connection and try again.';

els.authEmailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authEmail = els.authEmail.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authEmail)) {
    els.authEmailError.textContent = 'Enter a valid email address.';
    return;
  }
  els.authSend.disabled = true;
  els.authEmailError.textContent = '';
  try {
    ({ session: authSession } = await startSignIn(authEmail, pendingInvite));
    els.authCodeIntro.textContent = `We sent a code to ${authEmail}. It can take a minute, so check spam too.`;
    els.authCode.value = '';
    showAuthStep('code');
  } catch (err) {
    els.authEmailError.textContent = errorText(err);
  } finally {
    els.authSend.disabled = false;
  }
});

els.authCodeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = els.authCode.value.replace(/\D/g, '');
  if (code.length !== CODE_LENGTH) {
    els.authCodeError.textContent = `The code is ${CODE_LENGTH} digits.`;
    return;
  }
  els.authVerify.disabled = true;
  try {
    const signedIn = await finishSignIn(authEmail, authSession, code, pendingInvite);
    els.auth.close();
    onSignedIn(signedIn, !!pendingInvite);
  } catch (err) {
    els.authCodeError.textContent = errorText(err);
  } finally {
    els.authVerify.disabled = false;
  }
});

// Auto-submit once the whole code is in (iOS fills it straight from the email).
els.authCode.addEventListener('input', () => {
  if (els.authCode.value.replace(/\D/g, '').length === CODE_LENGTH) els.authCodeForm.requestSubmit();
});

function onSignedIn(who: Me, joined: boolean) {
  me = who;
  loadPuzzle(idx); // this player's progress, not whoever was here before
  showToast(joined ? `Welcome, ${me.name}!` : `Signed in as ${me.name}`, 'great', 2600);
  showFirstVisitDialogs();
}

async function doSignOut() {
  els.menu.close();
  try {
    await signOut();
  } catch {
    /* signed out locally either way */
  }
  openAuth({ intro: `Signed out on this device. ${SIGN_IN_INTRO}` });
}

// ---------- definitions ----------

interface Definition {
  defs: { pos: string; def: string }[];
  base?: string;
  note?: string;
}
const definitions = new Map<number, Promise<Record<string, Definition>>>();

/** One small file per puzzle (public/defs/<id>.json, from WordNet), fetched on first use. */
function definitionsFor(id: number) {
  if (!definitions.has(id)) {
    definitions.set(
      id,
      fetch(`${import.meta.env.BASE_URL}defs/${id}.json`)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => {
          definitions.delete(id); // try again next time
          return {};
        }),
    );
  }
  return definitions.get(id)!;
}

/** A card with what a word means. Only for words on the list: found, or revealed. */
async function showDefinition(word: string) {
  if (!word || !keepsCounting(word, puzzle)) return;
  const d = (await definitionsFor(puzzle.id))[word];
  els.defineWord.textContent = cap(word);
  els.defineNote.textContent = d?.note ?? (d ? '' : 'No definition in our dictionary for this one.');
  els.defineNote.hidden = !els.defineNote.textContent;
  els.defineList.innerHTML = (d?.defs ?? [])
    .map((x) => `<li><em>${esc(x.pos)}</em> ${esc(x.def)}</li>`)
    .join('');
  els.defineMore.href = `https://www.merriam-webster.com/dictionary/${encodeURIComponent(d?.base ?? word)}`;
  els.define.showModal();
}

// ---------- changing your name ----------

async function openRename() {
  if (!me) return;
  els.menu.close();
  // Fresh family list, so colors picked by people who joined or changed since load show as taken.
  try {
    me = await getMe();
  } catch (err) {
    handleApiError(err);
    if (!me) return;
  }
  els.nameInput.value = me.name;
  els.nameError.textContent = '';
  // One swatch per color; ones someone else has are shown but can't be picked.
  const holders = new Map(me.family.filter((f) => f.id !== me!.id).map((f) => [f.color, f.name]));
  els.swatches.innerHTML =
    '<legend>Color</legend>' +
    PLAYER_COLORS.map((c) => {
      const holder = holders.get(c);
      const label = holder ? `Taken by ${holder}` : c === me!.color ? 'Your color' : 'Available';
      return `<label class="swatch-option" title="${esc(label)}">
        <input type="radio" name="color" value="${c}" ${c === me!.color ? 'checked' : ''} ${holder ? 'disabled' : ''} aria-label="${esc(label)}" />
        <span style="--c:${c}">${holder ? esc([...holder][0].toUpperCase()) : ''}</span>
      </label>`;
    }).join('');
  els.nameDialog.showModal();
}

els.nameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!me) return;
  const name = els.nameInput.value.trim();
  const color = els.swatches.querySelector<HTMLInputElement>('input[name=color]:checked')?.value ?? me.color;
  if (!name) {
    els.nameError.textContent = 'Enter a name.';
    return;
  }
  const changes = { ...(name !== me.name ? { name } : {}), ...(color !== me.color ? { color } : {}) };
  if (!Object.keys(changes).length) return els.nameDialog.close();
  els.nameSave.disabled = true;
  try {
    me = await updateProfile(changes);
    els.nameDialog.close();
    showToast('Saved', 'good', 1500);
    void syncBoard(); // scoreboard rows carry names
  } catch (err) {
    els.nameError.textContent = errorText(err);
  } finally {
    els.nameSave.disabled = false;
  }
});

// ---------- inviting ----------

function openInvite() {
  els.menu.close();
  els.inviteForm.hidden = false;
  els.inviteDone.hidden = true;
  els.inviteName.value = '';
  els.inviteError.textContent = '';
  els.invite.showModal();
  els.inviteName.focus();
}

els.inviteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.inviteName.value.trim();
  if (!name) {
    els.inviteError.textContent = 'Enter their name.';
    return;
  }
  try {
    const { token } = await createInvite(name);
    els.inviteWho.textContent = name;
    els.inviteLink.value = `${location.origin}${import.meta.env.BASE_URL}?invite=${token}`;
    els.inviteShare.textContent = canShare() ? 'Share link' : 'Copy link';
    els.inviteForm.hidden = true;
    els.inviteDone.hidden = false;
  } catch (err) {
    els.inviteError.textContent = errorText(err);
  }
});

const canShare = () => typeof navigator.share === 'function'; // phones: the system share sheet

async function shareInvite() {
  const url = els.inviteLink.value;
  if (canShare()) {
    try {
      await navigator.share({ title: 'Petals', text: 'Come play Petals with us: a new word puzzle every week!', url });
      return;
    } catch {
      return; // cancelled
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast('Link copied', 'good', 1600);
  } catch {
    els.inviteLink.select();
  }
}

// ---------- first visit ----------

/** A personal welcome note (once per player), then How to play (once per device). */
function showFirstVisitDialogs() {
  const showHelpOnce = () => {
    if (store.get('seen-help', false)) return;
    store.set('seen-help', true);
    els.help.showModal();
  };
  if (me?.welcome && !store.get(`welcome-seen:${me.id}`, false)) {
    store.set(`welcome-seen:${me.id}`, true);
    els.welcomeText.textContent = me.welcome; // plain text, line breaks kept by CSS
    els.welcome.addEventListener('close', showHelpOnce, { once: true });
    els.welcome.showModal();
  } else {
    showHelpOnce();
  }
}

const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches;
const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** iPhone/iPad only (Android offers its own install button), after a few words, until dismissed. */
function maybeShowHomeScreenTip() {
  if (!isIOS() || isStandalone() || store.get('a2hs-dismissed', false)) return;
  if (store.get<number>('words-total', 0) < 3) return;
  els.a2hs.hidden = false;
}

async function start() {
  const invite = takeInviteFromUrl();
  const [res] = await Promise.all([
    fetch(`${import.meta.env.BASE_URL}puzzles.json`),
    getMe().then(
      (who) => {
        me = who;
      },
      () => undefined, // not signed in: the sign-in screen opens below
    ),
  ]);
  set = (await res.json()) as PuzzleSet;
  todayIdx = weekIndex(set, new Date());
  loadPuzzle(todayIdx);

  if (invite && !me) {
    try {
      const info = await getInvite(invite);
      openAuth({
        invite,
        title: `Welcome, ${info.name}!`,
        intro: `${info.invitedBy ? `${info.invitedBy} invited you` : 'You’re invited'} to play Petals. Enter your email and we’ll send you a sign-in code. That’s how you’ll sign in on any device, no password needed.`,
      });
    } catch (err) {
      openAuth({ intro: `${errorText(err)} Already playing? Sign in with your email below.` });
    }
  } else if (!me) {
    openAuth();
  } else {
    if (invite && me) showToast(`You’re already signed in as ${me.name}`, 'good', 2600);
    showFirstVisitDialogs();
  }
  maybeShowHomeScreenTip();

  // Keep the family board fresh while the game is on screen.
  window.setInterval(() => document.visibilityState === 'visible' && !busy && void syncBoard(), POLL_MS);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncBoard());
}

start().catch((err) => {
  app.innerHTML = `<p class="load-error">Couldn’t load this week’s puzzle. Please refresh.</p>`;
  console.error(err);
});
