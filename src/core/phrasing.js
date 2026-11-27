// Varied wording, so repeated announcements sound less canned. Pure logic.
// With varied=false the first option is always used (predictable, for tests).
const lastPick = new Map();

export function pick(key, options, varied = true) {
  if (!varied || options.length === 1) return options[0];
  const prev = lastPick.get(key);
  let i;
  do i = Math.floor(Math.random() * options.length);
  while (i === prev); // never the same wording twice in a row
  lastPick.set(key, i);
  return options[i];
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
export const numberWord = (n) => WORDS[n] ?? String(n);
