/**
 * The tank hold rules, and the two numbers the kept-mix credit is built from.
 * Run: node src/lib/tankHold.test.mjs
 *
 * A product carries a tank hold read off its label: overnight allowed, same day
 * only, a number of hours, or not checked. A mix shows the strictest hold among
 * its products. Not checked is never the same as safe, so it never reads as a
 * green tick and never outranks a checked value.
 *
 * Nothing here blocks a record: every function returns a sentence or null, and
 * there is no refusal anywhere in this module.
 */

import assert from 'node:assert/strict';
import {
    readTankHold,
    strictestTankHold,
    describeTankHold,
    mixTankHold,
    tankHoldWarning,
    allowsOvernight,
    keepOvernightWarning,
    keptMixWarning,
    mixKeyFor,
    keptCredit,
    localDateString,
    TANK_HOLD_TONE_CLASS,
} from './tankHold.ts';

/** A product row as chemical_products hands it over. */
const row = (productId, productName, hold) => ({
    productId,
    productName,
    ...hold,
});

const plusFour = { kind: 'hours', hours: 4 };
const sameDay = { kind: 'same_day', hours: null };
const overnight = { kind: 'overnight', hours: null };
const unchecked = { kind: 'not_checked', hours: null };

// ---------------------------------------------------------------------------
// 1. The strictest value wins across a mix. An unchecked product beside a
//    looser checked value keeps the mix at Not checked.
// ---------------------------------------------------------------------------

{
    const vigRow = {
        id: 1,
        name: 'Vigil',
        tank_hold_kind: 'same_day',
        tank_hold_wording: 'Mix and apply them the same day',
    };
    const tebuRow = {
        id: 2,
        name: 'Quali-Pro Tebuconazole 3.6F',
        tank_hold_kind: 'not_checked',
    };

    // [not_checked, same_day] -> the checked strict value is the mix.
    const a = mixTankHold([
        row(1, 'Rely III', unchecked),
        row(2, 'Vigil', sameDay),
    ]);
    assert.equal(a.label, 'Same day only');
    assert.equal(a.tone, 'caution');
    assert.ok(a.detail.includes('Rely III'), 'the unchecked product is named');

    // [overnight, same_day] -> same day.
    const b = mixTankHold([
        row(1, 'DuraPhite 12', overnight),
        row(2, 'Vigil', sameDay),
    ]);
    assert.equal(b.label, 'Same day only');
    assert.equal(b.tone, 'caution');

    // [hours 12, hours 4] -> the smaller clock, not the first one listed.
    const c = mixTankHold([
        row(1, 'Multi-K GG', { kind: 'hours', hours: 12 }),
        row(2, 'Vigil', plusFour),
    ]);
    assert.equal(c.label, 'Use within 4 hours');
    assert.equal(c.tone, 'caution');

    // [hours 6, overnight] -> hours 6.
    const d = mixTankHold([
        row(1, 'Vigil', { kind: 'hours', hours: 6 }),
        row(2, 'DuraPhite 12', overnight),
    ]);
    assert.equal(d.label, 'Use within 6 hours');

    // [overnight, not_checked] -> Not checked, neutral. This is the case the
    // whole rule exists for: the checked product allows overnight, the other
    // one was never read, so the mix cannot read as safe.
    const e = mixTankHold([
        row(1, 'DuraPhite 12', overnight),
        row(2, 'Rely III', unchecked),
    ]);
    assert.equal(e.label, 'Not checked');
    assert.equal(e.tone, 'neutral');
    assert.equal(e.kind, 'not_checked');
    assert.ok(e.detail.includes('Rely III'));
    assert.ok(
        e.detail.endsWith('Not checked is not the same as safe.'),
        `the unchecked sentence is the last one: ${e.detail}`
    );

    // [same_day, not_checked] -> the stricter value is the label and caution.
    const f = mixTankHold([
        row(1, 'Vigil', sameDay),
        row(2, 'Rely III', unchecked),
    ]);
    assert.equal(f.label, 'Same day only');
    assert.equal(f.tone, 'caution');
    assert.ok(f.detail.includes('Rely III'));

    // [same_day, hours 4] -> the 4 hour clock, not same day.
    const g = mixTankHold([
        row(1, 'Vigil', sameDay),
        row(2, 'Multi-K GG', plusFour),
    ]);
    assert.equal(g.label, 'Use within 4 hours');

    // [same_day, hours 36] -> same day is stricter than a 36 hour clock.
    const h = mixTankHold([
        row(1, 'Vigil', sameDay),
        row(2, 'Multi-K GG', { kind: 'hours', hours: 36 }),
    ]);
    assert.equal(h.label, 'Same day only');
    assert.equal(h.tone, 'caution');

    // [not_checked, not_checked] -> Not checked, and both are named.
    const i = mixTankHold([
        row(1, 'Vigil', unchecked),
        row(2, 'Rely III', unchecked),
    ]);
    assert.equal(i.label, 'Not checked');
    assert.equal(i.tone, 'neutral');
    assert.equal(i.unchecked.length, 2);
    assert.ok(i.detail.includes('Not checked for: Vigil, Rely III.'));

    // The strictest function alone returns null when nothing is checked, so a
    // caller can never read a missing hold as a checked one.
    assert.equal(strictestTankHold([row(1, 'Vigil', unchecked)]), null);
    assert.equal(strictestTankHold([row(1, 'Vigil', unchecked), row(2, 'X', overnight)]).kind, 'overnight');

    // A checked read off the real product rows the calculator holds.
    const read = readTankHold(vigRow);
    assert.equal(read.kind, 'same_day');
    assert.equal(read.wording, 'Mix and apply them the same day');
    assert.equal(readTankHold(tebuRow).kind, 'not_checked');
}

