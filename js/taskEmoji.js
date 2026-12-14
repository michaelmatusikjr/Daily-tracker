// A task's picture: the emoji the person chose, else one picked from words in the title (first match wins), else none.
const WORDS = [
  ['dentist|teeth|tooth|floss|orthodont', '🦷'], ['doctor|dr\\.|clinic|checkup|check-up|physical|appointment|appt', '🩺'],
  ['meds|medicine|pill|prescription|pharmacy|vitamin', '💊'], ['vet', '🐾'], ['haircut|hair cut|barber|salon', '💇'],
  ['standup|stand-up|meeting|1:1|one on one|sync|interview', '👥'], ['call|phone|ring', '📞'],
  ['text|message|reply', '💬'], ['email|e-mail|inbox', '✉️'], ['mail|post office|stamp', '📬'],
  ['package|parcel|return|ship', '📦'], ['grocer|groceries|costco|walmart|target|kroger|aldi|h-e-b|heb', '🛒'],
  ['shop|buy|order|amazon', '🛍️'], ['pay|bill|invoice|rent|mortgage', '💳'], ['bank|deposit', '🏦'],
  ['budget|money|save|savings', '💰'], ['tax|taxes|receipt|expense', '🧾'],
  ['laundry|wash clothes|fold', '🧺'], ['dishes|dishwasher', '🍽️'], ['vacuum|clean|tidy|dust|mop|sweep', '🧹'],
  ['trash|garbage|recycl|bins?\\b', '🗑️'], ['mow|lawn|yard|weed|garden', '🌱'], ['plant|water the', '🪴'],
  ['fix|repair|install|assemble|filter', '🔧'], ['paint', '🎨'],
  ['cook|dinner|lunch|breakfast|meal|recipe|bake', '🍳'], ['coffee', '☕'],
  ['dog|walk the dog|puppy', '🐕'], ['cat\\b|litter', '🐈'], ['feed', '🥣'],
  ['gym|workout|lift|weights', '🏋️'], ['run\\b|running|jog', '🏃'], ['walk', '🚶'], ['bike|cycle|ride', '🚴'],
  ['swim', '🏊'], ['yoga|stretch|meditat', '🧘'], ['sleep|nap|bed\\b|bedtime', '😴'],
  ['shower|bath', '🚿'], ['baseball|softball', '⚾'], ['soccer', '⚽'], ['basketball', '🏀'], ['football', '🏈'],
  ['practice|lesson|class', '🎓'], ['piano|keyboard', '🎹'], ['guitar', '🎸'], ['music|song|sing', '🎵'],
  ['read|book|chapter|library', '📚'], ['study|homework|school|exam|test\\b|quiz', '📝'],
  ['write|journal|essay|blog', '✍️'], ['pray|church|bible|devotion|sermon', '🙏'],
  ['code|deploy|release|bug|app\\b|website|computer|laptop|update', '💻'], ['review|edit|proofread', '🔎'],
  ['plan|schedule|calendar|agenda', '🗓️'], ['present|slides|deck|report', '📊'],
  ['car|oil change|tire|tyre|mechanic|registration|inspection', '🚗'], ['gas|fuel', '⛽'],
  ['flight|airport|travel|trip|hotel|pack', '✈️'], ['birthday|party', '🎂'], ['gift|present for', '🎁'],
  ['photo|picture', '📷'], ['movie|film|show', '🎬'], ['kid|kids|pick up|pickup|drop off|dropoff|carpool', '🚸'],
];
const RES = WORDS.map(([w, e]) => [new RegExp(`(^|[^a-z])(${w})`, 'i'), e]);

export function autoEmoji(title) {
  const s = String(title || '');
  for (const [re, e] of RES) if (re.test(s)) return e;
  return '';
}
export const taskEmoji = (t) => (t && typeof t.emoji === 'string' && t.emoji) || autoEmoji(t?.title);
