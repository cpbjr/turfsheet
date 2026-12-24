/**
 * The mix calculator's arithmetic.
 * Run: node src/lib/mixMath.test.mjs
 *
 * A recipe is written per tank. A plan asks for more or less than one tank, so
 * every amount is scaled from the recipe tank to the loads actually mixed and
 * to the gallons actually sprayed. These tests pin the numbers on the card and
 * the refusals that keep a bad unit from printing as 0.
 */

import assert from 'node:assert/strict';
import {
    parseRecipeProduct,
    perTankAmount,
    planLoads,
    planApplication,
    buildRecordTotals,
    remainingHoles,
    gallonsFromTanks,
    acresFromGallons,
    tanksFromGallons,
    isDryRecipe,
    round2,
    describeAreaSize,
} from './mixMath.ts';

// ---------------------------------------------------------------------------
// Fixtures: the shape the live spray_mix_templates.products JSONB carries.
// ---------------------------------------------------------------------------

/** 300 gal recipe tank, 40 gal of carrier per acre. */
const recipe = (products, overrides = {}) => ({
    tankGallons: 300,
    gallonsPerAcre: 40,
    products,
    ...overrides,
});

const lbs100 = { productId: 1, amount: 100, unit: 'lbs', basis: 'per_tank' };
const lbs75 = { productId: 1, amount: 75, unit: 'lbs', basis: 'per_tank' };
const oz40PerAcre = { productId: 2, amount: 40, unit: 'oz', basis: 'per_acre' };

const ok = (result, label) => {
    assert.equal(result.ok, true, `${label}: expected ok, got ${JSON.stringify(result)}`);
    return result;
};

const fail = (result, label) => {
    assert.equal(result.ok, false, `${label}: expected a refusal, got ${JSON.stringify(result)}`);
    assert.equal(typeof result.error, 'string', `${label}: a refusal carries a message`);
    assert.ok(result.error.length > 0, `${label}: the message is not empty`);
    return result;
};

// ---------------------------------------------------------------------------
// 1. 100 lbs per 300 gal, 110 gal sprayed -> 36.67 lbs
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 110, gallonsSprayed: 110 }),
        '1'
    );
    assert.equal(plan.totals.length, 1);
    assert.equal(round2(plan.totals[0].amount), 36.67);
    assert.equal(plan.totals[0].unit, 'lbs');
}

// ---------------------------------------------------------------------------
// 2. 75 lbs per 300 gal, 110 gal sprayed -> 27.5 lbs
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({ recipe: recipe([lbs75]), gallonsMixed: 110, gallonsSprayed: 110 }),
        '2'
    );
    assert.equal(round2(plan.totals[0].amount), 27.5);
}

// ---------------------------------------------------------------------------
// 3. 100 lbs per 300 gal, two full tanks -> 200 lbs
// ---------------------------------------------------------------------------

{
    const plan = ok(planApplication({ recipe: recipe([lbs100]), tanks: 2 }), '3');
    assert.equal(plan.gallonsMixed, 600);
    assert.equal(plan.tankCount, 2);
    assert.equal(round2(plan.totals[0].amount), 200);
}

// ---------------------------------------------------------------------------
// 4. 40 oz per acre, 200 gal at 40 gal per acre -> 200 oz over 5 acres
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([oz40PerAcre]),
            gallonsMixed: 200,
            gallonsSprayed: 200,
        }),
        '4'
    );
    assert.equal(plan.acres, 5);
    assert.equal(round2(plan.totals[0].amount), 200);
    assert.equal(round2(plan.totals[0].amount), round2(40 * plan.acres));
}

// ---------------------------------------------------------------------------
// 5. 10 acres, 300 gal tank, 40 gal per acre, 100 lbs per 300 gal
//    -> loads of 300 and 100 gal, 100 + 33.33 lbs, 133.33 lbs applied
// ---------------------------------------------------------------------------

{
    const plan = ok(planApplication({ recipe: recipe([lbs100]), acres: 10 }), '5');
    assert.equal(plan.gallonsMixed, 400);
    assert.deepEqual(
        plan.loads.map((l) => [l.kind, l.gallons]),
        [
            ['full', 300],
            ['partial', 100],
        ]
    );
    assert.equal(round2(plan.loads[0].products[0].amount), 100);
    assert.equal(round2(plan.loads[1].products[0].amount), 33.33);
    assert.equal(round2(plan.totals[0].amount), 133.33);
}

