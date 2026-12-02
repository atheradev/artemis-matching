// Match v2: ranks therapists for one pilot. Pure, no network calls.
import defaultConfig from './config.json' with { type: 'json' };

const DAY_MS = 86_400_000;
const PREFS = ['gender', 'background', 'inPerson', 'language'];

export function match(pilot, bench, { today = new Date(), config = defaultConfig } = {}) {
  const empty = { cards: [], more: [], total: 0, count: 0, notices: [] };
  if (!pilot.province) return { ...empty, count: null };

  // Rule 1: province is the only hard filter.
  const inProvince = bench.filter(t => t.certified && t.live && t.provinces.includes(pilot.province));
  if (!inProvince.length) return { ...empty, notices: [{ type: 'provinceWaitlist' }] };

  // Rule 2: eligible = lists the main concern and can attend. Nothing else removes a therapist.
  const main = pilot.mainConcern ?? pilot.concerns?.[0] ?? null;
  const others = (pilot.concerns ?? []).filter(c => c !== main);
  const eligible = inProvince.filter(t => canAttend(t, pilot) && (!main || lists(t, main)));
  if (!eligible.length) return { ...empty, notices: [{ type: 'noConcernMatch' }] };

  const rated = eligible.map(t => evaluate(t, pilot, main, others, config, +today));
  // Rule 3: must-haves missed → has an opening → rank. Specialist, then id, break exact ties.
  rated.sort((a, b) =>
    a.mustMissed.length - b.mustMissed.length ||
    b.hasOpening - a.hasOpening ||
    b.rank - a.rank ||
    b.specialist - a.specialist ||
    a.id.localeCompare(b.id));

  // Fee is a results-page toggle, never a score. It can't empty the list.
  const notices = [];
  let list = rated;
  if (pilot.maxFee != null) {
    const within = rated.filter(c => c.fee <= pilot.maxFee);
    if (within.length) list = within;
    else notices.push({ type: 'noneWithinBudget' });
  }

  // Rule 8: never empty. Explain an unmet must-have, or a full must-have match.
  const top = list[0];
  if (top.mustMissed.length) notices.push({ type: 'unmetMustHave', prefs: top.mustMissed });
  else if (!top.hasOpening) notices.push({ type: 'mustHaveFull', nextOpening: top.nextOpening });

  return {
    cards: list.slice(0, config.cardsShown),
    more: list.slice(config.cardsShown, config.cardsMax),
    total: list.length,
    // The count line counts specialists who meet every must-have so far.
    count: rated.filter(c => c.specialist && !c.mustMissed.length).length,
    notices,
  };
}

function evaluate(t, pilot, main, others, cfg, now) {
  const w = cfg.weights;
  const matched = [], missing = [], mustMissed = [];
  const specialist = !!main && t.top3.includes(main);
  let score = 0, stated = 0, met = 0;

  if (main) {
    score += w.mainConcern * credit(t, main, cfg);
    matched.push(specialist ? 'specialist' : 'alsoTreats');
  }
  if (others.length) {
    score += w.otherConcerns * others.reduce((s, c) => s + credit(t, c, cfg), 0) / others.length;
    for (const c of others) (lists(t, c) ? matched : missing).push(`concern:${c}`);
  }

  for (const key of PREFS) {
    const p = pilot.prefs?.[key];
    if (!p || p.value == null) continue; // unanswered or "no preference"
    const importance = p.importance ?? cfg.defaultImportance;
    const fit = prefFit(key, p.value, t, cfg);
    score += w[key] * cfg.importance[importance] * fit;
    stated++;
    if (fit === 1) { met++; matched.push(key); }
    else if (fit > 0) { matched.push(`${key}:related`); missing.push(key); }
    else missing.push(key);
    if (importance === 'must' && fit < 1) mustMissed.push(key);
  }

  score += w.years * Math.min(t.yearsPractising ?? 0, cfg.yearsCap) / cfg.yearsCap;

  // Rule 10: rank = score + rotation (seeded per session) + first-pilot lift.
  const rank = score
    + hash01(`${pilot.seed}:${t.id}`) * cfg.rotationMax
    + (t.atheraPilotsEver ? 0 : cfg.firstPilotLift);

  // Rule 9. ponytail: the spec only defines Strong; Partial = specialist or no must-have missed, else Possible.
  const tier = specialist && !mustMissed.length && met * 3 >= stated * 2 ? 'strong'
    : specialist || !mustMissed.length ? 'partial' : 'possible';

  // Rule 11: a free consult slot AND a first paid slot. A therapist who doesn't offer a free consult
  // (`freeConsult: false`; the default is to offer one) only needs the paid slot.
  const within = d => d != null && (Date.parse(d) - now) / DAY_MS <= cfg.openingWithinDays;
  const hasOpening = within(t.nextOpening) && (t.freeConsult === false || within(t.nextConsult));
  return {
    id: t.id, name: t.name, tier, specialist, matched, missing, mustMissed, image: t.image ?? null,
    formats: t.formats, fee: t.fee,
    nextConsult: t.nextConsult ?? null, nextOpening: t.nextOpening ?? null,
    hasOpening,
    score, rank,
  };
}

// Rule 6: Top 3 = 1.0; Other Areas = 0.5 + 0.5 × focus, where fewer areas ticked = more focus.
// Top 3 picks are hidden from Other Areas, so a therapist can tick at most (concerns − 3) there.
export function credit(t, concern, cfg = defaultConfig) {
  if (t.top3.includes(concern)) return 1;
  if (!t.otherAreas.includes(concern)) return 0;
  const n = t.otherAreas.filter(c => !t.top3.includes(c)).length;
  const maxOther = Object.keys(cfg.concerns).length - 3;
  return 0.5 + 0.5 * Math.max(0, 1 - n / maxOther);
}

function prefFit(key, value, t, cfg) {
  switch (key) {
    case 'gender': return t.gender === value ? 1 : 0;
    case 'language': return t.languages?.includes(value) ? 1 : 0;
    case 'inPerson': // value is the pilot's area, or true for "any area"
      return t.formats.includes('inPerson') && (value === true || t.inPersonRegion === value) ? 1 : 0;
    case 'background': { // Rule 7: "any of" across heritage and faith; related = half
      const want = [].concat(value);
      const have = [...(t.heritage ?? []), ...(t.faith ?? [])];
      if (want.some(v => have.includes(v))) return 1;
      const related = cfg.relatedBackgrounds.some(g => want.some(v => g.includes(v)) && have.some(h => g.includes(h)));
      return related ? 0.5 : 0;
    }
  }
}

const lists = (t, c) => t.top3.includes(c) || t.otherAreas.includes(c);
const canAttend = (t, pilot) => !pilot.formats || pilot.formats.some(f => t.formats.includes(f));

// FNV-1a: stable 0–1 value per (session, therapist), so order doesn't change on reload.
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}
