// Types for the chat policy and matcher. Shapes are documented in README.md.
export type Importance = "nice" | "important" | "must";
export type Format = "video" | "phone" | "inPerson";
type Pref<T> = { value: T | null; importance?: Importance };

export type Fields = {
  province?: string;
  concerns?: string[];
  mainConcern?: string;
  gender?: Pref<"female" | "male"> | null;
  background?: Pref<string[]> | null;
  language?: Pref<string> | null;
  format?: { canAttend?: Format[]; inPerson?: boolean; region?: string; importance?: Importance };
  maxFee?: number | null;
  showMeNow?: boolean;
  crisis?: boolean;
};

export type Therapist = {
  id: string; name: string; provinces: string[]; certified: boolean; live: boolean;
  top3: string[]; otherAreas: string[]; yearsPractising: number; gender: string; languages: string[];
  heritage?: string[]; faith?: string[]; formats: Format[]; inPersonRegion?: string | null; fee: number; image?: string | null;
  nextConsult: string | null; nextOpening: string | null; atheraPilotsEver: number;
  /** Offers a free 15-minute consult. Absent means yes; `false` means an opening needs only a paid slot. */
  freeConsult?: boolean;
};

export type State = {
  seed: string; province: string | null; concerns: string[]; mainConcern: string | null;
  formats: Format[] | null; prefs: Record<string, { value: unknown; importance?: Importance }>;
  maxFee: number | null; revealed: boolean; questionsEnded: boolean;
};

export type Card = {
  id: string; name: string; tier: "strong" | "partial" | "possible"; specialist: boolean; image?: string | null;
  matched: string[]; missing: string[]; mustMissed: string[]; formats: Format[]; fee: number;
  nextConsult: string | null; nextOpening: string | null; hasOpening: boolean; score: number; rank: number;
};

export type Notice =
  | { type: "provinceWaitlist" } | { type: "noConcernMatch" } | { type: "noneWithinBudget" }
  | { type: "unmetMustHave"; prefs: string[] } | { type: "mustHaveFull"; nextOpening: string | null };

export type MatchResult = { cards: Card[]; more: Card[]; total: number; count: number | null; notices: Notice[] };

export type Option = { label: string; fields?: Fields; importance?: Importance; needsValue?: boolean };
export type Question = { id: string; text: string; options: Option[]; multiple: boolean; freeText: boolean };

export type Reply =
  | { kind: "crisis"; title: string; body: string; actions: { label: string; href: string }[] }
  | { kind: "waitlist"; text: string; fitForDuty: string | null }
  | {
      kind: "question" | "shortlist"; question: Question | null; countLine: string | null;
      fitForDuty: string | null; revealedBy: string | null; showSeeNow: boolean;
      match: MatchResult | { count: number | null; notices: Notice[] };
    };

type Opts = { today?: Date; chat?: unknown; config?: unknown };
export function newSession(seed: string): State;
export function step(state: State, input: { text?: string; fields?: Fields }, bench: Therapist[], opts?: Opts): { state: State; reply: Reply };
export function match(pilot: Partial<State>, bench: Therapist[], opts?: Opts): MatchResult;
export function credit(t: Therapist, concern: string, cfg?: unknown): number;