// ---------------------------------------------------------------------------
// 6. 100 lbs per 300 gal run through a 175 gal tank -> 58.33 lbs a load
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 175,
            gallonsSprayed: 175,
            loadTankGallons: 175,
        }),
        '6'
    );
    assert.equal(plan.loads.length, 1);
    assert.equal(plan.loads[0].gallons, 175);
    assert.equal(round2(plan.loads[0].products[0].amount), 58.33);
    assert.equal(round2(plan.totals[0].amount), 58.33);
}

// ---------------------------------------------------------------------------
// 7. An unreadable unit is a refusal with a message, never a number
// ---------------------------------------------------------------------------

{
    const parsed = parseRecipeProduct({
        productId: 9,
        amount: 4,
        unit: 'furlongs',
        basis: 'per_tank',
    });
    assert.equal(parsed.ok, false);
    assert.match(parsed.error, /furlongs/);
    fail(planApplication({ recipe: recipe([{ productId: 9, amount: 4, unit: 'furlongs', basis: 'per_tank' }]) }), '7');
}

// ---------------------------------------------------------------------------
// 8. per_1000sqft converts through the water rate:
//    2 oz/1000 sq ft over 7.5 acres (300 gal at 40 gal/acre) -> 653.4 oz
// ---------------------------------------------------------------------------

{
    const per1000 = { productId: 3, amount: 2, unit: 'oz', basis: 'per_1000sqft' };
    const plan = ok(planApplication({ recipe: recipe([per1000]), tanks: 1 }), '8');
    assert.equal(plan.acres, 7.5);
    assert.equal(round2(plan.totals[0].amount), 653.4);
    assert.equal(round2(perTankAmount(per1000, 300, 40)), 653.4);
}

// ---------------------------------------------------------------------------
// 9. A dry granular recipe with no tank adds no water and does not invent 2
// ---------------------------------------------------------------------------

{
    const granular = { productId: 4, amount: 60, unit: 'lbs', basis: 'per_tank' };
    const dry = { tankGallons: 0, gallonsPerAcre: 0, products: [granular] };
    assert.equal(isDryRecipe(dry), true);
    assert.equal(isDryRecipe(recipe([lbs100])), false);

    const plan = ok(planApplication({ recipe: dry, tanks: 2, acres: 4 }), '9');
    assert.equal(plan.gallonsMixed, 0);
    assert.equal(plan.gallonsSprayed, 0);
    assert.equal(plan.leftover, 0);
    assert.deepEqual(plan.loads, []);
    assert.equal(round2(plan.totals[0].amount), 120);
}

// ---------------------------------------------------------------------------
// 10. Exact tank multiples leave no partial load; 1.5 tanks links 450 gal
//     and 11.25 acres
// ---------------------------------------------------------------------------

{
    const two = planLoads(600, 300);
    assert.equal(two.tankCount, 2);
    assert.equal(two.loads.length, 2);
    assert.ok(two.loads.every((l) => l.kind === 'full'));
    assert.ok(two.loads.every((l) => l.gallons === 300));

    const partial = planLoads(450, 300);
    assert.equal(partial.tankCount, 1.5);
    assert.deepEqual(
        partial.loads.map((l) => [l.kind, l.gallons]),
        [
            ['full', 300],
            ['partial', 150],
        ]
    );

    assert.equal(gallonsFromTanks(1.5, 300), 450);
    assert.equal(acresFromGallons(450, 40), 11.25);
    assert.equal(tanksFromGallons(450, 300), 1.5);
}

// ---------------------------------------------------------------------------
// 11. Recomputing with the gallons actually sprayed changes the totals
// ---------------------------------------------------------------------------

{
    const at110 = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 110, gallonsSprayed: 110 }),
        '11a'
    );
    const at150 = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 110, gallonsSprayed: 150 }),
        '11b'
    );
    assert.equal(round2(at110.totals[0].amount), 36.67);
    assert.equal(round2(at150.totals[0].amount), 50);

    // The record mapper runs the same function, so the form and the calculator
    // can never disagree.
    const recorded = ok(
        buildRecordTotals({
            recipe: recipe([lbs100]),
            gallonsMixed: 110,
            gallonsSprayed: 150,
            holes: [1, 2, 3],
            surfaces: ['fairway'],
        }),
        '11c'
    );
    assert.equal(round2(recorded.totals[0].amount), 50);
}

// ---------------------------------------------------------------------------
// 12. An unknown basis, a non-numeric amount or no product id is a refusal
// ---------------------------------------------------------------------------

