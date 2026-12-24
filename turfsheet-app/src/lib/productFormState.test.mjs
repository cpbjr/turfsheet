/**
 * The Product form's starting values, kept out of the component so a product row
 * can be handed to it without a browser.
 * Run: node src/lib/productFormState.test.mjs
 *
 * chemical_products allows NULL in most of its columns: the demo seed leaves
 * carrier_volume_gal blank on the products that carry a tank hold. A blank
 * number must open as an empty field, never crash the form.
 */

import assert from 'node:assert/strict';
import { initialFormState } from './productFormState.ts';

/** A product row shaped like the one chemical_products hands over. */
const row = (overrides = {}) => ({
    id: 1,
    name: 'Vigil',
    type: 'FUNGICIDE',
    manufacturer: 'Corteva',
    epa_registration: '62719-680',
    active_ingredient: 'Prothioconazole',
    concentration_pct: 41.6,
    analysis: null,
    rei_hours: 12,
    default_rate: 0.5,
    rate_unit: 'oz/1000sqft',
    carrier_volume_gal: 2,
    signal_word: 'CAUTION',
    warnings: null,
    max_wind_mph: 15,
    min_temp_f: 50,
    max_temp_f: 85,
    rain_delay_hours: 24,
    notes: null,
    is_active: true,
    tank_hold_kind: 'overnight',
    tank_hold_hours: null,
    tank_hold_wording: 'Apply within 24 hours',
    tank_hold_source_url: null,
    tank_hold_is_recommendation: false,
    ...overrides,
});

// The repro from the demo walk: a product with no carrier volume opens as an
// empty field instead of a white screen.
{
    const state = initialFormState(row({ carrier_volume_gal: null }));
    assert.equal(state.carrier_volume_gal, '', 'blank carrier volume opens empty');
}

// No row may blank the form: every value the initializer stringifies when the
// database hands back NULL must land as an empty string.
{
    const state = initialFormState(
        row({
            carrier_volume_gal: null,
            concentration_pct: null,
            default_rate: null,
            max_wind_mph: null,
            min_temp_f: null,
            max_temp_f: null,
            rain_delay_hours: null,
            rei_hours: null,
            tank_hold_hours: null,
            tank_hold_kind: null,
        })
    );
    for (const field of [
        'carrier_volume_gal',
        'concentration_pct',
        'default_rate',
        'max_wind_mph',
        'min_temp_f',
        'max_temp_f',
        'rain_delay_hours',
        'rei_hours',
        'tank_hold_hours',
    ]) {
        assert.equal(state[field], '', `${field} opens empty when the row has NULL`);
    }
    assert.equal(state.tank_hold_kind, 'not_checked', 'an unread hold says so');
}

// A populated row still reads back as typed, so the guard is not a reset.
{
    const state = initialFormState(row({ carrier_volume_gal: 0 }));
    assert.equal(state.carrier_volume_gal, '0', 'an explicit zero stays visible');
    assert.equal(state.concentration_pct, '41.6');
    assert.equal(state.max_wind_mph, '15');
    assert.equal(state.tank_hold_kind, 'overnight');
    assert.equal(state.name, 'Vigil');
}

// A new product keeps the blank-form defaults.
{
    const state = initialFormState();
    assert.equal(state.carrier_volume_gal, '2');
    assert.equal(state.tank_hold_kind, 'not_checked');
    assert.equal(state.is_active, true);
}

console.log('productFormState: ok');
