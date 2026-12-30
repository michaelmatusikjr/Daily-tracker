// The task form's Repeat (4.32): two rows of buttons.
const WAY = { none: ['Never'], daily: ['Daily', 'Every day'], weekdays: ['Daily', 'Weekdays'], interval: ['Daily', 'Every few days'], weekly: ['Weekly', 'On these days'], perWeek: ['Weekly', 'Times a week'], monthly: ['Monthly', /^(On the|The) \d+(st|nd|rd|th)$/], nthDay: ['Monthly', /(1st|2nd|3rd|4th) [A-Z]\w+day$/], lastDay: ['Monthly', /last [A-Z]\w+day$/i], yearly: ['Yearly'] };
const field = (p) => p.locator('.sheet-root.open .recur-field').last();
const setRepeat = async (p, type) => { for (const name of WAY[type]) await field(p).getByRole('radio', { name, exact: typeof name === 'string' }).click(); await p.waitForTimeout(150); };
const repeatOf = async (p) => (await field(p).locator('[aria-checked="true"]').allInnerTexts()).join(' > ');
module.exports = { setRepeat, repeatOf, field };