{
    const basis = parseRecipeProduct({ productId: 1, amount: 5, unit: 'lbs', basis: 'per_hole' });
    assert.equal(basis.ok, false);
    assert.match(basis.error, /per_hole/);

    const amount = parseRecipeProduct({ productId: 1, amount: 'abc', unit: 'lbs', basis: 'per_tank' });
    assert.equal(amount.ok, false);
    assert.match(amount.error, /abc/);

    const noId = parseRecipeProduct({ amount: 5, unit: 'lbs', basis: 'per_tank' });
    assert.equal(noId.ok, false);

    // The old {productId, rate, rateUnit} shape cannot be read and says so.
    const oldShape = parseRecipeProduct({ productId: 1, rate: '3.0', rateUnit: 'oz/1000sqft' });
    assert.equal(oldShape.ok, false);

    // Zero is a real answer, not a rejection.
    const zero = parseRecipeProduct({ productId: 1, amount: 0, unit: 'lbs', basis: 'per_tank' });
    assert.equal(zero.ok, true);
    assert.equal(zero.amount, 0);
}

// ---------------------------------------------------------------------------
// 13. 300 gal mixed, 280 gal sprayed, 100 lbs per 300 gal
//     -> one full load of 100 lbs, 93.33 lbs applied, 20 gal left over
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 300, gallonsSprayed: 280 }),
        '13'
    );
    assert.equal(plan.loads.length, 1);
    assert.equal(plan.loads[0].kind, 'full');
    assert.equal(plan.loads[0].gallons, 300);
    assert.equal(round2(plan.loads[0].products[0].amount), 100);
    assert.equal(round2(plan.totals[0].amount), 93.33);
    assert.equal(plan.leftover, 20);
}

// ---------------------------------------------------------------------------
// 14. What is left of the planned holes after a record
// ---------------------------------------------------------------------------

{
    const all = Array.from({ length: 18 }, (_, i) => i + 1);
    assert.deepEqual(remainingHoles(all, [1, 2, 3, 4, 5]), [
        6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    ]);
    assert.deepEqual(remainingHoles([10, 1, 2], [1]), [2, 10]);
    assert.deepEqual(remainingHoles([], [1]), []);
    // A recorded hole that was never planned does not remove anything.
    assert.deepEqual(remainingHoles([1, 2], [7]), [1, 2]);
}

// ---------------------------------------------------------------------------
// Unhappy paths
// ---------------------------------------------------------------------------

{
    // A tank with no water rate cannot be scaled and must not divide by zero.
    const noRate = fail(
        planApplication({ recipe: recipe([lbs100], { gallonsPerAcre: null }), tanks: 1 }),
        'no gpa'
    );
    assert.match(noRate.error, /gallon/i);

    // A tank of zero is not a load size.
    assert.throws(() => planLoads(300, 0), /tank/i);
    assert.throws(() => planLoads(300, -10), /tank/i);

    // Holes with no acreage entered are not an error. The typed override plans.
    const noAcres = ok(
        planApplication({ recipe: recipe([lbs100]), holesAcres: 0, gallonsMixed: 300 }),
        'no acres'
    );
    assert.equal(noAcres.gallonsMixed, 300);
    assert.equal(noAcres.acres, 7.5);

    const zeroEverything = ok(planApplication({ recipe: recipe([lbs100]), holesAcres: 0 }), 'zero');
    assert.equal(zeroEverything.gallonsMixed, 0);
    assert.equal(zeroEverything.gallonsSprayed, 0);
    assert.deepEqual(zeroEverything.loads, []);

    // An empty mix is not a crash. The screen prompts for a product.
    const empty = ok(planApplication({ recipe: recipe([]), gallonsMixed: 300 }), 'empty');
    assert.deepEqual(empty.totals, []);
    assert.equal(empty.loads.length, 1);

    // Spraying more than was mixed is returned as is, flagged by the caller.
    const overspray = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 300, gallonsSprayed: 320 }),
        'overspray'
    );
    assert.equal(overspray.leftover, -20);
}

// ---------------------------------------------------------------------------
// Zero gallons is zero loads, not an error
// ---------------------------------------------------------------------------

{
    const zero = planLoads(0, 300);
    assert.equal(zero.tankCount, 0);
    assert.deepEqual(zero.loads, []);
}

// ---------------------------------------------------------------------------
// 15. The Area Size phrase the record saves. It is built from the same numbers
//     the columns store, so the text can never disagree with the row.
// ---------------------------------------------------------------------------

