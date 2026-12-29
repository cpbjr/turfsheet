/**
 * The Mixes tab editor: reading a saved mix in, building the row it writes, and
 * saying what stops a save.
 * Run: node src/lib/mixEditor.test.mjs
 *
 * The payload deliberately sets carrier_rate and area_sqft to null: both
 * columns are leftovers, and carrier_rate carries a column default of 2.0 that
 * would otherwise land on every new row. Copy never touches the source row, and
 * an unreadable stored line is counted out loud rather than shown as zero.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    blankMixDraft,
    draftFromTemplate,
    buildMixPayload,
    mixEditorErrors,
    MIX_LINE_UNITS,
    MIX_LINE_BASES,
} from './mixEditor.ts';

const template = () => ({
    id: 7,
    name: 'Fairway fertility',
    description: 'Fertility plus a surfactant.',
    tank_size_gal: 300,
    gallons_per_acre: 40,
    products: [
        { productId: 5, amount: 100, unit: 'lbs', basis: 'per_tank' },
        { productId: 24, amount: 2, unit: 'fl oz', basis: 'per_acre' },
    ],
});

const validDraft = () => ({
    id: null,
    name: 'Greens weekly',
    description: '',
    tankGallons: '300',
    gallonsPerAcre: '40',
    lines: [{ productId: '24', amount: '2', unit: 'fl oz', basis: 'per_acre' }],
    unreadableCount: 0,
});

test('blankMixDraft carries the course water rate and one empty line', () => {
    const draft = blankMixDraft(40);

    assert.equal(draft.id, null);
    assert.equal(draft.name, '');
    assert.equal(draft.description, '');
    assert.equal(draft.tankGallons, '');
    assert.equal(draft.gallonsPerAcre, '40');
    assert.equal(draft.unreadableCount, 0);
    assert.equal(draft.lines.length, 1);
    assert.deepEqual(draft.lines[0], {
        productId: '',
        amount: '',
        unit: 'lbs',
        basis: 'per_tank',
    });

    assert.equal(blankMixDraft(null).gallonsPerAcre, '');
    assert.equal(blankMixDraft(0).gallonsPerAcre, '');
});

test('the unit and basis lists are the ones the calculator uses', () => {
    assert.deepEqual([...MIX_LINE_UNITS], ['lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz']);
    assert.deepEqual([...MIX_LINE_BASES], ['per_tank', 'per_acre', 'per_1000sqft']);
});

test('draftFromTemplate in edit mode reads the stored row as strings', () => {
    const draft = draftFromTemplate(template(), 'edit');

    assert.equal(draft.id, 7);
    assert.equal(draft.name, 'Fairway fertility');
    assert.equal(draft.description, 'Fertility plus a surfactant.');
    assert.equal(draft.tankGallons, '300');
    assert.equal(draft.gallonsPerAcre, '40');
    assert.equal(draft.unreadableCount, 0);
    assert.deepEqual(draft.lines, [
        { productId: '5', amount: '100', unit: 'lbs', basis: 'per_tank' },
        { productId: '24', amount: '2', unit: 'fl oz', basis: 'per_acre' },
    ]);
});

test('a zero tank reads as 0, a null one as blank', () => {
    const dry = draftFromTemplate(
        { ...template(), tank_size_gal: 0, gallons_per_acre: null },
        'edit'
    );
    assert.equal(dry.tankGallons, '0');
    assert.equal(dry.gallonsPerAcre, '');
});

test('draftFromTemplate in copy mode names the copy and leaves the source alone', () => {
    const source = template();
    const before = JSON.parse(JSON.stringify(source));

    const draft = draftFromTemplate(source, 'copy');

    assert.equal(draft.id, null);
    assert.equal(draft.name, 'Fairway fertility (copy)');
    assert.deepEqual(draft.lines, [
        { productId: '5', amount: '100', unit: 'lbs', basis: 'per_tank' },
        { productId: '24', amount: '2', unit: 'fl oz', basis: 'per_acre' },
    ]);
    assert.deepEqual(source, before, 'copying must not write to the source row');
});

test('an unreadable stored line is left out and counted out loud', () => {
    const draft = draftFromTemplate(
        {
            ...template(),
            products: [
                { productId: 5, amount: 100, unit: 'lbs', basis: 'per_tank' },
                { productId: 9, rate: '2 oz/1000', rateUnit: 'oz/1000sqft' },
            ],
        },
        'edit'
    );

    assert.equal(draft.lines.length, 1);
    assert.equal(draft.unreadableCount, 1);

    const errors = mixEditorErrors(draft);
    assert.ok(
        errors.some(
            (line) =>
                line ===
                '1 stored product line(s) could not be read and are not shown. Copy the mix and add them again if you still need them.'
        ),
        `the error names the count, got ${JSON.stringify(errors)}`
    );
});

test('buildMixPayload writes the row the tab saves', () => {
    const draft = validDraft();
    draft.name = '  Greens weekly  ';
    draft.description = '   ';
    draft.lines = [
        { productId: '24', amount: '2', unit: 'fl oz', basis: 'per_acre' },
        { productId: '5', amount: '100', unit: 'lbs', basis: 'per_tank' },
        { productId: '', amount: '', unit: 'lbs', basis: 'per_tank' },
    ];

    const payload = buildMixPayload(draft);

    assert.deepEqual(payload, {
        name: 'Greens weekly',
        description: null,
        tank_size_gal: 300,
        gallons_per_acre: 40,
        carrier_rate: null,
        area_sqft: null,
        products: [
            { productId: 24, amount: 2, unit: 'fl oz', basis: 'per_acre' },
            { productId: 5, amount: 100, unit: 'lbs', basis: 'per_tank' },
        ],
    });
    assert.ok(!('id' in payload), 'no id in the payload');
    assert.ok(!('retired_at' in payload), 'retire is its own write');
});

test('buildMixPayload leaves blank numbers null and keeps the description', () => {
    const draft = validDraft();
    draft.tankGallons = '';
    draft.gallonsPerAcre = '  ';
    draft.description = '  Keeps the dew off  ';

    const payload = buildMixPayload(draft);

    assert.equal(payload.tank_size_gal, null);
    assert.equal(payload.gallons_per_acre, null);
    assert.equal(payload.description, 'Keeps the dew off');
});

test('an empty name stops the save', () => {
    const draft = validDraft();
    draft.name = '   ';
    assert.ok(mixEditorErrors(draft).includes('A name is required.'));
});

test('a mix with no product chosen stops the save', () => {
    const draft = validDraft();
    draft.lines = [{ productId: '', amount: '', unit: 'lbs', basis: 'per_tank' }];
    assert.ok(mixEditorErrors(draft).includes('A mix needs at least one product.'));
});

test('a bad amount is refused with the line number and the reader text', () => {
    const draft = validDraft();
    draft.lines = [{ productId: '24', amount: 'abc', unit: 'fl oz', basis: 'per_acre' }];

    assert.deepEqual(mixEditorErrors(draft), [
        'Line 1: Product 24: amount "abc" is not a number of 0 or more.',
    ]);
});

test('a per-acre line with no water rate is refused on its line', () => {
    const draft = validDraft();
    draft.gallonsPerAcre = '';
    draft.lines = [{ productId: '24', amount: '2', unit: 'fl oz', basis: 'per_acre' }];

    assert.deepEqual(mixEditorErrors(draft), [
        'Line 1: A per-acre amount needs a gallons per acre rate on the recipe. Nothing was scaled.',
    ]);
});

test('a zero tank is refused', () => {
    const draft = validDraft();
    draft.tankGallons = '0';
    assert.ok(mixEditorErrors(draft).includes('Tank size must be blank or greater than 0.'));
});

test('a negative water rate is refused', () => {
    const draft = validDraft();
    draft.gallonsPerAcre = '-5';
    draft.lines = [{ productId: '24', amount: '2', unit: 'fl oz', basis: 'per_tank' }];

    assert.deepEqual(mixEditorErrors(draft), ['Water rate must be blank or greater than 0.']);
});

test('a valid draft has nothing to say', () => {
    assert.deepEqual(mixEditorErrors(validDraft()), []);
});
