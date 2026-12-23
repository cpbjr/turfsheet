/**
 * The inventory arithmetic: unit conversion, on hand from the move ledger, and
 * the short-by check the calculator shows.
 * Run: node src/lib/stockMath.test.mjs
 *
 * On hand is never a stored running total. It is the latest shed count plus
 * every move after it. A spray dated before that count changes nothing, because
 * the count already saw it. These tests pin that rule and the unit refusals that
 * keep a weight from ever being read as a volume.
 */

import assert from 'node:assert/strict';
import {
    unitGroup,
    convertAmount,
    onHandFromMoves,
    formatOnHand,
    stockCheck,
    roleAllowed,
} from './stockMath.ts';

/** One stock_moves row, in the shape the view returns. */
const mv = (id, occurredOn, kind, amount) => ({ id, occurredOn, kind, amount });

const okConvert = (result, label) => {
    assert.equal(result.ok, true, `${label}: expected a conversion, got ${JSON.stringify(result)}`);
    return result;
};

const refused = (result, label) => {
    assert.equal(result.ok, false, `${label}: expected a refusal, got ${JSON.stringify(result)}`);
    assert.equal(typeof result.error, 'string', `${label}: a refusal carries a message`);
    assert.ok(result.error.length > 0, `${label}: the message is not empty`);
    return result;
};

// ---------------------------------------------------------------------------
// 1. Units convert inside their own group and never across
// ---------------------------------------------------------------------------

{
    assert.equal(unitGroup('lbs'), 'weight');
    assert.equal(unitGroup('oz'), 'weight');
    assert.equal(unitGroup('gal'), 'volume');
    assert.equal(unitGroup('qt'), 'volume');
    assert.equal(unitGroup('pt'), 'volume');
    assert.equal(unitGroup('fl oz'), 'volume');
    assert.equal(unitGroup('bogus'), null);
    assert.equal(unitGroup(''), null);

    assert.equal(okConvert(convertAmount(16, 'oz', 'lbs'), '16 oz -> lbs').value, 1);
    assert.equal(okConvert(convertAmount(1, 'lbs', 'oz'), '1 lb -> oz').value, 16);
    assert.equal(okConvert(convertAmount(128, 'fl oz', 'gal'), '128 fl oz -> gal').value, 1);
    assert.equal(okConvert(convertAmount(1, 'gal', 'qt'), '1 gal -> qt').value, 4);
    assert.equal(okConvert(convertAmount(1, 'gal', 'pt'), '1 gal -> pt').value, 8);
    assert.equal(okConvert(convertAmount(1, 'qt', 'pt'), '1 qt -> pt').value, 2);
    assert.equal(okConvert(convertAmount(1, 'pt', 'fl oz'), '1 pt -> fl oz').value, 16);
    // Case and padding from a text input do not change a unit.
    assert.equal(okConvert(convertAmount(16, ' OZ ', 'Lbs'), 'padded, cased').value, 1);

    // A weight is never read as a volume, in either direction.
    refused(convertAmount(1, 'lbs', 'gal'), 'lbs -> gal');
    refused(convertAmount(1, 'gal', 'lbs'), 'gal -> lbs');
    refused(convertAmount(32, 'oz', 'fl oz'), 'oz -> fl oz');
    refused(convertAmount(5, 'bogus', 'lbs'), 'unknown unit');

    // A non-number is refused rather than coerced to zero.
    refused(convertAmount(Number.NaN, 'lbs', 'oz'), 'NaN amount');
}

// ---------------------------------------------------------------------------
// 2. On hand = the latest shed count plus every move after it
// ---------------------------------------------------------------------------

