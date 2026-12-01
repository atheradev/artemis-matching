// Chat policy behaviour checks (Chat v1). Run: node chatTest.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession, step } from './artemisChat.js';
import chat from './chat.json' with { type: 'json' };
import { TODAY, bench } from './fixtures.mjs';

// Feed a sequence of inputs; return every reply and the final state.
function talk(inputs, b = bench(20), opts = {}) {
  let state = newSession('seed');
  const replies = [];
  for (const input of inputs) {
    const out = step(state, input, b, { today: TODAY, ...opts });
    state = out.state;
    replies.push(out.reply);
  }
  return { state, replies, last: replies.at(-1) };
}
const ON = { fields: { province: 'ON' } };
const ANXIETY = { fields: { concerns: ['anxiety'] } };
const NO_GENDER = { fields: { gender: { value: null } } };
const NO_BACKGROUND = { fields: { background: { value: null } } };

test('asks province first', () => {
  const { last } = talk([{ text: 'hi' }]);
  assert.equal(last.question.id, 'province');
  assert.equal(last.question.options.find(o => o.label === 'Ontario').fields.province, 'ON');
});

test('fixed order: province → concerns → main concern → gender → background', () => {
  const { replies } = talk([{ text: 'hi' }, ON, { fields: { concerns: ['anxiety', 'sleep'] } }, { fields: { mainConcern: 'sleep' } }, NO_GENDER]);
  assert.deepEqual(replies.map(r => r.question?.id), ['province', 'concerns', 'mainConcern', 'gender', 'background']);
});

test('several concerns: one follow-up offering just those', () => {
  const { last } = talk([ON, { fields: { concerns: ['anxiety', 'sleep'] } }]);
  assert.equal(last.question.text, 'Which one would you like to start with?');
  assert.deepEqual(last.question.options.map(o => o.fields.mainConcern), ['anxiety', 'sleep']);
});

test('one concern becomes the main concern without asking', () => {
  const { state, last } = talk([ON, ANXIETY]);
  assert.equal(state.mainConcern, 'anxiety');
  assert.equal(last.question.id, 'gender');
});

test('count line, not the list, once the main concern is known', () => {
  const { last } = talk([ON, ANXIETY]);
  assert.equal(last.kind, 'question');
  assert.match(last.countLine, /^20 therapists in Ontario specialise in anxiety\./);
  assert.equal(last.showSeeNow, true);
  assert.equal(last.match.cards, undefined);
});

test('skips anything already known from the first message', () => {
  const { replies } = talk([{ text: "I'm in Ontario, anxious, want a woman", fields: { province: 'ON', concerns: ['anxiety'], gender: { value: 'female' } } }]);
  assert.equal(replies[0].question.id, 'background');
});

test('reveals when 10 or fewer fit', () => {
  const { last } = talk([ON, ANXIETY], bench(6));
  assert.equal(last.kind, 'shortlist');
  assert.equal(last.revealedBy, 'fewFit');
  assert.equal(last.countLine, 'Only 6 therapists fit everything you\'ve told me so far, so here they are.');
  assert.equal(last.match.cards.length, 3);
});

test('a must-have shrinks the count and can trigger the reveal', () => {
  const { replies } = talk([ON, ANXIETY, { fields: { gender: { value: 'female', importance: 'must' } } }], bench(20, 4));
  assert.equal(replies[1].match.count, 20);
  assert.equal(replies[2].kind, 'shortlist');
  assert.equal(replies[2].match.count, 4);
});

test('reveals after the second preference question', () => {
  const { replies } = talk([ON, ANXIETY, NO_GENDER, NO_BACKGROUND]);
  assert.equal(replies[2].kind, 'question');
  assert.equal(replies[3].kind, 'shortlist');
  assert.equal(replies[3].revealedBy, 'questionsDone');
  assert.equal(replies[3].question, null);
});

test('maxPreferenceQuestions = 1 reveals after gender', () => {
  const { last } = talk([ON, ANXIETY, NO_GENDER], bench(20), { chat: { ...chat, maxPreferenceQuestions: 1 } });
  assert.equal(last.kind, 'shortlist');
});

