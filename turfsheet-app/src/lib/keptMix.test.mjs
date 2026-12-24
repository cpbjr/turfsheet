/**
 * The kept-mix save decisions, as pure functions.
 * Run: node src/lib/keptMix.test.mjs
 *
 * A kept row is written only when the answer is the keep phrase, it is added to
 * an open row for the same mix rather than duplicating it, and every consume is
 * guarded so a stale screen or a second tab cannot spend the same gallons twice.
 * Nothing here can refuse a spray record: every decision is one of "do nothing"
 * or "make this one write".
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { keptKeepDecision, keptConsumeDecision, keptEditDecision } from './keptMix.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const keptRow = (overrides = {}) => ({
    id: 1,
    mix_key: 'mix:1:0.3333:lbs',
    mix_name: 'Greens Weekly',
    gallons: 70,
    kept_on: '2026-12-23',
    application_id: '4a1f0000-0000-4000-8000-000000000006',
    used_on: null,
    used_application_id: null,
    ...overrides,
});

// ---------------------------------------------------------------------------
// 8. Keep: explicit answer only, one open row per mix key
// ---------------------------------------------------------------------------

{
    // A keep with a key and no open row writes a row dated the application.
    const insert = keptKeepDecision({
        keepPhrase: true,
        gallons: 70,
        mixKey: 'mix:1:0.3333:lbs',
        mixName: 'Greens Weekly',
        applicationDate: '2026-12-23',
        applicationId: '4a1f0000-0000-4000-8000-000000000006',
        openRow: null,
    });
    assert.equal(insert.kind, 'insert');
    assert.equal(insert.row.mix_key, 'mix:1:0.3333:lbs');
    assert.equal(insert.row.mix_name, 'Greens Weekly');
    assert.equal(insert.row.gallons, 70);
    assert.equal(insert.row.kept_on, '2026-12-23');
    assert.equal(insert.row.application_id, '4a1f0000-0000-4000-8000-000000000006');

    // A mix with no saved name falls back to its key, so the row is never blank.
    const noName = keptKeepDecision({
        keepPhrase: true,
        gallons: 20,
        mixKey: 'mix:2:0.5:oz',
        mixName: '',
        applicationDate: '2026-12-23',
        applicationId: null,
        openRow: null,
    });
    assert.equal(noName.kind, 'insert');
    assert.equal(noName.row.mix_name, 'mix:2:0.5:oz');
    assert.equal(noName.row.application_id, null);

    // A blank answer writes nothing, even though the form's own note path reads
    // a blank destination as "kept". No row is invented for it.
    assert.deepEqual(
        keptKeepDecision({
            keepPhrase: false,
            gallons: 70,
            mixKey: 'mix:1:0.3333:lbs',
            mixName: 'Greens Weekly',
            applicationDate: '2026-12-23',
            applicationId: null,
            openRow: null,
        }),
        { kind: 'none' }
    );

    // Nothing to keep: zero gallons, negative gallons, no mix key at all.
    for (const gallons of [0, -5]) {
        assert.deepEqual(
            keptKeepDecision({
                keepPhrase: true,
                gallons,
                mixKey: 'mix:1:0.3333:lbs',
                mixName: 'Greens Weekly',
                applicationDate: '2026-12-23',
                applicationId: null,
                openRow: null,
            }),
            { kind: 'none' }
        );
    }
    assert.deepEqual(
        keptKeepDecision({
            keepPhrase: true,
            gallons: 70,
            mixKey: null,
            mixName: 'Greens Weekly',
            applicationDate: '2026-12-23',
            applicationId: null,
            openRow: null,
        }),
        { kind: 'none' }
    );

    // An open row for the same mix takes the gallons and keeps the older
    // kept_on, so a mix kept on Tuesday is never reported as kept today.
    const add = keptKeepDecision({
        keepPhrase: true,
        gallons: 30,
        mixKey: 'mix:1:0.3333:lbs',
        mixName: 'Greens Weekly',
        applicationDate: '2026-12-25',
        applicationId: '4a1f0000-0000-4000-8000-000000000099',
        openRow: keptRow({ gallons: 70, kept_on: '2026-12-23' }),
    });
    assert.equal(add.kind, 'add');
    assert.equal(add.id, 1);
    assert.equal(add.expectedGallons, 70);
    assert.equal(add.gallons, 100);
}

// ---------------------------------------------------------------------------
// 9. Consume: a guarded reduce or close, never a silent overwrite
// ---------------------------------------------------------------------------

{
    // All of it goes out: the row closes against this application.
    const close = keptConsumeDecision({
        keptRow: keptRow({ gallons: 70 }),
        credited: 70,
        applicationDate: '2026-12-24',
        applicationId: '4a1f0000-0000-4000-8000-000000000007',
    });
    assert.equal(close.kind, 'close');
    assert.equal(close.id, 1);
    assert.equal(close.expectedGallons, 70);
    assert.equal(close.used_on, '2026-12-24');
    assert.equal(close.used_application_id, '4a1f0000-0000-4000-8000-000000000007');

    // Part of it goes out: the row keeps the rest.
    const reduce = keptConsumeDecision({
        keptRow: keptRow({ gallons: 70 }),
        credited: 50,
        applicationDate: '2026-12-24',
        applicationId: null,
    });
    assert.equal(reduce.kind, 'reduce');
    assert.equal(reduce.expectedGallons, 70);
    assert.equal(reduce.remaining, 20);

    // Zero credited, no row, or a row already used: nothing happens.
    assert.deepEqual(
        keptConsumeDecision({
            keptRow: keptRow(),
            credited: 0,
            applicationDate: '2026-12-24',
            applicationId: null,
        }),
        { kind: 'none' }
    );
    assert.deepEqual(
        keptConsumeDecision({
            keptRow: null,
            credited: 70,
            applicationDate: '2026-12-24',
            applicationId: null,
        }),
        { kind: 'none' }
    );
    assert.deepEqual(
        keptConsumeDecision({
            keptRow: keptRow({ used_on: '2026-12-23' }),
            credited: 70,
            applicationDate: '2026-12-24',
            applicationId: null,
        }),
        { kind: 'none' }
    );

    // Credited above what the row holds closes it at zero rather than going
    // negative, and still quotes the row's own gallons as the guard.
    const over = keptConsumeDecision({
        keptRow: keptRow({ gallons: 40 }),
        credited: 70,
        applicationDate: '2026-12-24',
        applicationId: null,
    });
    assert.equal(over.kind, 'close');
    assert.equal(over.expectedGallons, 40);
}

// ---------------------------------------------------------------------------
// 10. Edit: an edited record keeps its own kept row in step
// ---------------------------------------------------------------------------

{
    const open = keptRow({ gallons: 70 });
    const update = keptEditDecision({ rows: [open], leftover: 20, applicationDate: '2026-12-23' });
    assert.equal(update.kind, 'update');
    assert.equal(update.id, 1);
    assert.equal(update.expectedGallons, 70);
    assert.equal(update.gallons, 20);

    const zero = keptEditDecision({ rows: [open], leftover: 0, applicationDate: '2026-12-23' });
    assert.equal(zero.kind, 'close');
    assert.equal(zero.used_on, '2026-12-23');

    const negative = keptEditDecision({ rows: [open], leftover: -5, applicationDate: '2026-12-23' });
    assert.equal(negative.kind, 'close');

    // Only closed rows: the mix was already spent, so the amount stands.
    const closed = keptEditDecision({
        rows: [keptRow({ used_on: '2026-12-24', used_application_id: null })],
        leftover: 20,
        applicationDate: '2026-12-23',
    });
    assert.deepEqual(closed, { kind: 'already_used' });

    // No rows at all: today's behaviour, which changes nothing.
    assert.deepEqual(keptEditDecision({ rows: [], leftover: 20, applicationDate: '2026-12-23' }), {
        kind: 'none',
    });
}

// ---------------------------------------------------------------------------
// 11. Source check: every kept update in pesticideData.ts is guarded
//
// A second consume must be impossible. The guard is the whole mechanism: the
// update only lands while the row is still open and still holds the gallons
// the screen saw, and it selects the id back so zero rows is visible.
// ---------------------------------------------------------------------------

{
    const source = readFileSync(join(HERE, 'pesticideData.ts'), 'utf8');

    const guarded = ['addToKeptMix', 'reduceKeptMix', 'closeKeptMix'];
    for (const name of guarded) {
        const start = source.indexOf(`export async function ${name}(`);
        assert.ok(start >= 0, `${name} exists in pesticideData.ts`);
        const rest = source.slice(start);
        // The statement ends at the first `;` after the chain; read to the next
        // exported declaration instead, which is generous but bounded.
        const nextExport = rest.indexOf('\nexport ', 10);
        const body = nextExport === -1 ? rest : rest.slice(0, nextExport);

        assert.ok(
            body.includes(".is('used_on', null)"),
            `${name} guards on the row still being open`
        );
        assert.ok(
            body.includes(".eq('gallons', expectedGallons)"),
            `${name} guards on the gallons the screen saw`
        );
        assert.ok(
            body.includes(".select('id')"),
            `${name} selects the id back so zero rows is visible`
        );

        // The three live in one statement: a select-after-update chain.
        const isAt = body.indexOf(".is('used_on', null)");
        const eqAt = body.indexOf(".eq('gallons', expectedGallons)");
        const selectAt = body.indexOf(".select('id')");
        assert.ok(isAt < eqAt && eqAt < selectAt, `${name} chains the guard in one statement`);
    }

    // And the read the page uses to find an open row for its mix key.
    assert.ok(source.includes("export async function fetchOpenKeptMixes("));
    assert.ok(source.includes("export async function fetchKeptMix("));
    assert.ok(source.includes("export async function fetchKeptMixesForApplication("));
    assert.ok(source.includes("export async function insertKeptMix("));
    assert.ok(source.includes(".is('used_on', null)"), 'the open-row read filters on used_on');
}

console.log('keptMix: all assertions passed');
