export const FIA_SEASON = 'https://www.fia.com/events/fia-formula-one-world-championship/season-2026/2026-fia-formula-one-world-championship';
export const FIA_DOCUMENTS = 'https://api.fia.com/documents/championships/fia-formula-one-world-championship-14/season/season-2026-2072';
export const F1_RESULTS = 'https://www.formula1.com/en/results/2026/races';
export const FIA_PDF = 'https://www.fia.com/system/files/decision-document/';
export const FIA_GRID_RULE = {
  threshold: 15,
  url: 'https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_b_sporting_-_iss_09_-_2026-10-01.pdf#page=25',
};

const calendar = [
  ['호주', '멜버른', 'Australia', 'MEL', '03.06', '03.08', 'australian-grand-prix', 'australia'],
  ['중국', '상하이', 'China', 'CHN', '03.13', '03.15', 'chinese-grand-prix', 'china', true],
  ['일본', '스즈카', 'Japan', 'JPN', '03.27', '03.29', 'japanese-grand-prix', 'japan'],
  ['마이애미', '마이애미', 'Miami', 'MIA', '05.01', '05.03', 'miami-grand-prix', 'miami', true],
  ['캐나다', '몬트리올', 'Canada', 'CAN', '05.22', '05.24', 'canadian-grand-prix', 'canada', true],
  ['모나코', '몬테카를로', 'Monaco', 'MON', '06.05', '06.07', 'monaco-grand-prix', 'monaco'],
  ['바르셀로나', '몬트멜로', 'Barcelona', 'BCN', '06.12', '06.14', 'barcelona-catalunya-grand-prix', 'barcelona-catalunya'],
  ['오스트리아', '슈필베르크', 'Austria', 'AUT', '06.26', '06.28', 'austrian-grand-prix', 'austria'],
  ['영국', '실버스톤', 'Great Britain', 'GBR', '07.03', '07.05', 'british-grand-prix', 'great-britain', true],
  ['벨기에', '스파', 'Belgium', 'BEL', '07.17', '07.19', 'belgian-grand-prix', 'belgium'],
  ['헝가리', '부다페스트', 'Hungary', 'HUN', '07.24', '07.26', 'hungarian-grand-prix', 'hungary'],
  ['네덜란드', '잔드보르트', 'Netherlands', 'NED', '08.21', '08.23', 'dutch-grand-prix', 'netherlands', true],
  ['이탈리아', '몬차', 'Italy', 'ITA', '09.04', '09.06', 'italian-grand-prix', 'italy'],
  ['스페인', '마드리드', 'Spain', 'ESP', '09.11', '09.13', 'spanish-grand-prix', 'spain'],
  ['아제르바이잔', '바쿠', 'Azerbaijan', 'AZE', '09.24', '09.26', 'azerbaijan-grand-prix', 'azerbaijan'],
  ['바레인', '세팡', 'Bahrain', 'SEP', '10.02', '10.04', 'bahrain-grand-prix', 'bahrain'],
  ['싱가포르', '마리나베이', 'Singapore', 'SGP', '10.09', '10.11', 'singapore-grand-prix', 'singapore', true],
  ['미국', '오스틴', 'United States', 'USA', '10.23', '10.25', 'united-states-grand-prix', 'united-states'],
  ['멕시코시티', '멕시코시티', 'Mexico City', 'MEX', '10.30', '11.01', 'mexico-city-grand-prix', 'mexico'],
  ['상파울루', '인터라고스', 'São Paulo', 'BRA', '11.06', '11.08', 'sao-paulo-grand-prix', 'brazil'],
  ['라스베이거스', '라스베이거스 스트립', 'Las Vegas', 'LVG', '11.19', '11.21', 'las-vegas-grand-prix', 'las-vegas'],
  ['카타르', '루사일', 'Qatar', 'QAT', '11.27', '11.29', 'qatar-grand-prix', 'qatar'],
  ['아부다비', '야스 마리나', 'Abu Dhabi', 'UAE', '12.04', '12.06', 'abu-dhabi-grand-prix', 'united-arab-emirates'],
];

export const rounds = calendar.map(([name, venue, english, code, start, end, fia, f1, sprint], index) => ({
  id: index + 1, name, venue, english, code, start, end, fia, f1, sprint: Boolean(sprint),
}));

export const teams = [
  { id: 'mercedes', name: '메르세데스', english: 'Mercedes', color: '#32d5bb' },
  { id: 'red-bull', name: '레드불', english: 'Red Bull', color: '#779aff' },
  { id: 'ferrari', name: '페라리', english: 'Ferrari', color: '#ff646b' },
  { id: 'mclaren', name: '맥라렌', english: 'McLaren', color: '#ffa34e' },
  { id: 'alpine', name: '알핀', english: 'Alpine', color: '#ed90cf' },
  { id: 'racing-bulls', name: '레이싱 불스', english: 'Racing Bulls', color: '#aad3ff' },
  { id: 'haas', name: '하스', english: 'Haas', color: '#e1e5ec' },
  { id: 'williams', name: '윌리엄스', english: 'Williams', color: '#28aaf0' },
  { id: 'audi', name: '아우디', english: 'Audi', color: '#e08877' },
  { id: 'aston-martin', name: '애스턴 마틴', english: 'Aston Martin', color: '#60ae8d' },
  { id: 'cadillac', name: '캐딜락', english: 'Cadillac', color: '#bdb2a5' },
];

export const teamById = Object.fromEntries(teams.map(team => [team.id, team]));
export const compounds = {
  SOFT: { label: '소프트', mark: 'S', color: '#ff6669' },
  MEDIUM: { label: '미디엄', mark: 'M', color: '#f6d35c' },
  HARD: { label: '하드', mark: 'H', color: '#e6ecf0' },
  INTERMEDIATE: { label: '인터미디엇', mark: 'I', color: '#52d992' },
  WET: { label: '웨트', mark: 'W', color: '#69a7ff' },
};

export function teamId(value) {
  const name = value.toLowerCase();
  return [...teams].sort((first, second) => second.english.length - first.english.length)
    .find(team => name.includes(team.english.toLowerCase()))?.id ?? null;
}

export function roundLabel(id) {
  return `R${String(id).padStart(2, '0')}`;
}

export function f1Event(round) {
  const ids = [1279, 1280, 1281, 1284, 1285, 1286, 1287, 1288, 1289, 1290, 1291, 1292, 1293, 1294, 1295, 1308, 1296, 1297, 1298, 1299, 1300, 1301, 1302];
  const slug = round.f1 === 'united-arab-emirates' ? 'abu-dhabi' : round.f1;
  return `${F1_RESULTS}/${ids[round.id - 1]}/${slug}`;
}

export function lapSeconds(time) {
  if (typeof time === 'number') return Number.isFinite(time) && time > 0 ? time : null;
  const match = /^(\d+):(\d{2}\.\d{3})$/.exec(String(time).trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
