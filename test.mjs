// Matcher golden cases (Match v2). Run: node test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { match, credit } from './artemisMatch.js';
import config from './config.json' with { type: 'json' };
import { TODAY, therapist as t, pilot, bench } from './fixtures.mjs';

const flat = { ...config, rotationMax: 0 }; // no rotation noise for ordering tests
const run = (p, b, cfg = flat) => match(p, b, { today: TODAY, config: cfg });
const ids = r => r.cards.map(c => c.id);
const byId = (r, id) => [...r.cards, ...r.more].find(c => c.id === id);

test('no province yet: no cards, count unknown', () => {
  const r = run(pilot({ province: null }), bench(3));
  assert.deepEqual([r.cards, r.count], [[], null]);
});

test('province is a hard filter; none registered gives the province waitlist', () => {
  assert.deepEqual(ids(run(pilot(), [t('on'), t('bc', { provinces: ['BC'] })])), ['on']);
  const r = run(pilot({ province: 'NU' }), bench(3));
  assert.deepEqual(r.cards, []);
  assert.deepEqual(r.notices, [{ type: 'provinceWaitlist' }]);
});

test('only certified and live therapists are eligible', () => {
  const r = run(pilot(), [t('ok'), t('uncert', { certified: false }), t('off', { live: false })]);
  assert.deepEqual(ids(r), ['ok']);
});

test('must list the main concern (Top 3 or Other Areas)', () => {
  const r = run(pilot(), [t('top'), t('other', { top3: ['grief'], otherAreas: ['anxiety'] }), t('no', { top3: ['grief'] })]);
  assert.deepEqual(ids(r).sort(), ['other', 'top']);
  assert.deepEqual(run(pilot(), [t('no', { top3: ['grief'] })]).notices, [{ type: 'noConcernMatch' }]);
});

test('must be able to attend: an in-person-only pilot needs in-person therapists', () => {
  const r = run(pilot({ formats: ['inPerson'] }), [t('video'), t('both', { formats: ['video', 'inPerson'] })]);
  assert.deepEqual(ids(r), ['both']);
});

test('preferences never filter: unmet must-have still shows a list, with a notice', () => {
  const r = run(pilot({ prefs: { gender: { value: 'female', importance: 'must' } } }), bench(4));
  assert.equal(r.total, 4);
  assert.deepEqual(r.notices, [{ type: 'unmetMustHave', prefs: ['gender'] }]);
  assert.equal(r.count, 0);
});

test('must-haves met sort above an opening and a higher score', () => {
  const p = pilot({ prefs: { gender: { value: 'female', importance: 'must' } } });
  const full = t('full', { gender: 'female', nextOpening: '2027-03-01', yearsPractising: 0 });
  const open = t('open', { yearsPractising: 20, languages: ['en'] });
  const r = run(p, [open, full]);
  assert.deepEqual(ids(r), ['full', 'open']);
  assert.deepEqual(r.notices, [{ type: 'mustHaveFull', nextOpening: '2027-03-01' }]);
});

test('an opening sorts above a higher score', () => {
  const r = run(pilot(), [t('late', { yearsPractising: 20, nextOpening: '2027-03-01' }), t('soon', { yearsPractising: 0 })]);
  assert.deepEqual(ids(r), ['soon', 'late']);
});

test('opening = consult AND first session both within 42 days', () => {
  const r = run(pilot(), [
    t('d42', { nextOpening: '2027-01-12' }),
    t('d43', { nextOpening: '2027-01-13' }),
    t('noConsult', { nextConsult: null }),
  ]);
  assert.equal(byId(r, 'd42').hasOpening, true);
  assert.equal(byId(r, 'd43').hasOpening, false);
  assert.equal(byId(r, 'noConsult').hasOpening, false);
});

test('a therapist without a free consult has an opening from the paid slot alone', () => {
  const r = run(pilot(), [
    t('paidOnly', { freeConsult: false, nextConsult: null }),
    t('paidLate', { freeConsult: false, nextConsult: null, nextOpening: '2027-03-01' }),
    t('stillShows', { freeConsult: false, nextConsult: null, yearsPractising: 0 }),
  ]);
  assert.equal(byId(r, 'paidOnly').hasOpening, true);
  assert.equal(byId(r, 'paidLate').hasOpening, false, 'the paid slot must still be within 42 days');
  assert.equal(r.notices.length, 0, 'not "booked up": the best match has an opening');
  // Offering a consult is still the default when the field is absent.
  assert.equal(byId(run(pilot(), [t('x', { nextConsult: null })]), 'x').hasOpening, false);
});

test('expertise credit: Top 3 = 1, Other Areas = 0.5 + 0.5 × focus', () => {
  assert.equal(credit(t('x'), 'anxiety'), 1);
  assert.equal(credit(t('x', { top3: [], otherAreas: ['anxiety'] }), 'anxiety'), 0.5 + 0.5 * (1 - 1 / 7));
  const all7 = ['anxiety', 'depression', 'stress', 'sleep', 'relationships', 'grief', 'trauma'];
  assert.equal(credit(t('x', { top3: ['substance', 'anger', 'career'], otherAreas: all7 }), 'anxiety'), 0.5);
  assert.equal(credit(t('x', { top3: ['grief'] }), 'anxiety'), 0);
});

test('a specialist outranks an Other Areas therapist on the main concern', () => {
  const r = run(pilot(), [t('also', { top3: ['grief'], otherAreas: ['anxiety'] }), t('spec')]);
  assert.deepEqual(ids(r), ['spec', 'also']);
  assert.deepEqual(byId(r, 'spec').matched, ['specialist']);
  assert.deepEqual(byId(r, 'also').matched, ['alsoTreats']);
});