// ---------------------------------------------------------------------------
// 2. An unchecked product is never shown as safe.
// ---------------------------------------------------------------------------

{
    const expected = 'Not checked is not the same as safe.';

    const fromNull = describeTankHold(null);
    assert.equal(fromNull.label, 'Not checked');
    assert.equal(fromNull.tone, 'neutral');
    assert.equal(fromNull.detail, expected);

    const fromUnchecked = describeTankHold({ kind: 'not_checked', hours: null, wording: null, sourceUrl: null, isRecommendation: false });
    assert.equal(fromUnchecked.label, 'Not checked');
    assert.equal(fromUnchecked.tone, 'neutral');
    assert.equal(fromUnchecked.detail, expected);

    // A product row with no hold columns at all (a row written before this
    // card, or a select that skipped them) reads as not checked.
    const missing = readTankHold({ id: 7, name: 'Rely III' });
    assert.equal(missing.kind, 'not_checked');
    assert.equal(missing.hours, null);
    assert.equal(missing.wording, null);
    assert.equal(missing.sourceUrl, null);
    assert.equal(missing.isRecommendation, false);
    assert.equal(describeTankHold(missing).detail, expected);

    // An unknown kind and a null kind are unknown, never safe.
    assert.equal(readTankHold({ tank_hold_kind: 'two_weeks' }).kind, 'not_checked');
    assert.equal(readTankHold({ tank_hold_kind: null }).kind, 'not_checked');
    assert.equal(readTankHold(null).kind, 'not_checked');

    // No green anywhere, and no check mark: neutral is the gray panel style.
    for (const [tone, className] of Object.entries(TANK_HOLD_TONE_CLASS)) {
        assert.equal(typeof className, 'string');
        assert.ok(className.length > 0, `${tone} carries a class`);
        assert.ok(!/green|emerald|lime|teal/i.test(className), `${tone} must have no green token: ${className}`);
        assert.ok(!/✓|✔|check/i.test(className), `${tone} must have no check mark: ${className}`);
    }
    assert.match(TANK_HOLD_TONE_CLASS.caution, /amber/);
    assert.match(TANK_HOLD_TONE_CLASS.neutral, /text-text-secondary/);

    // A checked hold's detail names the product and quotes the label.
    const vig = describeTankHold(
        readTankHold({
            tank_hold_kind: 'same_day',
            tank_hold_wording: 'Mix and apply them the same day',
            tank_hold_is_recommendation: false,
        }),
        'Vigil'
    );
    assert.equal(vig.label, 'Same day only');
    assert.equal(vig.tone, 'caution');
    assert.ok(vig.detail.includes('Vigil'));
    assert.ok(vig.detail.includes('"Mix and apply them the same day"'));

    const rec = describeTankHold(
        readTankHold({
            tank_hold_kind: 'same_day',
            tank_hold_wording: 'For best results, use spray mixture the same day it is prepared',
            tank_hold_is_recommendation: true,
        }),
        'Quali-Pro Tebuconazole 3.6F'
    );
    assert.ok(rec.detail.includes('(label recommendation)'));

    // The label for a clock and an overnight allowance.
    assert.equal(describeTankHold(readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 4 })).label, 'Use within 4 hours');
    assert.equal(describeTankHold(readTankHold({ tank_hold_kind: 'overnight' })).label, 'Overnight allowed');
    assert.equal(describeTankHold(readTankHold({ tank_hold_kind: 'overnight' })).tone, 'neutral');
}

// ---------------------------------------------------------------------------
// 3. One key per mix: concentration per gallon of mix.
// ---------------------------------------------------------------------------

