/**
 * One tank of a saved mix against the shelf.
 * Run: node src/lib/mixStock.test.mjs
 *
 * A mix is a recipe for one full tank, so the question this module answers is
 * always "have we got enough for one tank", never "enough for the job". A line
 * that cannot be compared is never a quiet zero: it is reported as not counted
 * so nobody reads a blank as covered. A shortage outranks a not-counted line,
 * because a known gap is the more urgent fact.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { oneTankStockCheck } from './mixStock.ts';

/** A shelf row as turfsheet.inventory_on_hand returns it. */
const shelf = (productId, onHand, stockUnit = 'lbs', moveCount = 4) => ({
    product_id: productId,
    product_name: `Product ${productId}`,
    stock_unit: stockUnit,
    move_count: moveCount,
    on_hand: onHand,
});

/** A recipe line in the shape the calculator writes. */
const line = (productId, amount, unit, basis) => ({ productId, amount, unit, basis });

test('one tank of a per_tank mix covered by the shelf reads enough', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(1, 100, 'lbs', 'per_tank')],
        },
        [shelf(1, 300)]
    );

    assert.equal(result.status, 'enough');
    assert.equal(result.shortCount, 0);
    assert.equal(result.notCountedCount, 0);
    assert.equal(result.rows.length, 1);
    assert.deepEqual(
        {
            productId: result.rows[0].productId,
            needed: result.rows[0].needed,
            onHand: result.rows[0].onHand,
            shortBy: result.rows[0].shortBy,
            notCounted: result.rows[0].notCounted,
        },
        { productId: 1, needed: 100, onHand: 300, shortBy: 0, notCounted: false }
    );
});

test('a line over the shelf reads short with the gap', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(1, 400, 'lbs', 'per_tank')],
        },
        [shelf(1, 300)]
    );

    assert.equal(result.status, 'short');
    assert.equal(result.shortCount, 1);
    assert.equal(result.rows[0].shortBy, 100);
    assert.equal(result.rows[0].notCounted, false);
});

test('a product nobody has counted yet is not counted', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(9, 5, 'fl oz', 'per_tank')],
        },
        [shelf(9, 0, 'fl oz', 0)]
    );

    assert.equal(result.status, 'not_counted');
    assert.equal(result.notCountedCount, 1);
    assert.equal(result.rows[0].notCounted, true);
});

test('a line in oz against a shelf in fl oz is not counted, never coerced', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(3, 32, 'oz', 'per_tank')],
        },
        [shelf(3, 160, 'fl oz')]
    );

    assert.equal(result.status, 'not_counted');
    assert.equal(result.rows[0].notCounted, true);
    assert.equal(result.shortCount, 0);
});

test('a per-acre line with no water rate is not counted and does not throw', () => {
    let result;
    assert.doesNotThrow(() => {
        result = oneTankStockCheck(
            {
                tankGallons: 300,
                gallonsPerAcre: 0,
                products: [line(24, 2, 'fl oz', 'per_acre')],
            },
            [shelf(24, 20, 'fl oz')]
        );
    });

    assert.equal(result.status, 'not_counted');
    assert.equal(result.rows[0].productId, 24);
    assert.equal(result.rows[0].notCounted, true);
});

test('a per-acre line is scaled to the recipe tank, not the acre', () => {
    // 2 lb per acre, 300 gal tank at 40 gal per acre -> 7.5 acres -> 15 lb.
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(5, 2, 'lbs', 'per_acre')],
        },
        [shelf(5, 20)]
    );

    assert.equal(result.rows[0].needed, 15);
    assert.equal(result.rows[0].notCounted, false);
    assert.equal(result.status, 'enough');
});

test('a shortage beats a not-counted line and both are counted', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(1, 400, 'lbs', 'per_tank'), line(9, 5, 'fl oz', 'per_tank')],
        },
        [shelf(1, 300), shelf(9, 0, 'fl oz', 0)]
    );

    assert.equal(result.status, 'short');
    assert.equal(result.shortCount, 1);
    assert.equal(result.notCountedCount, 1);
    assert.equal(result.rows.length, 2);
});

test('an old-shape stored line stays listed by product id as not counted', () => {
    // {productId, rate, rateUnit} predates the unit + basis shape. It cannot be
    // read, so the line is shown by product and refused, never dropped silently.
    // stockMath states an unreadable need as 0 on a not-counted row
    // (stockMath.ts, the blank row); the screen shows Not counted, not the 0.
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [{ productId: 24, rate: '2 oz/1000', rateUnit: 'oz/1000sqft' }],
        },
        [shelf(24, 20, 'fl oz')]
    );

    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].productId, 24);
    assert.equal(result.rows[0].notCounted, true);
    assert.equal(result.rows[0].needed, 0);
    assert.equal(result.status, 'not_counted');
});

test('a mix with no products reads empty', () => {
    const none = oneTankStockCheck(
        { tankGallons: 300, gallonsPerAcre: 40, products: [] },
        [shelf(1, 300)]
    );
    assert.deepEqual(none, { status: 'empty', rows: [], shortCount: 0, notCountedCount: 0 });

    const missing = oneTankStockCheck({ tankGallons: 300, gallonsPerAcre: 40 }, [shelf(1, 300)]);
    assert.equal(missing.status, 'empty');
    assert.deepEqual(missing.rows, []);
});

test('a null tank still checks a per-tank line at its written amount', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: null,
            gallonsPerAcre: 40,
            products: [line(2, 50, 'lbs', 'per_tank')],
        },
        [shelf(2, 100)]
    );

    assert.equal(result.rows[0].needed, 50);
    assert.equal(result.rows[0].notCounted, false);
    assert.equal(result.status, 'enough');
});

test('lines come back in recipe order', () => {
    const result = oneTankStockCheck(
        {
            tankGallons: 300,
            gallonsPerAcre: 40,
            products: [line(3, 10, 'lbs', 'per_tank'), line(1, 20, 'lbs', 'per_tank'), line(2, 30, 'lbs', 'per_tank')],
        },
        [shelf(1, 100), shelf(2, 100), shelf(3, 100)]
    );

    assert.deepEqual(
        result.rows.map((row) => row.productId),
        [3, 1, 2]
    );
});