{
    assert.equal(
        describeAreaSize({ acres: 7, gallonsMixed: 300, gallonsSprayed: 280 }),
        '7 acres, 300 gal mixed, 280 gal sprayed, 20 gal left'
    );

    // The exact walk Oscar did: 300 gal mixed, 280 sprayed through a 40 gal per
    // acre recipe is 7 acres, not the 7.5 the form was left showing.
    const plan = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 300, gallonsSprayed: 280 }),
        '15'
    );
    assert.equal(
        describeAreaSize({
            acres: plan.acres,
            gallonsMixed: plan.gallonsMixed,
            gallonsSprayed: plan.gallonsSprayed,
        }),
        '7 acres, 300 gal mixed, 280 gal sprayed, 20 gal left'
    );
}

// ---------------------------------------------------------------------------
// 16. Spraying more than was mixed keeps the minus sign on what is left
// ---------------------------------------------------------------------------

{
    const overspray = describeAreaSize({ acres: 7.5, gallonsMixed: 280, gallonsSprayed: 300 });
    assert.equal(overspray, '7.5 acres, 280 gal mixed, 300 gal sprayed, -20 gal left');
    assert.ok(overspray.includes('-20 gal left'));
}

// ---------------------------------------------------------------------------
// 17. A blank input leaves its clause out and never prints NaN or undefined
// ---------------------------------------------------------------------------

{
    assert.equal(describeAreaSize({ acres: 7.5 }), '7.5 acres');
    assert.equal(describeAreaSize({ acres: 7.5, gallonsMixed: 300 }), '7.5 acres, 300 gal mixed');
    assert.equal(describeAreaSize({ acres: 7.5, gallonsMixed: '', gallonsSprayed: '' }), '7.5 acres');
    assert.equal(describeAreaSize({ acres: 7.5, gallonsMixed: null, gallonsSprayed: 280 }), '7.5 acres, 280 gal sprayed');
    assert.equal(describeAreaSize({ gallonsMixed: 300, gallonsSprayed: 280 }), '300 gal mixed, 280 gal sprayed, 20 gal left');
    assert.equal(describeAreaSize({}), '');

    const blanks = [
        describeAreaSize({ acres: 7.5, gallonsMixed: '', gallonsSprayed: '' }),
        describeAreaSize({ acres: null, gallonsMixed: null, gallonsSprayed: null }),
        describeAreaSize({ acres: 'abc', gallonsMixed: 'xyz', gallonsSprayed: 'nope' }),
    ];
    for (const phrase of blanks) {
        assert.ok(!phrase.includes('NaN'), `no NaN in "${phrase}"`);
        assert.ok(!phrase.includes('undefined'), `no undefined in "${phrase}"`);
        assert.ok(!phrase.includes('null'), `no null in "${phrase}"`);
    }

    // Numeric strings from a text input read the same as numbers.
    assert.equal(
        describeAreaSize({ acres: '7.5', gallonsMixed: '300', gallonsSprayed: '280' }),
        '7.5 acres, 300 gal mixed, 280 gal sprayed, 20 gal left'
    );
}

// ---------------------------------------------------------------------------
// 18. Kept mix credits the first load and nothing else
//
// A tank kept from last night is 70 gal of already-mixed product. The next
// 300 gal load puts in fresh product for the 230 gal it has to make up, and the
// totals still scale on the gallons actually sprayed.
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 300,
            gallonsSprayed: 300,
            keptGallons: 70,
        }),
        '18'
    );
    assert.equal(plan.loads.length, 1);
    assert.equal(plan.loads[0].keptGallons, 70);
    assert.equal(plan.loads[0].freshGallons, 230);
    assert.equal(round2(plan.loads[0].products[0].amount), 76.67);
    assert.equal(round2(plan.totals[0].amount), 100);
    assert.equal(plan.keptCredited, 70);
    assert.equal(plan.keptRemaining, 0);
}

// ---------------------------------------------------------------------------
// 19. The two-day trace: 300 gal mixed and 230 sprayed on day 1, then 300
//     sprayed on day 2 with 70 gal kept -> 76.67 + 100 = 176.67 lbs, the amount
//     physically mixed across 530 gal.
// ---------------------------------------------------------------------------