{
    const products = [
        { productId: 1, amount: 100, unit: 'lbs', basis: 'per_tank' },
        { productId: 2, amount: 40, unit: 'oz', basis: 'per_acre' },
    ];

    const key = mixKeyFor(products, 300, 40);
    assert.ok(typeof key === 'string' && key.startsWith('mix:'), `key: ${key}`);
    // The same recipe twice is the same mix.
    assert.equal(mixKeyFor(products, 300, 40), key);

    // A changed amount, a changed rate or an added product is a different mix.
    assert.notEqual(mixKeyFor([{ productId: 1, amount: 75, unit: 'lbs', basis: 'per_tank' }, products[1]], 300, 40), key);
    assert.notEqual(mixKeyFor(products, 300, 30), key);
    assert.notEqual(mixKeyFor([...products, { productId: 3, amount: 2, unit: 'qt', basis: 'per_acre' }], 300, 40), key);

    // A per-acre product reads the same through a 300 gal tank and a 175 gal
    // tank: its per-gallon amount comes from the water rate, not the tank.
    const perAcreOnly = [{ productId: 2, amount: 40, unit: 'oz', basis: 'per_acre' }];
    assert.equal(mixKeyFor(perAcreOnly, 300, 40), mixKeyFor(perAcreOnly, 175, 40));

    // Order of the rows does not change the mix.
    assert.equal(mixKeyFor([...products].reverse(), 300, 40), key);

    // No products, no key. No water, no key: a dry mix has no per-gallon dose.
    assert.equal(mixKeyFor([], 300, 40), null);
    assert.equal(mixKeyFor(products, 0, 40), null);
    assert.equal(mixKeyFor(products, 300, 0), null);

    // A basis the math cannot convert, or an amount that is not a positive
    // number, gives no key at all rather than a key for a different dose.
    assert.equal(mixKeyFor([{ productId: 1, amount: 5, unit: 'lbs', basis: 'per_hole' }], 300, 40), null);
    assert.equal(mixKeyFor([{ productId: 1, amount: 0, unit: 'lbs', basis: 'per_tank' }], 300, 40), null);
    assert.equal(mixKeyFor([{ productId: 1, amount: Number.NaN, unit: 'lbs', basis: 'per_tank' }], 300, 40), null);

    // per_1000sqft converts through the water rate too.
    const per1000 = [{ productId: 3, amount: 2, unit: 'oz', basis: 'per_1000sqft' }];
    assert.notEqual(mixKeyFor(per1000, 300, 40), mixKeyFor(per1000, 300, 30));
}

// ---------------------------------------------------------------------------
// 4. The credit is capped by the first load only.
// ---------------------------------------------------------------------------

{
    assert.deepEqual(keptCredit(70, 300), { credited: 70, remaining: 0 });
    assert.deepEqual(keptCredit(70, 50), { credited: 50, remaining: 20 });
    assert.deepEqual(keptCredit(70, 0), { credited: 0, remaining: 70 });
    assert.deepEqual(keptCredit(250, 175), { credited: 175, remaining: 75 });
    assert.deepEqual(keptCredit(null, 300), { credited: 0, remaining: 0 });
    assert.deepEqual(keptCredit(undefined, 300), { credited: 0, remaining: 0 });
    assert.deepEqual(keptCredit(-5, 300), { credited: 0, remaining: 0 });
    assert.deepEqual(keptCredit(70, 70), { credited: 70, remaining: 0 });
    // Two decimals, like every other number the screen shows.
    assert.deepEqual(keptCredit(70.005, 300), { credited: Math.round((70.005 + Number.EPSILON) * 100) / 100, remaining: 0 });
}

// ---------------------------------------------------------------------------
// 5. Age against a hold, in whole days, never a timezone shift.
// ---------------------------------------------------------------------------

{
    const sameDayHold = readTankHold({ tank_hold_kind: 'same_day' });
    const overnightHold = readTankHold({ tank_hold_kind: 'overnight' });
    const sixHours = readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 6 });
    const dayAndHalf = readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 36 });
    const notChecked = readTankHold({});

    // Same day: the next day is a warning, the same date is silence.
    const sameDayNext = keptMixWarning(sameDayHold, '2026-12-23', '2026-12-24');
    assert.equal(typeof sameDayNext, 'string');
    assert.ok(sameDayNext.includes('2026-12-23'), 'the kept date is named');
    assert.ok(/still records|still saves/i.test(sameDayNext), `says it still records: ${sameDayNext}`);
    assert.equal(keptMixWarning(sameDayHold, '2026-12-23', '2026-12-23'), null);

    // Overnight: one day is allowed, two days is not.
    assert.equal(keptMixWarning(overnightHold, '2026-12-23', '2026-12-24'), null);
    const overnightTwo = keptMixWarning(overnightHold, '2026-12-23', '2026-12-25');
    assert.equal(typeof overnightTwo, 'string');

    // Hours: six hours is gone by the next morning, 36 hours is not.
    assert.equal(typeof keptMixWarning(sixHours, '2026-12-23', '2026-12-24'), 'string');
    assert.equal(keptMixWarning(dayAndHalf, '2026-12-23', '2026-12-24'), null);
    // The clock is exact: a 6 hour hold is also past on the same day + 1.
    assert.equal(keptMixWarning(sixHours, '2026-12-23', '2026-12-23'), null);

    // Nothing to compare against: no warning, and no "safe" either.
    assert.equal(keptMixWarning(notChecked, '2026-12-23', '2026-12-31'), null);
    assert.equal(keptMixWarning(null, '2026-12-23', '2026-12-31'), null);

    // A clock that crosses a month boundary counts days, not strings.
    assert.equal(typeof keptMixWarning(sixHours, '2026-12-31', '2027-01-01'), 'string');
}

