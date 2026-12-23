const DAY_MS = 86_400_000;

/** Current campus date (YYYY-MM-DD) and time (HH:MM); the server itself may run in UTC. */
export function campusNow(timezone, now = new Date()) {
  const [date, time] = now.toLocaleString('sv-SE', { timeZone: timezone }).split(' ');
  return { date, time: time.slice(0, 5) };
}

/** Every class held in the last 7 days that has already started, newest first. */
export function recentClasses(sessions, { date, time }) {
  const today = Date.parse(date);
  const classes = [];
  for (let i = 0; i < 7; i++) {
    const day = new Date(today - i * DAY_MS);
    const classDate = day.toISOString().slice(0, 10);
    for (const s of sessions) {
      if (s.dayOfWeek === day.getUTCDay() && (i > 0 || s.startTime <= time)) classes.push({ ...s, classDate });
    }
  }
  return classes.sort((a, b) => `${b.classDate}${b.startTime}`.localeCompare(`${a.classDate}${a.startTime}`));
}