test('"See them now" / "just show me" jumps to the list and ends the questions', () => {
  const { last } = talk([ON, ANXIETY, { fields: { showMeNow: true } }]);
  assert.equal(last.kind, 'shortlist');
  assert.equal(last.revealedBy, 'seeNow');
  assert.equal(last.question, null);
});

test('"just show me" before province still asks province, then shows the list', () => {
  const { replies } = talk([{ fields: { showMeNow: true } }, ON]);
  assert.equal(replies[0].question.id, 'province');
  assert.equal(replies[1].kind, 'shortlist');
});

test('after an early reveal, remaining questions keep refining beneath the list', () => {
  const { replies } = talk([ON, ANXIETY, { fields: { gender: { value: 'female' } } }], bench(6, 2));
  assert.equal(replies[1].kind, 'shortlist');
  assert.equal(replies[1].question.id, 'gender');
  assert.equal(replies[2].question.id, 'background');
  assert.equal(replies[2].match.cards[0].matched.includes('gender'), true);
});

test('list-first mode reveals straight after the concern', () => {
  const { last } = talk([ON, ANXIETY], bench(20), { chat: { ...chat, reveal: 'listFirst' } });
  assert.equal(last.kind, 'shortlist');
  assert.equal(last.revealedBy, 'listFirst');
});

test('crisis phrase switches to the crisis screen and records nothing', () => {
  const before = talk([ON]).state;
  const out = step(before, { text: 'Honestly I want to die', fields: { concerns: ['depression'] } }, bench(5), { today: TODAY });
  assert.equal(out.reply.kind, 'crisis');
  assert.ok(out.reply.actions.some(a => a.href === 'tel:988'));
  assert.deepEqual(out.state, before);
});

test('model-flagged crisis also switches to the crisis screen', () => {
  const { last } = talk([{ text: 'something', fields: { crisis: true } }]);
  assert.equal(last.kind, 'crisis');
});

test('fit-for-duty phrase points to the process and the search carries on', () => {
  const { state, last } = talk([ON, { text: "I'm flying tomorrow and can't sleep", fields: { concerns: ['sleep'] } }], bench(20).map(t => ({ ...t, top3: ['sleep'] })));
  assert.equal(last.fitForDuty, chat.copy.fitForDuty);
  assert.equal(state.mainConcern, 'sleep');
  assert.equal(last.question.id, 'gender');
});

test('province with no therapist: waitlist message', () => {
  const { last } = talk([{ fields: { province: 'NU' } }]);
  assert.equal(last.kind, 'waitlist');
  assert.match(last.text, /Nunavut/);
});

test('a preference volunteered without importance counts as important', () => {
  const { state } = talk([ON, { fields: { language: { value: 'pa' } } }]);
  assert.deepEqual(state.prefs.language, { value: 'pa', importance: 'important' });
});

test('unknown province or concern ids from the model are ignored', () => {
  const { state } = talk([{ fields: { province: 'XX', concerns: ['made-up'] } }]);
  assert.deepEqual([state.province, state.concerns], [null, []]);
});

test('format: in person with an area becomes a soft preference; canAttend limits eligibility', () => {
  const { state } = talk([ON, ANXIETY, { fields: { format: { inPerson: true, region: 'GTA', canAttend: ['video', 'inPerson'] } } }]);
  assert.deepEqual(state.prefs.inPerson, { value: 'GTA', importance: 'important' });
  assert.deepEqual(state.formats, ['video', 'inPerson']);
});

test('fee toggle after the reveal re-ranks without restarting', () => {
  const b = bench(6).map((t, i) => ({ ...t, fee: 100 + i * 20 }));
  const { replies } = talk([ON, ANXIETY, { fields: { maxFee: 130 } }], b);
  assert.equal(replies[2].match.total, 2);
});

test('step never mutates the state it was given', () => {
  const s = newSession('x');
  const copy = structuredClone(s);
  step(s, { fields: { province: 'ON', concerns: ['anxiety'] } }, bench(5), { today: TODAY });
  assert.deepEqual(s, copy);
});

test('same session seed gives the same cards on reload', () => {
  const a = talk([ON, ANXIETY, { fields: { showMeNow: true } }]).last.match.cards.map(c => c.id);
  const b = talk([ON, ANXIETY, { fields: { showMeNow: true } }]).last.match.cards.map(c => c.id);
  assert.deepEqual(a, b);
});