// ---------------------------------------------------------------------------
// 6. Keeping the tank overnight: an allowance, a warning, never a refusal.
// ---------------------------------------------------------------------------

{
    assert.equal(allowsOvernight(readTankHold({ tank_hold_kind: 'overnight' })), true);
    assert.equal(allowsOvernight(readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 24 })), true);
    assert.equal(allowsOvernight(readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 48 })), true);
    assert.equal(allowsOvernight(readTankHold({ tank_hold_kind: 'hours', tank_hold_hours: 23 })), false);
    assert.equal(allowsOvernight(readTankHold({ tank_hold_kind: 'same_day' })), false);
    assert.equal(allowsOvernight(readTankHold({})), false);
    assert.equal(allowsOvernight(null), false);

    const wording = 'Mix and apply them the same day';
    const vigHold = row(1, 'Vigil', { kind: 'same_day', hours: null, wording, sourceUrl: null, isRecommendation: false });
    const vigMix = mixTankHold([vigHold]);

    const warning = keepOvernightWarning(vigMix, 70);
    assert.equal(typeof warning, 'string');
    assert.ok(warning.includes('70'), `names the gallons: ${warning}`);
    assert.ok(warning.includes('Same day only'), `names the hold: ${warning}`);
    assert.ok(warning.includes(wording), `names the wording: ${warning}`);
    assert.ok(/still records|still saves/i.test(warning), `says it still records: ${warning}`);

    // A four hour clock is gone overnight too.
    const fourMix = mixTankHold([row(2, 'Multi-K GG', { kind: 'hours', hours: 4 })]);
    assert.equal(typeof keepOvernightWarning(fourMix, 20), 'string');

    // Nothing to warn about: no gallons, an overnight allowance, or no hold.
    assert.equal(keepOvernightWarning(vigMix, 0), null);
    assert.equal(keepOvernightWarning(vigMix, -3), null);
    assert.equal(keepOvernightWarning(mixTankHold([row(1, 'DuraPhite 12', overnight)]), 70), null);
    assert.equal(keepOvernightWarning(mixTankHold([row(1, 'Rely III', unchecked)]), 70), null);
    assert.equal(
        keepOvernightWarning(mixTankHold([row(1, 'Multi-K GG', { kind: 'hours', hours: 48 })]), 70),
        null
    );
}

// ---------------------------------------------------------------------------
// 7. The sentence a caution mix carries, and the local calendar date
// ---------------------------------------------------------------------------

{
    // A neutral mix says nothing: an overnight allowance and an unchecked mix
    // both carry no warning, and silence is answered by the panel, not here.
    assert.equal(tankHoldWarning(mixTankHold([row(1, 'DuraPhite 12', overnight)])), null);
    assert.equal(tankHoldWarning(mixTankHold([row(1, 'Rely III', unchecked)])), null);

    const caution = tankHoldWarning(
        mixTankHold([
            row(1, 'Vigil', {
                kind: 'same_day',
                hours: null,
                wording: 'Mix and apply them the same day',
                sourceUrl: 'https://example.invalid/vigil.pdf',
                isRecommendation: false,
            }),
        ])
    );
    assert.equal(typeof caution, 'string');
    assert.ok(caution.includes('Same day only'));
    assert.ok(caution.includes('Mix and apply them the same day'));
    assert.ok(/still records|still saves/i.test(caution), `never a refusal: ${caution}`);
    assert.ok(!/cannot|must not|not allowed to record/i.test(caution));

    // The local date, not the UTC one: 5 pm Mountain is still the same day.
    assert.equal(localDateString(new Date(2026, 11, 23, 17, 0, 0)), '2026-12-23');
    assert.equal(localDateString(new Date(2026, 0, 1, 0, 5, 0)), '2026-01-01');
    assert.equal(localDateString(new Date(2026, 11, 31, 23, 59, 0)), '2026-12-31');
    assert.match(localDateString(), /^\d{4}-\d{2}-\d{2}$/);
}

console.log('tankHold: all assertions passed');