{
    const dayOne = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 300, gallonsSprayed: 230 }),
        '19a'
    );
    assert.equal(round2(dayOne.totals[0].amount), 76.67);
    assert.equal(dayOne.keptCredited, 0);

    const dayTwo = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 300,
            gallonsSprayed: 300,
            keptGallons: 70,
        }),
        '19b'
    );
    assert.equal(round2(dayTwo.totals[0].amount), 100);
    assert.equal(
        round2(dayOne.totals[0].amount + dayTwo.totals[0].amount),
        176.67
    );
}

// ---------------------------------------------------------------------------
// 20. Two full loads, 70 kept: the first load takes the kept gallons, the
//     second is all fresh, and the totals are still the whole two tanks.
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 600,
            gallonsSprayed: 600,
            keptGallons: 70,
        }),
        '20'
    );
    assert.equal(plan.loads.length, 2);
    assert.equal(plan.loads[0].keptGallons, 70);
    assert.equal(plan.loads[0].freshGallons, 230);
    assert.equal(plan.loads[1].keptGallons, 0);
    assert.equal(plan.loads[1].freshGallons, 300);
    assert.equal(round2(plan.loads[0].products[0].amount), 76.67);
    assert.equal(round2(plan.loads[1].products[0].amount), 100);
    assert.equal(round2(plan.totals[0].amount), 200);
}

// ---------------------------------------------------------------------------
// 21. 70 kept into a 50 gal load: the credit stops at the first load, 20 gal
//     stays kept, and the load takes no fresh product at all.
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 50,
            gallonsSprayed: 50,
            loadTankGallons: 50,
            keptGallons: 70,
        }),
        '21'
    );
    assert.equal(plan.loads.length, 1);
    assert.equal(plan.loads[0].keptGallons, 50);
    assert.equal(plan.loads[0].freshGallons, 0);
    assert.equal(plan.loads[0].products[0].amount, 0);
    assert.equal(plan.keptCredited, 50);
    assert.equal(plan.keptRemaining, 20);
    assert.equal(round2(plan.totals[0].amount), 16.67);
}

// ---------------------------------------------------------------------------
// 22. 250 kept through a 175 gal sprayer with 300 gal mixed: the first load is
//     all kept, the second is all fresh, 75 gal stays kept.
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 300,
            gallonsSprayed: 300,
            loadTankGallons: 175,
            keptGallons: 250,
        }),
        '22'
    );
    assert.equal(plan.loads.length, 2);
    assert.equal(plan.loads[0].gallons, 175);
    assert.equal(plan.loads[0].keptGallons, 175);
    assert.equal(plan.loads[0].freshGallons, 0);
    assert.equal(plan.loads[0].products[0].amount, 0);
    assert.equal(plan.loads[1].gallons, 125);
    assert.equal(plan.loads[1].freshGallons, 125);
    assert.equal(round2(plan.loads[1].products[0].amount), 41.67);
    assert.equal(plan.keptCredited, 175);
    assert.equal(plan.keptRemaining, 75);
    assert.equal(round2(plan.totals[0].amount), 100);
}

// ---------------------------------------------------------------------------
// 23. No kept gallons: nothing changes, and the loads say so explicitly
// ---------------------------------------------------------------------------

{
    const plan = ok(
        planApplication({ recipe: recipe([lbs100]), gallonsMixed: 300, gallonsSprayed: 280 }),
        '23'
    );
    assert.equal(plan.loads[0].keptGallons, 0);
    assert.equal(plan.loads[0].freshGallons, 300);
    assert.equal(plan.keptCredited, 0);
    assert.equal(plan.keptRemaining, 0);

    // A kept figure above the first load never makes fresh gallons negative.
    const zeroLoad = ok(
        planApplication({
            recipe: recipe([lbs100]),
            gallonsMixed: 300,
            gallonsSprayed: 300,
            keptGallons: 400,
        }),
        '23b'
    );
    assert.equal(zeroLoad.loads[0].freshGallons, 0);
    assert.equal(round2(zeroLoad.loads[0].products[0].amount), 0);
    assert.equal(zeroLoad.keptCredited, 300);

    // A dry mix has no gallons to credit and no kept mix.
    const dry = ok(
        planApplication({
            recipe: { tankGallons: 0, gallonsPerAcre: 0, products: [{ productId: 4, amount: 60, unit: 'lbs', basis: 'per_tank' }] },
            tanks: 2,
            keptGallons: 70,
        }),
        '23c'
    );
    assert.equal(dry.keptCredited, 0);
    assert.equal(dry.keptRemaining, 0);
    assert.deepEqual(dry.loads, []);
}

console.log('mixMath: all assertions passed');