{
    // No count at all: the sum of every delta, sign included.
    const noCount = onHandFromMoves([
        mv(1, '2026-12-01', 'received', 100),
        mv(2, '2026-12-02', 'sprayed', -133.33),
    ]);
    assert.equal(noCount, -33.33, 'no count sums the deltas');

    // 150 lbs minus a 133.33 lb spray leaves 16.67.
    const counted = onHandFromMoves([
        mv(1, '2026-11-01', 'received', 50),
        mv(2, '2026-12-01', 'corrected', 150),
        mv(3, '2026-12-02', 'sprayed', -133.33),
    ]);
    assert.equal(counted, 16.67, '150 minus 133.33 is 16.67');

    // The latest count replaces the earlier one, and moves before it are gone.
    const twoCounts = onHandFromMoves([
        mv(1, '2026-11-01', 'corrected', 90),
        mv(2, '2026-11-02', 'corrected', 200),
        mv(3, '2026-11-03', 'received', 50),
    ]);
    assert.equal(twoCounts, 250, 'latest count wins, then later moves add');

    // A spray dated before the latest count changes nothing: the count saw it.
    const backdated = onHandFromMoves([
        mv(1, '2026-12-01', 'corrected', 150),
        mv(2, '2026-12-09', 'sprayed', -40),
        mv(3, '2026-11-20', 'sprayed', -20),
    ]);
    assert.equal(backdated, 110, 'a backdated spray is ignored');

    // A spray on the count's own date but a later id is after it, and counts.
    const sameDate = onHandFromMoves([
        mv(5, '2026-12-01', 'corrected', 150),
        mv(6, '2026-12-01', 'sprayed', -20),
    ]);
    assert.equal(sameDate, 130, 'same date, later id counts');

    // And a spray on that date with an earlier id is before the count.
    const sameDateBefore = onHandFromMoves([
        mv(6, '2026-12-01', 'corrected', 150),
        mv(5, '2026-12-01', 'sprayed', -20),
    ]);
    assert.equal(sameDateBefore, 150, 'same date, earlier id does not count');

    // Numeric strings from Postgres read the same as numbers.
    const asText = onHandFromMoves([
        mv(1, '2026-12-01', 'corrected', '150.000'),
        mv(2, '2026-12-02', 'sprayed', '-133.330'),
    ]);
    assert.equal(asText, 16.67, 'numeric text reads as a number');

    // A negative on hand is allowed: the spray happened.
    const negative = onHandFromMoves([
        mv(1, '2026-12-01', 'received', 10),
        mv(2, '2026-12-02', 'sprayed', -25),
    ]);
    assert.equal(negative, -15, 'a negative on hand is allowed');

    // No moves at all is zero, not NaN.
    assert.equal(onHandFromMoves([]), 0, 'no moves is zero');
}

// ---------------------------------------------------------------------------
// 3. Weight with the packages beside it
// ---------------------------------------------------------------------------

{
    assert.equal(formatOnHand(150, 50, 'bag'), '150 lbs (3 bags)');
    assert.equal(formatOnHand(150, null, 'bag'), '150 lbs');
    assert.equal(formatOnHand(150, undefined, 'bag'), '150 lbs');
    assert.equal(formatOnHand(96, 32, 'jug', 'fl oz'), '96 fl oz (3 jugs)');
    assert.equal(formatOnHand(50, 50, 'bag'), '50 lbs (1 bag)');
    assert.equal(formatOnHand(125, 50, 'bag'), '125 lbs (2.5 bags)');
    assert.equal(formatOnHand(-15, 50, 'bag'), '-15 lbs (-0.3 bags)');
    assert.equal(formatOnHand(0, 50, 'bag'), '0 lbs');
    // A zero package size is refused rather than read as infinite packages.
    assert.equal(formatOnHand(150, 0, 'bag'), '150 lbs');
    // Trailing zeros are trimmed, never printed as 150.000 lbs.
    assert.equal(formatOnHand(150.5, 50, 'bag'), '150.5 lbs (3.01 bags)');
    // A numeric column that arrives as text reads the same.
    assert.equal(formatOnHand('150.000', '50', 'bag'), '150 lbs (3 bags)');
    // Garbage is zero, never NaN on the screen.
    assert.equal(formatOnHand('not a number', 50, 'bag'), '0 lbs');
}

// ---------------------------------------------------------------------------
// 4. Short by, and the lines that cannot be counted
// ---------------------------------------------------------------------------

