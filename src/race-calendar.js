import { rounds as rounds2026 } from './season.js';
import { sessionSchedule2026, sessionSchedule2027 } from './calendar-sessions.js';

export const calendarSources = {
  2026: 'https://www.formula1.com/en/racing/2026',
  2027: 'https://www.formula1.com/en/racing/2027',
};

const date = (year, monthDay) => year + '-' + monthDay.replace('.', '-');

const seoulTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function calendarTime(value) {
  const { year, month, day, hour, minute } = Object.fromEntries(
    seoulTime.formatToParts(new Date(value)).map(({ type, value }) => [type, value]),
  );
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}`, iso: value };
}

export const calendarSessionNames = {
  fp1: '프랙티스 1', fp2: '프랙티스 2', fp3: '프랙티스 3',
  sq: '스프린트 퀄리파잉', sprint: '스프린트', q: '퀄리파잉', race: '레이스', test: '프리시즌 테스트',
  postTest: '포스트시즌 테스트',
};

export function calendarMonthStep(year, month, shift) {
  const target = new Date(Date.UTC(year, month - 1 + shift, 1));
  const nextYear = target.getUTCFullYear();
  return Object.hasOwn(raceCalendars, nextYear) ? { year: nextYear, month: target.getUTCMonth() + 1 } : undefined;
}

export function buildSeasonCalendar(year, events, sessionSchedule) {
  return events.map(({ id, f1, name, venue, start, end, sprint, testing, result }) => {
    const sessionsByDate = new Map();
    const sessions = (sessionSchedule[f1] ?? []).toSorted(([, a], [, b]) => a.localeCompare(b));
    for (const [type, startUtc, endUtc] of sessions) {
      const sessionStart = calendarTime(startUtc);
      const sessionEnd = endUtc ? calendarTime(endUtc) : null;
      if (!sessionsByDate.has(sessionStart.date)) sessionsByDate.set(sessionStart.date, []);
      sessionsByDate.get(sessionStart.date).push({ type, start: sessionStart, end: sessionEnd });
    }
    const days = [...sessionsByDate.keys()];
    return {
      name, venue, round: id, sprint, testing, result, sessionsByDate,
      start: days[0] ?? date(year, start), end: days.at(-1) ?? date(year, end),
    };
  });
}

const rounds2027 = [
  ['bahrain', '바레인', '사키르', '03.12', '03.14', true],
  ['saudi-arabia', '사우디아라비아', '제다', '03.19', '03.21'],
  ['australia', '호주', '멜버른', '04.02', '04.04', true],
  ['japan', '일본', '스즈카', '04.09', '04.11', true],
  ['china', '중국', '상하이', '04.16', '04.18'],
  ['miami', '마이애미', '마이애미', '04.30', '05.02'],
  ['canada', '캐나다', '몬트리올', '05.21', '05.23', true],
  ['monaco', '모나코', '몬테카를로', '06.04', '06.06', true],
  ['portugal', '포르투갈', '포르티망', '06.18', '06.20'],
  ['great-britain', '영국', '실버스톤', '07.02', '07.04', true],
  ['austria', '오스트리아', '슈필베르크', '07.09', '07.11'],
  ['belgium', '벨기에', '스파', '07.23', '07.25'],
  ['hungary', '헝가리', '부다페스트', '07.30', '08.01'],
  ['italy', '이탈리아', '몬차', '09.03', '09.05', true],
  ['spain', '스페인', '마드리드', '09.10', '09.12'],
  ['azerbaijan', '아제르바이잔', '바쿠', '09.24', '09.26'],
  ['turkey', '튀르키예', '이스탄불', '10.01', '10.03'],
  ['singapore', '싱가포르', '마리나베이', '10.08', '10.10'],
  ['united-states', '미국', '오스틴', '10.22', '10.24'],
  ['mexico', '멕시코시티', '멕시코시티', '10.29', '10.31'],
  ['brazil', '상파울루', '인터라고스', '11.05', '11.07', true],
  ['las-vegas', '라스베이거스', '라스베이거스 스트립', '11.18', '11.20'],
  ['qatar', '카타르', '루사일', '12.03', '12.05', true],
  ['united-arab-emirates', '아부다비', '야스 마리나', '12.10', '12.12', true],
].map(([f1, name, venue, start, end, sprint = false], index) => ({
  id: index + 1, f1, name, venue, start, end, sprint,
}));

export const raceCalendars = {
  2026: buildSeasonCalendar(2026, [
    { f1: 'pre-season-testing-1', name: '바레인 테스트 1', venue: '사키르', start: '02.11', end: '02.13', testing: '프리시즌 테스트' },
    { f1: 'pre-season-testing-2', name: '바레인 테스트 2', venue: '사키르', start: '02.18', end: '02.20', testing: '프리시즌 테스트' },
    ...rounds2026,
    {
      f1: 'abu-dhabi-post-season-test', name: '아부다비 포스트시즌 테스트', venue: '야스 마리나',
      start: '12.08', end: '12.08', testing: '포스트시즌 테스트',
      result: {
        summary: 'FASTEST LAP · 이삭 하자르 1:24.870',
        url: 'https://www.formula1.com/en/latest/article/hadjar-fastest-for-red-bull-as-f1-season-concludes-with-abu-dhabi-test.6fp3zS6IW1BTDPc4oakenw',
      },
    },
  ], sessionSchedule2026),
  2027: buildSeasonCalendar(2027, [
    { f1: 'pre-season-testing', name: '바레인 테스트', venue: '사키르', start: '02.24', end: '02.27', testing: '프리시즌 테스트' },
    ...rounds2027,
  ], sessionSchedule2027),
};
