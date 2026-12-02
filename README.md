# artemis-matching

Chat policy and matcher for the Artemis intake. Pure JavaScript with no network calls and no identity data. The language model only turns text into `fields`. It never ranks therapists or picks the next question.

Rebuilt on 2026-11-28 from *Artemis MVP Briefer* (Nov 24) and *Athera MVP Spec v0.2*. The original code and its 24 golden cases weren't available, so the tests here are new and written against the documented rules.

```
npm test   # node test.mjs (matcher, 23 cases) && node chatTest.mjs (chat, 24 checks)
```

| File | Job |
|---|---|
| `artemisChat.js` + `chat.json` | Crisis screen on every message, records answers, next question, count line, reveal |
| `artemisMatch.js` + `config.json` | Match v2: eligibility, scoring, sort, tiers, cards, count, notices |

## How a turn works

```js
import { newSession, step } from './artemisChat.js';

let state = newSession(sessionId);            // seed fixes rotation, so order is stable on reload
const { state: next, reply } = step(state, { text, fields }, bench, { today });
// persist `next` (and log it per turn); render `reply`
```

`reply.kind` is one of:
- `crisis`: show the crisis screen. Nothing from that message was recorded.
- `waitlist`: no therapist registered in the province.
- `question`: ask `reply.question` and show `reply.countLine` and a See them now button (when `showSeeNow`).
- `shortlist`: show `reply.match.cards` (plus `more`). `reply.question` may still hold a refining question.

`reply.fitForDuty` is set when a fit-for-duty phrase was seen. Show it alongside the reply; the search carries on.

## Input: `fields` (the language model's output schema; taps send the same shape)

Every field is optional. Unknown province or concern ids are ignored.

```ts
type Importance = 'nice' | 'important' | 'must';      // missing → 'important'
type Fields = {
  province?: 'AB'|'BC'|'MB'|'NB'|'NL'|'NS'|'NT'|'NU'|'ON'|'PE'|'QC'|'SK'|'YT';
  concerns?: ConcernId[];                              // keys of config.json "concerns"
  mainConcern?: ConcernId;                             // answer to "Which one would you like to start with?"
  gender?: { value: 'female' | 'male' | null; importance?: Importance };   // null = no preference
  background?: { value: string[] | null; importance?: Importance };      // heritage and/or faith, e.g. ["punjabi","sikh"]
  language?: { value: string | null; importance?: Importance };          // ISO 639-1, e.g. "pa"
  format?: { canAttend?: ('video'|'phone'|'inPerson')[]; inPerson?: boolean; region?: string; importance?: Importance };
  maxFee?: number | null;                              // results-page fee toggle
  showMeNow?: boolean;                                 // "See them now" / "just show me"
  crisis?: boolean;                                    // model's own crisis flag; phrases in chat.json are also checked
};
```

## Therapist record (matcher input)

```ts
{ id, name, provinces: string[],          // from the licence check, never self-declared
  certified: boolean, live: boolean,
  top3: ConcernId[], otherAreas: ConcernId[],
  yearsPractising: number, gender: string, languages: string[],
  heritage?: string[], faith?: string[],  // optional; never a filter
  formats: ('video'|'phone'|'inPerson')[], inPersonRegion?: string, fee: number,
  nextConsult: string | null, nextOpening: string | null,   // ISO dates from the calendar feed
  atheraPilotsEver: number,
  freeConsult?: boolean }                 // absent = offers a free consult; false = paid sessions only
```

## Decisions made in the rebuild (check with Nav)

- **Opening without a free consult** (added 2026-12-01). Some therapists don't offer a free consult. For `freeConsult: false`, an opening is a first paid-session slot within 42 days; the consult slot no longer counts against them. Needs Nav's sign-off like the rest.
- **Years practising** is a fixed score term (5 × years/20), not importance-weighted. This follows the briefer; the spec conflicts with it.
- **Focus** for Other Areas is `1 − n / (concerns − 3)`, where `n` is the number of Other Areas ticked. One area gives about 0.93 credit; the maximum of seven gives 0.5. The spec only says "half to nearly full".
- **Tiers:** Strong follows the spec. *Partial* means a Top 3 specialist or no must-have missed. *Possible* is everything else. The spec doesn't define these two.
- **Specialist** (for the count line and Strong) means the main concern is in Top 3.
- **Fee toggle** filters cards, but if no one is within budget it shows the full list with a `noneWithinBudget` notice.
- **Placeholders:**
  - the 10 concerns and the related-background groups in `config.json`
  - crisis and fit-for-duty phrases and wording in `chat.json` (Marc and Nav to sign off)
- **`athenaPilotsEver`** from the briefer is renamed `atheraPilotsEver`.
