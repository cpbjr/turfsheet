import type { ChemicalProduct, ChemicalProductType, RateUnit } from '../types';
import type { TankHoldKind } from './tankHold';

/**
 * Every field the product form edits, as the string the input holds. Numbers
 * are strings here because a blank box is a real answer, not a zero.
 */
export interface ProductFormState {
    name: string;
    type: ChemicalProductType;
    manufacturer: string;
    epa_registration: string;
    active_ingredient: string;
    concentration_pct: string;
    analysis: string;
    rei_hours: string;
    default_rate: string;
    rate_unit: RateUnit;
    carrier_volume_gal: string;
    signal_word: string;
    warnings: string;
    max_wind_mph: string;
    min_temp_f: string;
    max_temp_f: string;
    rain_delay_hours: string;
    notes: string;
    is_active: boolean;
    tank_hold_kind: TankHoldKind;
    tank_hold_hours: string;
    tank_hold_wording: string;
    tank_hold_source_url: string;
    tank_hold_is_recommendation: boolean;
}

/**
 * Seeds the form from the product being edited, or blank for a new one. Used as a lazy
 * useState initializer rather than a syncing effect — the parent mounts this component
 * fresh per product (and keys it), so props never change under a live form.
 *
 * A NULL in the row is a blank box, never a crash. chemical_products leaves most
 * of these columns open, and the demo seed leaves carrier_volume_gal empty on the
 * products that carry a tank hold.
 */
export function initialFormState(initialData?: ChemicalProduct): ProductFormState {
    if (!initialData) {
        return {
            name: '',
            type: 'HERBICIDE',
            manufacturer: '',
            epa_registration: '',
            active_ingredient: '',
            concentration_pct: '',
            analysis: '',
            rei_hours: '',
            default_rate: '',
            rate_unit: 'oz/1000sqft',
            carrier_volume_gal: '2',
            signal_word: '',
            warnings: '',
            max_wind_mph: '',
            min_temp_f: '',
            max_temp_f: '',
            rain_delay_hours: '',
            notes: '',
            is_active: true,
            // Defaults fill the screen; the user can override. An unread hold
            // says so rather than claiming the label is fine.
            tank_hold_kind: 'not_checked',
            tank_hold_hours: '',
            tank_hold_wording: '',
            tank_hold_source_url: '',
            tank_hold_is_recommendation: false,
        };
    }
    return {
        name: initialData.name,
        type: initialData.type,
        manufacturer: initialData.manufacturer || '',
        epa_registration: initialData.epa_registration || '',
        active_ingredient: initialData.active_ingredient || '',
        concentration_pct: initialData.concentration_pct?.toString() || '',
        analysis: initialData.analysis || '',
        rei_hours: initialData.rei_hours != null ? String(initialData.rei_hours) : '',
        default_rate: initialData.default_rate?.toString() || '',
        rate_unit: initialData.rate_unit,
        // A NULL carrier volume opens as a blank box, never a crash. The demo
        // seed leaves it empty on the products that carry a tank hold, and the
        // submit path already falls back to 2.
        carrier_volume_gal:
            initialData.carrier_volume_gal != null ? String(initialData.carrier_volume_gal) : '',
        signal_word: initialData.signal_word || '',
        warnings: initialData.warnings || '',
        max_wind_mph: initialData.max_wind_mph?.toString() || '',
        min_temp_f: initialData.min_temp_f?.toString() || '',
        max_temp_f: initialData.max_temp_f?.toString() || '',
        rain_delay_hours: initialData.rain_delay_hours?.toString() || '',
        notes: initialData.notes || '',
        is_active: initialData.is_active,
        tank_hold_kind: initialData.tank_hold_kind ?? 'not_checked',
        tank_hold_hours: initialData.tank_hold_hours != null ? String(initialData.tank_hold_hours) : '',
        tank_hold_wording: initialData.tank_hold_wording || '',
        tank_hold_source_url: initialData.tank_hold_source_url || '',
        tank_hold_is_recommendation: Boolean(initialData.tank_hold_is_recommendation),
    };
}