{
    const multiK = { productId: 7, needed: 360, unit: 'lbs' };

    const short = stockCheck([multiK], [{ productId: 7, onHand: 300, stockUnit: 'lbs' }]);
    assert.equal(short.length, 1);
    assert.deepEqual(short[0], {
        productId: 7,
        needed: 360,
        onHand: 300,
        shortBy: 60,
        notCounted: false,
    });

    const covered = stockCheck([multiK], [{ productId: 7, onHand: 360, stockUnit: 'lbs' }]);
    assert.equal(covered[0].shortBy, 0, 'needed equal to on hand is covered');
    assert.equal(covered[0].notCounted, false);

    const spare = stockCheck([multiK], [{ productId: 7, onHand: 500, stockUnit: 'lbs' }]);
    assert.equal(spare[0].shortBy, 0, 'more than enough is never negative');

    // The needed amount is converted into the product's own stock unit.
    const inOunces = stockCheck(
        [{ productId: 7, needed: 16, unit: 'oz' }],
        [{ productId: 7, onHand: 1, stockUnit: 'lbs' }]
    );
    assert.equal(inOunces[0].shortBy, 0, '16 oz against 1 lb is covered');

    // A weight need against a volume stock is not counted, never coerced.
    const mismatched = stockCheck(
        [{ productId: 9, needed: 32, unit: 'oz' }],
        [{ productId: 9, onHand: 3, stockUnit: 'fl oz' }]
    );
    assert.equal(mismatched[0].notCounted, true, 'weight against volume is not counted');
    assert.equal(mismatched[0].shortBy, 0, 'an uncountable line claims no shortage');

    // No product on the line: not counted.
    const noProduct = stockCheck([{ productId: null, needed: 10, unit: 'lbs' }], []);
    assert.equal(noProduct[0].notCounted, true);
    assert.equal(noProduct[0].productId, null);

    // No numeric total on the line: not counted.
    const noTotal = stockCheck([{ productId: 7, needed: null, unit: 'lbs' }], [
        { productId: 7, onHand: 100, stockUnit: 'lbs' },
    ]);
    assert.equal(noTotal[0].notCounted, true);
    assert.equal(noTotal[0].needed, 0);

    // A product with no moves yet has nothing to compare against.
    const noMoves = stockCheck([multiK], [{ productId: 7, onHand: 0, stockUnit: 'lbs' }], [7]);
    assert.equal(noMoves[0].notCounted, true);
    assert.equal(noMoves[0].shortBy, 0);

    // A negative on hand is reported as short by the full amount.
    const negative = stockCheck([{ productId: 7, needed: 20, unit: 'lbs' }], [
        { productId: 7, onHand: -15, stockUnit: 'lbs' },
    ]);
    assert.equal(negative[0].onHand, -15);
    assert.equal(negative[0].shortBy, 35, 'a negative on hand is short by more than the need');

    // The on-hand map is accepted as well as a list, so the page can key by id.
    const asMap = stockCheck([multiK], { 7: 300 });
    assert.equal(asMap[0].shortBy, 60);
    assert.equal(asMap[0].onHand, 300);
}

// ---------------------------------------------------------------------------
// 5. A role is in the course's list or it is not, and case does not decide it
// ---------------------------------------------------------------------------

{
    const correctors = ['Superintendent', 'Assistant Superintendent'];

    assert.equal(roleAllowed('Superintendent', correctors), true);
    assert.equal(roleAllowed('  superintendent ', correctors), true, 'case and padding ignored');
    assert.equal(roleAllowed('Applicator', correctors), false);
    // An empty role or no list at all is not a pass: fail closed.
    assert.equal(roleAllowed('', correctors), false);
    assert.equal(roleAllowed(null, correctors), false);
    assert.equal(roleAllowed('Superintendent', []), false);
    assert.equal(roleAllowed('Superintendent', null), false);
    // A blank entry in the list matches nothing rather than everything.
    assert.equal(roleAllowed('   ', ['   ']), false);
}

console.log('stockMath: all assertions passed');