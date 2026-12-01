// Shared test fixtures. Field shapes are the matcher's input contract (see README).
export const TODAY = new Date('2026-12-01T00:00:00Z');

export const therapist = (id, o = {}) => ({
  id, name: id, provinces: ['ON'], certified: true, live: true,
  top3: ['anxiety'], otherAreas: [], yearsPractising: 10,
  gender: 'male', languages: ['en'], heritage: [], faith: [],
  formats: ['video'], inPersonRegion: null, fee: 150,
  nextConsult: '2026-12-05', nextOpening: '2026-12-10', atheraPilotsEver: 1,
  ...o,
});

export const pilot = (o = {}) => ({
  seed: 's1', province: 'ON', concerns: ['anxiety'], mainConcern: 'anxiety',
  formats: null, prefs: {}, maxFee: null, ...o,
});

// n anxiety specialists in Ontario; the first `women` are female.
export const bench = (n, women = 0) =>
  Array.from({ length: n }, (_, i) => therapist(`t${String(i).padStart(2, '0')}`, { gender: i < women ? 'female' : 'male' }));