test('other concerns add up to 15 on average credit', () => {
  const p = pilot({ concerns: ['anxiety', 'sleep'] });
  const r = run(p, [t('a'), t('b', { otherAreas: ['sleep'] })]);
  assert.ok(Math.abs(byId(r, 'b').score - byId(r, 'a').score - 15 * (0.5 + 0.5 * (1 - 1 / 7))) < 1e-9);
  assert.deepEqual(byId(r, 'a').missing, ['concern:sleep']);
});

test('cultural background is "any of" heritage and faith; related = half credit', () => {
  const p = pilot({ prefs: { background: { value: ['punjabi', 'sikh'], importance: 'important' } } });
  const r = run(p, [t('sikh', { faith: ['sikh'] }), t('guj', { heritage: ['gujarati'] }), t('none')]);
  const [sikh, guj, none] = ['sikh', 'guj', 'none'].map(id => byId(r, id));
  assert.equal(sikh.score - none.score, 36);
  assert.equal(guj.score - none.score, 18);
  assert.ok(guj.matched.includes('background:related'));
  assert.deepEqual(ids(r), ['sikh', 'guj', 'none']);
});

test('related background does not satisfy a must-have', () => {
  const p = pilot({ prefs: { background: { value: ['punjabi'], importance: 'must' } } });
  const r = run(p, [t('guj', { heritage: ['gujarati'] })]);
  assert.deepEqual(r.cards[0].mustMissed, ['background']);
});

test('importance: nice ×1, important ×3; missing importance counts as important', () => {
  const diff = imp => {
    const r = run(pilot({ prefs: { gender: { value: 'female', importance: imp } } }), [t('f', { gender: 'female' }), t('m')]);
    return byId(r, 'f').score - byId(r, 'm').score;
  };
  assert.equal(diff('nice'), 12);
  assert.equal(diff('important'), 36);
  assert.equal(diff(undefined), 36);
});

test('language and in-person area are soft preferences', () => {
  const p = pilot({ prefs: { language: { value: 'pa', importance: 'nice' }, inPerson: { value: 'GTA', importance: 'nice' } } });
  const r = run(p, [t('both', { languages: ['en', 'pa'], formats: ['video', 'inPerson'], inPersonRegion: 'GTA' }), t('none')]);
  assert.equal(byId(r, 'both').score - byId(r, 'none').score, 14);
});

test('years practising capped at 20', () => {
  const r = run(pilot(), [t('y20', { yearsPractising: 20 }), t('y35', { yearsPractising: 35 })]);
  assert.equal(byId(r, 'y20').score, byId(r, 'y35').score);
});

test('tiers: Strong, Partial, Possible', () => {
  const p = pilot({ prefs: {
    gender: { value: 'female', importance: 'must' },
    language: { value: 'pa', importance: 'nice' },
    background: { value: ['sikh'], importance: 'nice' },
  } });
  const r = run(p, [
    t('strong', { gender: 'female', languages: ['pa'] }), // 2 of 3 met, no must missed
    t('weak', { gender: 'female' }), // 1 of 3 met
    t('possible', { top3: ['grief'], otherAreas: ['anxiety'] }), // not a specialist, misses must
  ]);
  assert.equal(byId(r, 'strong').tier, 'strong');
  assert.equal(byId(r, 'weak').tier, 'partial');
  assert.equal(byId(r, 'possible').tier, 'possible');
});

test('first-pilot lift is +4 on rank, not score', () => {
  const r = run(pilot(), [t('new', { atheraPilotsEver: 0 }), t('old')]);
  assert.equal(byId(r, 'new').rank - byId(r, 'old').rank, 4);
  assert.equal(byId(r, 'new').score, byId(r, 'old').score);
});

test('rotation is 0–3, stable per session, different across sessions', () => {
  const b = bench(10);
  const a1 = match(pilot({ seed: 'a' }), b, { today: TODAY });
  const a2 = match(pilot({ seed: 'a' }), b, { today: TODAY });
  const z = match(pilot({ seed: 'z' }), b, { today: TODAY });
  assert.deepEqual(ids(a1), ids(a2));
  assert.notDeepEqual([...a1.cards, ...a1.more].map(c => c.id), [...z.cards, ...z.more].map(c => c.id));
  for (const c of a1.cards) assert.ok(c.rank - c.score >= 0 && c.rank - c.score < 3);
});

test('3 cards shown, up to 10 more on "see more"', () => {
  const r = run(pilot(), bench(15));
  assert.deepEqual([r.cards.length, r.more.length, r.total], [3, 7, 15]);
});

test('count = specialists who meet every must-have so far', () => {
  const b = [...bench(6, 2), t('also', { top3: ['grief'], otherAreas: ['anxiety'], gender: 'female' })];
  assert.equal(run(pilot(), b).count, 6);
  assert.equal(run(pilot({ prefs: { gender: { value: 'female', importance: 'must' } } }), b).count, 2);
  assert.equal(run(pilot({ prefs: { gender: { value: 'female', importance: 'important' } } }), b).count, 6);
});

test('fee toggle filters cards but never empties the list', () => {
  const b = [t('cheap', { fee: 120 }), t('dear', { fee: 220 })];
  assert.deepEqual(ids(run(pilot({ maxFee: 150 }), b)), ['cheap']);
  const r = run(pilot({ maxFee: 100 }), b);
  assert.equal(r.total, 2);
  assert.deepEqual(r.notices, [{ type: 'noneWithinBudget' }]);
});
