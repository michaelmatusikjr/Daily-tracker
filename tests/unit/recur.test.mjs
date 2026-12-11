// The app's local reminder time must match the server's (server/src/recur.js mirrors js/dates.js). Moved from t17 G1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateAt } from '../../js/dates.js';
import { localToUTC } from '../../server/src/recur.js';

const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
for (const zone of ['America/New_York', 'Europe/London']) {
  test(`G1 ${zone}: dateAt() = server localToUTC() on DST days (5-min grid); a gap time fires at the jump`, () => {
    const tz = process.env.TZ;
    process.env.TZ = zone;
    try {
      const bad = [];
      for (const k of ['2027-03-14', '2027-03-28', '2027-11-07', '2027-10-31', '2027-06-01']) for (let m = 0; m < 1440; m += 5) {
        const hm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        if (dateAt(k, hm).getTime() !== localToUTC(k, hm, zone)) bad.push(`${k} ${hm}`);
      }
      assert.deepEqual(bad, []);
      const gap = zone === 'Europe/London' ? ['2027-03-28', '01:30', '02:00'] : ['2027-03-14', '02:30', '03:00'];
      assert.equal(hhmm(dateAt(gap[0], gap[1])), gap[2]);
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });
}
