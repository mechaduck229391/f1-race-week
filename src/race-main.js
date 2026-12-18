import { createRaceWeek } from './race-week.js';

const fonts = document.querySelector('#web-fonts');
if (fonts) fonts.media = 'all';

const main = document.querySelector('main');
const navLink = document.querySelector('[data-view="race-week"]');
const countdown = document.querySelector('.global-session-countdown');

let raceWeek;
function start() {
  raceWeek = createRaceWeek(main, navLink, countdown);
  raceWeek.mount();
}

// Same retry handling as the full site: a failed board or history load restarts RACE WEEK.
main.addEventListener('click', event => {
  const button = event.target.closest('button[data-retry]');
  if (!button || button.onclick) return;
  raceWeek?.unmount();
  start();
});

start();
