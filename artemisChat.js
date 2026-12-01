// Chat v1: screens for crisis, records answers, picks the next step, decides the reveal.
// Pure, no network calls. The language model only turns text into `fields`; it never decides here.
import defaultChat from './chat.json' with { type: 'json' };
import defaultConfig from './config.json' with { type: 'json' };
import { match } from './artemisMatch.js';

const PREF_QUESTIONS = ['gender', 'background'];
const IMPORTANCE = ['nice', 'important', 'must'];

export function newSession(seed) {
  return {
    seed: String(seed), province: null, concerns: [], mainConcern: null,
    formats: null, prefs: {}, maxFee: null, revealed: false, questionsEnded: false,
  };
}

// input: { text?: string, fields?: Fields } where Fields is the model's output schema (see README).
// Taps send the same `fields` shape, so one path handles both.
export function step(state, input, bench, { today = new Date(), chat = defaultChat, config = defaultConfig } = {}) {
  const text = (input.text ?? '').toLowerCase();

  // Safety first, every message, before anything is recorded.
  if (input.fields?.crisis || chat.crisisPhrases.some(p => text.includes(p))) {
    return { state, reply: { kind: 'crisis', ...chat.copy.crisis } };
  }
  const fitForDuty = chat.fitForDutyPhrases.some(p => text.includes(p)) ? chat.copy.fitForDuty : null;

  const s = apply(structuredClone(state), input.fields ?? {}, config);
  const m = match(s, bench, { today, config });
  const fill = tpl => tpl
    .replace('{count}', m.count)
    .replace('{province}', config.provinces[s.province])
    .replace('{concern}', config.concerns[s.mainConcern]);

  if (m.notices.some(n => n.type === 'provinceWaitlist')) {
    return { state: s, reply: { kind: 'waitlist', text: fill(chat.copy.provinceWaitlist), fitForDuty } };
  }

  const prefsAnswered = PREF_QUESTIONS.filter(k => k in s.prefs).length;
  let revealedBy = null;
  if (!s.revealed && s.province) {
    if (s.questionsEnded) revealedBy = 'seeNow';
    else if (s.mainConcern && chat.reveal === 'listFirst') revealedBy = 'listFirst';
    else if (s.mainConcern && m.count <= chat.revealWhenFitAtMost) revealedBy = 'fewFit';
    else if (s.mainConcern && prefsAnswered >= chat.maxPreferenceQuestions) revealedBy = 'questionsDone';
  }
  if (revealedBy) s.revealed = true;

  const question = nextQuestion(s, prefsAnswered, chat, config);
  // Nothing left to ask: show the list rather than stall.
  if (!question && s.province && s.mainConcern && !s.revealed) { s.revealed = true; revealedBy = 'questionsDone'; }

  const countLine = !s.mainConcern ? null
    : revealedBy === 'fewFit' ? fill(chat.copy.reveal)
    : s.revealed ? null
    : fill(m.count === 1 ? chat.copy.countOne : chat.copy.count);

  return {
    state: s,
    reply: {
      kind: s.revealed ? 'shortlist' : 'question',
      question, countLine, fitForDuty, revealedBy,
      showSeeNow: !s.revealed && !!s.province,
      match: s.revealed ? m : { count: m.count, notices: m.notices },
    },
  };
}

function apply(s, f, config) {
  if (f.province && config.provinces[f.province]) s.province = f.province;
  for (const c of f.concerns ?? []) if (config.concerns[c] && !s.concerns.includes(c)) s.concerns.push(c);
  if (f.mainConcern && config.concerns[f.mainConcern]) {
    s.mainConcern = f.mainConcern;
    if (!s.concerns.includes(f.mainConcern)) s.concerns.unshift(f.mainConcern);
  }
  if (!s.mainConcern && s.concerns.length === 1) s.mainConcern = s.concerns[0];

  for (const key of ['gender', 'background', 'language']) {
    if (f[key] !== undefined) s.prefs[key] = pref(f[key], config);
  }
  if (f.format) {
    if (f.format.canAttend?.length) s.formats = f.format.canAttend;
    if (f.format.inPerson) s.prefs.inPerson = pref({ value: f.format.region || true, importance: f.format.importance }, config);
    else if (f.format.inPerson === false) delete s.prefs.inPerson;
  }
  if (f.maxFee !== undefined) s.maxFee = f.maxFee;
  if (f.showMeNow) s.questionsEnded = true;
  return s;
}

// A preference volunteered without an importance counts as important. `{ value: null }` = no preference.
function pref(p, config) {
  if (p === null || p.value == null) return { value: null };
  return { value: p.value, importance: IMPORTANCE.includes(p.importance) ? p.importance : config.defaultImportance };
}

function nextQuestion(s, prefsAnswered, chat, config) {
  if (!s.province) return question('province', chat, toOptions(config.provinces, 'province'));
  if (s.questionsEnded) return null;
  for (const id of chat.questionOrder) {
    if (id === 'province') continue;
    if (id === 'concerns' && !s.concerns.length) return question(id, chat, toOptions(config.concerns, 'concerns'), true);
    if (id === 'mainConcern' && !s.mainConcern) {
      return question(id, chat, s.concerns.map(c => ({ label: config.concerns[c], fields: { mainConcern: c } })));
    }
    if (PREF_QUESTIONS.includes(id) && !(id in s.prefs) && prefsAnswered < chat.maxPreferenceQuestions) {
      return question(id, chat, chat.copy[`${id}Options`]);
    }
  }
  return null;
}

const question = (id, chat, options, multiple = false) => ({ id, text: chat.copy.questions[id], options, multiple, freeText: id !== 'province' });

const toOptions = (map, field) => Object.entries(map).map(([value, label]) => ({
  label, fields: { [field]: field === 'concerns' ? [value] : value },
}));
