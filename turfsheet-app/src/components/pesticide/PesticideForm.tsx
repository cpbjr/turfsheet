import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Plus, RefreshCw } from 'lucide-react';
import type {
    CalculatorRecordPayload,
    ChemicalProduct,
    EventDraft,
    LeftoverAnswer,
    PesticideApplicationDraft,
    PesticideApplicationWithProducts,
    ProductLineDraft,
    Staff,
} from '../../types';
import { getCurrentWeather } from '../../services/weather';
import { celsiusToFahrenheit, kmhToMph, whole } from '../../lib/weatherUnits';
import type { WeatherData } from '../../types/weather';
import SelectWithOther from '../ui/SelectWithOther';
import { METHOD_OPTIONS, EQUIPMENT_OPTIONS } from '../../lib/pesticideOptions';
import {
    appendLeftoverNote,
    blankProductLine,
    defaultLeftoverDestination,
    isKeepDestination,
    leftoverGallons,
    reconcileMethods,
} from '../../lib/pesticideApplication';
import { newKey } from '../../lib/clientKey';
import { describeAreaSize, planApplication, round2 } from '../../lib/mixMath';
import {
    keepOvernightWarning,
    mixTankHold,
    readTankHold,
    TANK_HOLD_TONE_CLASS,
} from '../../lib/tankHold';
import type { MixTankHold, ProductTankHold } from '../../lib/tankHold';
import { eventToDraft, fetchCourseSettings } from '../../lib/pesticideData';
import { licenseOnRecord } from '../../lib/licenseOnRecord';
import { todayInCourseTimeZone } from '../../lib/courseDate';
import { useCourseTimeZone } from '../../lib/useCourseTimeZone';
import { sameId } from '../../lib/utils';
import ProductLineFields from './ProductLineFields';

interface PesticideFormProps {
    /**
     * The draft, plus where the leftover went when the answer was a real
     * destination. A keep answer arrives as a note on the draft instead.
     */
    onSubmit: (draft: PesticideApplicationDraft, leftover?: LeftoverAnswer) => void;
    onCancel: () => void;
    staffMembers: Staff[];
    products?: ChemicalProduct[];
    /** Prefill from Spray Calculator (event + lines). */
    calculatorPrefill?: CalculatorRecordPayload | null;
    initialData?: PesticideApplicationWithProducts;
    /**
     * Where leftover mix can go, from course_settings.leftover_destinations.
     * Course data: the form never carries a list of its own. Empty hides the
     * question and never blocks the save.
     */
    leftoverDestinations?: string[];
}

function degreesToCardinal(deg: number): string {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
}

function weatherCodeToDescription(code: number): string {
    if (code === 0) return 'Clear';
    if (code <= 3) return 'Partly Cloudy';
    if (code <= 48) return 'Overcast';
    if (code <= 67) return 'Rain';
    if (code <= 82) return 'Rain Showers';
    return 'Other';
}

function blankEvent(darrylId: string, today: string): EventDraft {
    const now = new Date().toTimeString().slice(0, 5);
    return {
        application_date: today,
        application_time: now,
        area_applied: '',
        area_size: '',
        method: '',
        operator_id: '',
        applicator_license: '',
        recommended_by: darrylId,
        equipment_used: '',
        temperature: '',
        wind_speed: '',
        wind_direction: '',
        humidity: '',
        weather_conditions: '',
        worker_protection_exchange: false,
        worker_protection_requirements: '',
        wps_contact_name: '',
        wps_contact_date: today,
        wps_contact_time: now,
        supervisor_name: '',
        supervisor_license: '',
        notes: '',
        holes: [],
        surfaces: [],
        acres: '',
        gallons_mixed: '',
        gallons_sprayed: '',
        tank_count: '',
    };
}

export default function PesticideForm({
    onSubmit,
    onCancel,
    staffMembers,
    products = [],
    calculatorPrefill,
    initialData,
    leftoverDestinations = [],
}: PesticideFormProps) {
    const darrylId = staffMembers.find((s) => s.name === 'Darryl')?.id?.toString() || '';

    /** The course's day, not the browser's: a new record defaults to it. */
    const timeZone = useCourseTimeZone();
    const today = todayInCourseTimeZone(timeZone);

    /**
     * The license the database kept on this record when it was first saved
     * (card 1d). Read-only: the trigger fills these once and never rewrites
     * them, so a renewal today cannot change an old record. Null on a new
     * record, and on any record written before the card existed.
     */
    const keptLicense = initialData ? licenseOnRecord(initialData) : null;

    const [event, setEvent] = useState<EventDraft>(() => {
        if (initialData) return eventToDraft(initialData).event;
        return blankEvent(darrylId, today);
    });

    const [lines, setLines] = useState<ProductLineDraft[]>(() => {
        if (initialData) {
            const d = eventToDraft(initialData);
            return d.lines.length > 0 ? d.lines : [blankProductLine()];
        }
        return [blankProductLine()];
    });

    /** Library selection id per line key */
    const [selectedProductIds, setSelectedProductIds] = useState<Record<string, string>>(() => {
        const map: Record<string, string> = {};
        if (initialData) {
            for (const p of initialData.products ?? []) {
                const match = products.find((lib) => lib.name === p.product_name);
                // keys assigned in eventToDraft; rematch by name after first render via effect
                if (match) {
                    // filled after lines mount — see effect below
                }
            }
        }
        return map;
    });

    const [weatherLoaded, setWeatherLoaded] = useState(false);
    /**
     * Where the mix left in the tank goes. It starts on the course's own default
     * and only changes when the user picks another option, so typing a new
     * gallons sprayed figure never quietly resets the answer.
     */
    const [leftoverDestination, setLeftoverDestination] = useState<string>(() =>
        defaultLeftoverDestination(leftoverDestinations)
    );
    // The list arrives with the course row, which can land after this form
    // mounts. If the answer already chosen is not one the course offers, move to
    // the course's default: a destination that is not on the list must never be
    // the one that is sent.
    useEffect(() => {
        setLeftoverDestination((current) =>
            leftoverDestinations.length === 0 || leftoverDestinations.includes(current)
                ? current
                : defaultLeftoverDestination(leftoverDestinations)
        );
    }, [leftoverDestinations]);
    const [weatherData, setWeatherData] = useState<{
        temp_f: number;
        wind_mph: number;
        precip_chance: number;
    } | null>(null);

    // Match library products when editing
    useEffect(() => {
        if (!initialData) return;
        const map: Record<string, string> = {};
        const draft = eventToDraft(initialData);
        draft.lines.forEach((line, i) => {
            const src = initialData.products?.[i];
            const match = products.find((p) => p.name === (src?.product_name || line.product_name));
            if (match) map[line.key] = String(match.id);
        });
        // Re-seed lines so keys match the map
        setLines(draft.lines.length > 0 ? draft.lines : [blankProductLine()]);
        setSelectedProductIds(map);
    }, [initialData, products]);

    const fetchWeather = async () => {
        try {
            // The course carries the coordinates and the timezone now. With no
            // coordinates there is nothing honest to fetch, so the weather fields
            // stay empty for the user to fill in by hand.
            const course = await fetchCourseSettings();
            if (!course || course.latitude == null || course.longitude == null) {
                return;
            }
            const data: WeatherData = await getCurrentWeather(
                course.latitude,
                course.longitude,
                course.timezone
            );
            const tempF = whole(celsiusToFahrenheit(data.current.temperature_2m));
            // Open-Meteo answers km/h, and this number both fills the record's
            // wind field and drives the label wind-limit alert. Unconverted, a
            // legal 12 mph spray read 19 mph and raised a false violation.
            const windMph = whole(kmhToMph(data.current.wind_speed_10m));
            const windDir = degreesToCardinal(data.current.wind_direction_10m);
            const humidity = data.current.relative_humidity_2m;
            const desc = weatherCodeToDescription(data.current.weather_code);
            const daily = data as WeatherData & {
                daily?: { precipitation_probability_max?: number[] };
            };
            const precipChance =
                data.current.precipitation_probability ??
                daily.daily?.precipitation_probability_max?.[0] ??
                0;

            setEvent((prev) => ({
                ...prev,
                temperature: String(tempF),
                wind_speed: String(windMph),
                wind_direction: windDir,
                humidity: String(humidity),
                weather_conditions: desc,
            }));
            setWeatherData({ temp_f: tempF, wind_mph: windMph, precip_chance: precipChance });
            setWeatherLoaded(true);
        } catch (err) {
            console.warn('Weather auto-fill failed:', err);
        }
    };

    useEffect(() => {
        if (!initialData) {
            fetchWeather();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Calculator prefill
    useEffect(() => {
        if (!calculatorPrefill) return;
        const { event: eventPartial, lines: linePartials } = calculatorPrefill;
        setEvent((prev) => {
            const next = { ...prev };
            for (const [k, v] of Object.entries(eventPartial ?? {})) {
                if (v !== '' && v !== undefined) {
                    (next as Record<string, unknown>)[k] = v;
                }
            }
            return next;
        });
        if (linePartials && linePartials.length > 0) {
            const nextLines = linePartials.map((partial) => ({
                ...blankProductLine(),
                ...partial,
                key: newKey(),
            }));
            setLines(nextLines);
            const map: Record<string, string> = {};
            for (const line of nextLines) {
                const match = products.find((p) => p.name === line.product_name);
                if (match) map[line.key] = String(match.id);
            }
            setSelectedProductIds(map);
        }
    }, [calculatorPrefill, products]);

    const [totalsError, setTotalsError] = useState<string | null>(null);

    /**
     * True once the user has typed in the Area Size field. It is a ref, not
     * state: the recompute runs inside the same change event that would set a
     * state flag, and it must read the flag's current value, not last render's.
     * After this flips, their words are never overwritten.
     */
    const areaSizeTyped = useRef(false);

    /**
     * Changing the gallons actually sprayed recomputes every line's total with
     * the same function the calculator used, so the record can never disagree
     * with the mix sheet. A recipe the math cannot read says so and leaves the
     * lines alone.
     */
    const recomputeTotals = (gallonsMixed: string, gallonsSprayed: string) => {
        const mix = calculatorPrefill?.mix;
        if (!mix) return;
        const plan = planApplication({
            recipe: {
                tankGallons: mix.tankGallons,
                gallonsPerAcre: mix.gallonsPerAcre,
                products: mix.products,
            },
            gallonsMixed: gallonsMixed.trim() === '' ? null : Number(gallonsMixed),
            gallonsSprayed: gallonsSprayed.trim() === '' ? null : Number(gallonsSprayed),
        });
        if (!plan.ok) {
            setTotalsError(plan.error);
            return;
        }
        setTotalsError(null);
        setLines((prev) =>
            prev.map((line) => {
                if (line.product_id == null) return line;
                const total = plan.totals.find((t) => t.productId === line.product_id);
                if (!total) return line;
                return {
                    ...line,
                    total_used: String(round2(total.amount)),
                    total_used_unit: total.unit,
                    total_amount_used: `${round2(total.amount).toFixed(2)} ${total.unit}`,
                };
            })
        );
        setEvent((prev) => ({
            ...prev,
            acres: String(round2(plan.acres)),
            tank_count: String(plan.tankCount),
            // The Area Size text describes these same numbers, so it now follows
            // them: it used to keep saying 300 gal sprayed after the field said
            // 280, and that stale sentence was saved to the record. A phrase the
            // user typed is theirs and is left alone.
            area_size: areaSizeTyped.current
                ? prev.area_size
                : describeAreaSize({
                      acres: plan.acres,
                      gallonsMixed: plan.gallonsMixed,
                      gallonsSprayed: plan.gallonsSprayed,
                  }),
        }));
    };

    const updateLine = (key: string, patch: Partial<ProductLineDraft>) => {
        setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    };

    const handleProductSelect = (key: string, productId: string) => {
        setSelectedProductIds((prev) => ({ ...prev, [key]: productId }));
        if (!productId) return;
        const product = products.find((p) => String(p.id) === productId);
        if (!product) return;

        const method = product.carrier_volume_gal === 0 ? 'granular' : 'spray';
        updateLine(key, {
            product_name: product.name,
            epa_registration_number: product.epa_registration || '',
            active_ingredient: product.active_ingredient || '',
            application_rate: product.default_rate
                ? `${product.default_rate} ${product.rate_unit.replace('sqft', ' sq ft')}`
                : '',
            rei_hours: product.rei_hours != null ? product.rei_hours.toString() : '',
            method,
            manufacturer: product.manufacturer || '',
        });

        // Aggregate WPS warnings across lines (deduped); only set when changed
        const warning = (product.warnings || '').trim();
        if (warning) {
            setEvent((prev) => {
                const existing = (prev.worker_protection_requirements || '')
                    .split(/\n---\n/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                if (existing.includes(warning)) return prev;
                const next = [...existing, warning].join('\n---\n');
                if (next === prev.worker_protection_requirements) return prev;
                return { ...prev, worker_protection_requirements: next };
            });
        }
    };

    const alertsByLineKey = useMemo(() => {
        const map: Record<string, { severity: 'danger' | 'warning'; message: string }[]> = {};
        if (!weatherData) return map;
        for (const line of lines) {
            const productId = selectedProductIds[line.key];
            if (!productId) continue;
            const product = products.find((p) => String(p.id) === productId);
            if (!product) continue;
            const prefix = (line.product_name || product.name || 'Product').trim();
            const alerts: { severity: 'danger' | 'warning'; message: string }[] = [];
            if (product.max_wind_mph && weatherData.wind_mph > product.max_wind_mph) {
                alerts.push({
                    severity: 'danger',
                    message: `${prefix}: Wind ${weatherData.wind_mph} mph exceeds label max ${product.max_wind_mph} mph`,
                });
            }
            if (product.max_temp_f && weatherData.temp_f > product.max_temp_f) {
                alerts.push({
                    severity: 'danger',
                    message: `${prefix}: Temperature ${weatherData.temp_f}°F exceeds label max ${product.max_temp_f}°F`,
                });
            }
            if (product.min_temp_f && weatherData.temp_f < product.min_temp_f) {
                alerts.push({
                    severity: 'danger',
                    message: `${prefix}: Temperature ${weatherData.temp_f}°F below label min ${product.min_temp_f}°F`,
                });
            }
            if (product.rain_delay_hours && weatherData.precip_chance >= 50) {
                alerts.push({
                    severity: 'warning',
                    message: `${prefix}: ${weatherData.precip_chance}% rain chance — label requires ${product.rain_delay_hours}h rain-free`,
                });
            }
            if (alerts.length) map[line.key] = alerts;
        }
        return map;
    }, [weatherData, lines, selectedProductIds, products]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        // The information exchange (IDAPA 02.03.03.101.01(o)) applies only when treating property
        // the applicator does not operate. Requiring the tick on a self-applying course forced a
        // false assertion onto a regulatory record, which is exactly what Idaho Code § 22-3420
        // prohibits. Ticked or not is now the recorder's call.

        // Drop lines blank in both name and rate
        const surviving = lines.filter(
            (l) => l.product_name.trim() !== '' || l.application_rate.trim() !== ''
        );
        if (surviving.length === 0) {
            alert('Add at least one product with a name and application rate.');
            return;
        }

        for (let i = 0; i < surviving.length; i++) {
            const l = surviving[i];
            if (!l.product_name.trim() || !l.application_rate.trim()) {
                alert(
                    `Product line ${i + 1} is incomplete — both product name and application rate are required.`
                );
                return;
            }
            // A new line must carry an REI. An existing line (id present) keeps whatever it
            // holds, so editing an old record never demands a backfill. 0 is a real answer.
            if (!l.id && String(l.rei_hours ?? '').trim() === '') {
                alert(
                    `Product line ${i + 1} is missing the REI. Enter 0 when the label sets no restriction.`
                );
                return;
            }
        }

        const names = surviving.map((l) => l.product_name.trim().toLowerCase());
        const dupes = names.filter((n, i) => names.indexOf(n) !== i);
        if (dupes.length > 0) {
            const ok = window.confirm(
                `Duplicate product name(s): ${[...new Set(dupes)].join(', ')}. Double-dosing in one visit is unusual but allowed. Continue?`
            );
            if (!ok) return;
        }

        const reconciled = reconcileMethods(surviving, event.method);
        const draft: PesticideApplicationDraft = {
            event: { ...event, method: reconciled.eventMethod },
            lines: reconciled.lines,
        };

        // Where the mix left in the tank went. This never blocks the save: a
        // blank answer or an empty destination list just writes the record the
        // way it has always been written. An edit is an edit of one record, so
        // it never answers this question and never grows a keep note.
        if (!initialData && leftover !== null && leftover > 0) {
            if (isKeepDestination(leftoverDestination)) {
                // The note is what a person reads on the record. The answer is
                // also handed back so the page can write the kept row, which is
                // what lets the next load of this mix start from these gallons.
                // Neither half can stop the record: the note is on the draft,
                // and a failed kept write is only a status line.
                onSubmit(
                    {
                        ...draft,
                        event: {
                            ...draft.event,
                            notes: appendLeftoverNote(
                                draft.event.notes,
                                `Leftover: ${leftover} gal kept for the next spray.`
                            ),
                        },
                    },
                    { destination: leftoverDestination, gallons: leftover }
                );
                return;
            }
            onSubmit(draft, { destination: leftoverDestination, gallons: leftover });
            return;
        }

        onSubmit(draft);
    };

    const addLine = () => setLines((prev) => [...prev, blankProductLine()]);
    const removeLine = (key: string) => {
        setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.key !== key)));
        setSelectedProductIds((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const inputClasses =
        'w-full bg-dashboard-bg border border-border-color px-4 py-3 text-sm focus:border-turf-green outline-none transition-colors font-sans';
    const labelClasses =
        'block text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest mb-2';

    /**
     * Gallons mixed and gallons sprayed are two facts, so the leftover is what
     * is left in the tank: mixed minus sprayed. It is shown, never stored. The
     * figure comes from the shared helper so the screen, the keep note and the
     * second record all read the same number.
     */
    const leftover = leftoverGallons(event);

    /**
     * This form's own tank hold, worked out from the products on its lines.
     *
     * The library id lives in selectedProductIds, not on the line
     * (handleProductSelect never sets product_id), so the hold is read through
     * that map. It is never taken from calculatorPrefill: a record typed by hand
     * has no recipe, and reading a hold from a different screen's mix would be
     * an assertion about a mix that is not this one.
     */
    const formMixHold: MixTankHold = useMemo(() => {
        const items = lines
            .map((line) => {
                const id = selectedProductIds[line.key];
                if (!id) return null;
                const product = products.find((p) => String(p.id) === String(id));
                if (!product) return null;
                return {
                    productId: product.id,
                    productName: product.name,
                    ...readTankHold(product),
                };
            })
            .filter((item): item is ProductTankHold => item !== null);
        return mixTankHold(items);
    }, [lines, selectedProductIds, products]);

    /** Shown while the answer is a keep and there is mix left in the tank. */
    const keepWarning =
        !initialData && leftover !== null && leftover > 0 && isKeepDestination(leftoverDestination)
            ? keepOvernightWarning(formMixHold, leftover)
            : null;

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            {/* Row 1: Date | Time | Operator */}
            <div className="grid grid-cols-3 gap-4">
                <div>
                    <label className={labelClasses}>Application Date *</label>
                    <input
                        required
                        type="date"
                        className={inputClasses}
                        value={event.application_date}
                        onChange={(e) => setEvent({ ...event, application_date: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Application Time</label>
                    <input
                        type="time"
                        className={inputClasses}
                        value={event.application_time}
                        onChange={(e) => setEvent({ ...event, application_time: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Operator *</label>
                    <select
                        required
                        className={inputClasses}
                        value={event.operator_id}
                        onChange={(e) => {
                            // IDAPA 02.03.03.101.01(m): the license is the applicator's, so it
                            // autofills here rather than being retyped per application -- which
                            // is why it was blank on every historical record.
                            const picked = staffMembers.find((s) => sameId(s.id, e.target.value));
                            setEvent({
                                ...event,
                                operator_id: e.target.value,
                                applicator_license:
                                    picked?.applicator_license || event.applicator_license,
                            });
                        }}
                    >
                        <option value="">Select operator...</option>
                        {staffMembers.map((s) => (
                            <option key={s.id} value={s.id}>
                                {s.name}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Worker Protection Exchange (WPS) */}
            <div className="bg-amber-50 border border-amber-300 p-4">
                <label className="flex items-center gap-3 cursor-pointer">
                    <input
                        type="checkbox"
                        className="w-5 h-5 accent-turf-green"
                        checked={event.worker_protection_exchange}
                        onChange={(e) =>
                            setEvent({ ...event, worker_protection_exchange: e.target.checked })
                        }
                    />
                    <span className="text-sm font-heading font-black uppercase tracking-wider text-amber-800">
                        Information exchange with grower/operator completed
                    </span>
                </label>
                <p className="mt-2 text-xs text-amber-700 font-sans leading-relaxed pl-8">
                    Only applies when treating property you do not operate. Leave unticked for
                    applications on your own course (IDAPA 02.03.03.101.01(o)).
                </p>
                {event.worker_protection_requirements && (
                    <p className="mt-2 text-xs text-amber-700 font-sans leading-relaxed pl-8">
                        <strong>Label Requirements:</strong> {event.worker_protection_requirements}
                    </p>
                )}
                {/* IDAPA 02.03.03.101.01(o) requires the name of the grower or operator
                    contacted plus the date and time of contact -- a checkbox alone does not
                    satisfy the element. This is the applicator-to-operator exchange, not a
                    crew safety briefing (that is 40 CFR 170, recorded elsewhere). */}
                {event.worker_protection_exchange && (
                    <div className="mt-4 grid grid-cols-3 gap-4 pl-8">
                        <div>
                            <label className={labelClasses}>Contact Name *</label>
                            <input
                                required
                                type="text"
                                className={inputClasses}
                                placeholder="Grower or operator contacted"
                                value={event.wps_contact_name}
                                onChange={(e) =>
                                    setEvent({ ...event, wps_contact_name: e.target.value })
                                }
                            />
                        </div>
                        <div>
                            <label className={labelClasses}>Contact Date *</label>
                            <input
                                required
                                type="date"
                                className={inputClasses}
                                value={event.wps_contact_date}
                                onChange={(e) =>
                                    setEvent({ ...event, wps_contact_date: e.target.value })
                                }
                            />
                        </div>
                        <div>
                            <label className={labelClasses}>Contact Time *</label>
                            <input
                                required
                                type="time"
                                className={inputClasses}
                                value={event.wps_contact_time}
                                onChange={(e) =>
                                    setEvent({ ...event, wps_contact_time: e.target.value })
                                }
                            />
                        </div>
                    </div>
                )}
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Applicator License # (Idaho)</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. ID-12345"
                        value={event.applicator_license}
                        onChange={(e) =>
                            setEvent({ ...event, applicator_license: e.target.value })
                        }
                    />
                    <p className="mt-1 text-[0.65rem] text-text-secondary font-sans">
                        Autofills from the operator&rsquo;s staff record. Editable for this
                        application.
                    </p>
                </div>
                <div>
                    <label className={labelClasses}>Pesticide Recommendation By</label>
                    <select
                        className={inputClasses}
                        value={event.recommended_by}
                        onChange={(e) => setEvent({ ...event, recommended_by: e.target.value })}
                    >
                        <option value="">Select staff...</option>
                        {staffMembers.map((s) => (
                            <option key={s.id} value={s.id}>
                                {s.name}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Card 1d: what the record kept. Shown read-only, because the
                database writes it once and never rewrites it. */}
            {keptLicense && keptLicense.copied && (
                <div className="border border-border-color bg-dashboard-bg px-4 py-3">
                    <p className="text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest">
                        License on record
                    </p>
                    <p className="mt-1 text-sm font-sans text-text-primary">{keptLicense.label}</p>
                    <p className="mt-1 text-[0.65rem] text-text-secondary font-sans">
                        Copied onto this record when it was saved. A later renewal does not
                        change it.
                    </p>
                    {keptLicense.flag && (
                        <p className="mt-2 text-xs font-sans text-amber-800 border border-amber-300 bg-amber-50 px-3 py-2">
                            {keptLicense.flag}
                        </p>
                    )}
                </div>
            )}

            {/* Area + event method */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Area / Location Applied *</label>
                    <input
                        required
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. Greens 1-9, Fairway 5"
                        value={event.area_applied}
                        onChange={(e) => setEvent({ ...event, area_applied: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Area Size (sq ft or acres)</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. 45,000 sq ft"
                        value={event.area_size}
                        onChange={(e) => {
                            // Typed by a person: the recompute must not rewrite it.
                            areaSizeTyped.current = true;
                            setEvent({ ...event, area_size: e.target.value });
                        }}
                    />
                </div>
            </div>

            {/* What the mix covered and how much went out. Gallons sprayed is
                editable: the crew often puts out less than was mixed, and the
                product totals follow the gallons that actually left the tank. */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                    <label className={labelClasses}>Acres</label>
                    <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClasses}
                        placeholder="From the mix"
                        value={event.acres}
                        onChange={(e) => setEvent({ ...event, acres: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Gallons Mixed</label>
                    <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClasses}
                        placeholder="From the mix"
                        value={event.gallons_mixed}
                        onChange={(e) => {
                            const value = e.target.value;
                            setEvent((prev) => ({ ...prev, gallons_mixed: value }));
                            recomputeTotals(value, event.gallons_sprayed);
                        }}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Gallons Actually Sprayed</label>
                    <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClasses}
                        placeholder="Defaults to gallons mixed"
                        value={event.gallons_sprayed}
                        onChange={(e) => {
                            const value = e.target.value;
                            setEvent((prev) => ({ ...prev, gallons_sprayed: value }));
                            recomputeTotals(event.gallons_mixed, value);
                        }}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Tanks</label>
                    <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClasses}
                        placeholder="From the mix"
                        value={event.tank_count}
                        onChange={(e) => setEvent({ ...event, tank_count: e.target.value })}
                    />
                </div>
            </div>

            {(event.holes.length > 0 || event.surfaces.length > 0 || leftover !== null) && (
                <div className="border border-border-color bg-dashboard-bg px-4 py-3 space-y-1">
                    {(event.holes.length > 0 || event.surfaces.length > 0) && (
                        <p className="text-xs font-sans text-text-secondary">
                            <span className="font-medium text-text-primary">Planned for:</span>{' '}
                            {event.holes.length > 0
                                ? `holes ${[...event.holes].sort((a, b) => a - b).join(', ')}`
                                : 'no holes'}
                            {event.surfaces.length > 0
                                ? ` · ${event.surfaces.join(', ')}`
                                : ''}
                        </p>
                    )}
                    {leftover !== null && (
                        <p
                            className={`text-xs font-sans ${
                                leftover < 0 ? 'text-red-700' : 'text-text-secondary'
                            }`}
                        >
                            {leftover < 0
                                ? `Sprayed ${Math.abs(leftover)} gal more than was mixed.`
                                : `${leftover} gal of mix left over.`}
                        </p>
                    )}
                    {/* Where the rest of the tank went. The list is the course's
                        own, so this form names no destination of its own. A new
                        record only: an edit changes one record and never asks. */}
                    {!initialData &&
                        leftover !== null &&
                        leftover > 0 &&
                        leftoverDestinations.length > 0 && (
                            <div className="pt-2">
                                <label className={labelClasses} htmlFor="leftover-destination">
                                    Where did the leftover go?
                                </label>
                                <select
                                    id="leftover-destination"
                                    className={inputClasses}
                                    value={leftoverDestination}
                                    onChange={(e) => setLeftoverDestination(e.target.value)}
                                >
                                    {leftoverDestinations.map((d) => (
                                        <option key={d} value={d}>
                                            {d}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}
                    {totalsError && <p className="text-xs font-sans text-red-700">{totalsError}</p>}

                    {/* Keeping the tank for tomorrow. A warning names what the
                        label says; an unread hold says so in neutral words.
                        Nothing here disables the save. */}
                    {!initialData && leftover !== null && leftover > 0 && isKeepDestination(leftoverDestination) && (
                        <div className="pt-2 space-y-2">
                            {keepWarning !== null && (
                                <p className={`text-xs font-sans border p-2 leading-relaxed ${TANK_HOLD_TONE_CLASS.caution}`}>
                                    {keepWarning}
                                </p>
                            )}
                            {formMixHold.kind === 'not_checked' && (
                                <p className={`text-xs font-sans border p-2 leading-relaxed ${TANK_HOLD_TONE_CLASS.neutral}`}>
                                    Tank hold not checked for this mix. Not checked is not the same as safe.
                                </p>
                            )}
                            {!calculatorPrefill?.mix && (
                                <p className="text-xs font-sans text-text-secondary leading-relaxed">
                                    No kept credit: this record has no mix recipe, so the keep is
                                    written as a note only.
                                </p>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* IDAPA 02.03.03.101.01(n): required only when the applicator holds the
                Apprentice Category (CA). Optional here -- not known to apply at this course,
                but the record is conforming if it ever does. */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Supervising Applicator (if apprentice)</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="Leave blank if not applicable"
                        value={event.supervisor_name}
                        onChange={(e) => setEvent({ ...event, supervisor_name: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Supervisor License #</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="Leave blank if not applicable"
                        value={event.supervisor_license}
                        onChange={(e) => setEvent({ ...event, supervisor_license: e.target.value })}
                    />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
                <SelectWithOther
                    label="Application Method"
                    options={METHOD_OPTIONS}
                    value={event.method}
                    onChange={(v) => setEvent({ ...event, method: v })}
                    placeholder="Select method..."
                    otherPlaceholder="Describe the method..."
                    inputClasses={inputClasses}
                    labelClasses={labelClasses}
                />
                <SelectWithOther
                    label="Equipment Used"
                    options={EQUIPMENT_OPTIONS}
                    value={event.equipment_used}
                    onChange={(v) => setEvent({ ...event, equipment_used: v })}
                    placeholder="Select equipment..."
                    otherPlaceholder="Describe the equipment..."
                    inputClasses={inputClasses}
                    labelClasses={labelClasses}
                />
            </div>

            {/* Product lines */}
            <div className="space-y-4">
                <div className="flex items-center justify-between">
                    <p className="text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest">
                        Products in this application
                    </p>
                    <button
                        type="button"
                        onClick={addLine}
                        className="flex items-center gap-1.5 text-xs font-heading font-black uppercase tracking-wider text-turf-green hover:text-turf-green-dark"
                    >
                        <Plus size={14} />
                        Add product
                    </button>
                </div>
                {lines.map((line, index) => (
                    <ProductLineFields
                        key={line.key}
                        line={line}
                        index={index}
                        products={products}
                        canRemove={lines.length > 1}
                        weatherAlerts={alertsByLineKey[line.key] || []}
                        selectedProductId={selectedProductIds[line.key] || ''}
                        onChange={(patch) => updateLine(line.key, patch)}
                        onProductSelect={(id) => handleProductSelect(line.key, id)}
                        onRemove={() => removeLine(line.key)}
                        inputClasses={inputClasses}
                        labelClasses={labelClasses}
                    />
                ))}
            </div>

            {/* Weather Conditions */}
            <div className="border-t border-border-color pt-4">
                <div className="flex items-center gap-2 mb-3">
                    <p className="text-[0.6rem] font-heading font-black text-text-secondary uppercase tracking-widest">
                        Weather Conditions at Time of Application
                    </p>
                    {weatherLoaded && (
                        <span className="flex items-center gap-1 text-[0.55rem] text-turf-green font-sans bg-turf-green-light px-2 py-0.5">
                            <Cloud className="w-3 h-3" /> Auto-filled from live weather
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={fetchWeather}
                        className="text-text-secondary hover:text-turf-green transition-colors ml-1"
                        title="Refresh weather"
                    >
                        <RefreshCw size={13} />
                    </button>
                </div>
                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className={labelClasses}>Temperature (F)</label>
                        <input
                            type="text"
                            className={inputClasses}
                            placeholder="e.g. 72"
                            value={event.temperature}
                            onChange={(e) => setEvent({ ...event, temperature: e.target.value })}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Wind Speed (mph)</label>
                        <input
                            type="text"
                            className={inputClasses}
                            placeholder="e.g. 5"
                            value={event.wind_speed}
                            onChange={(e) => setEvent({ ...event, wind_speed: e.target.value })}
                        />
                    </div>
                </div>
                <div className="grid grid-cols-3 gap-4 mt-4">
                    <div>
                        <label className={labelClasses}>Wind Direction</label>
                        <select
                            className={inputClasses}
                            value={event.wind_direction}
                            onChange={(e) =>
                                setEvent({ ...event, wind_direction: e.target.value })
                            }
                        >
                            <option value="">Select...</option>
                            <option value="N">North</option>
                            <option value="NE">Northeast</option>
                            <option value="E">East</option>
                            <option value="SE">Southeast</option>
                            <option value="S">South</option>
                            <option value="SW">Southwest</option>
                            <option value="W">West</option>
                            <option value="NW">Northwest</option>
                            <option value="Calm">Calm</option>
                        </select>
                    </div>
                    <div>
                        <label className={labelClasses}>Humidity %</label>
                        <input
                            type="text"
                            className={inputClasses}
                            placeholder="e.g. 45"
                            value={event.humidity}
                            onChange={(e) => setEvent({ ...event, humidity: e.target.value })}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Sky Conditions</label>
                        <select
                            className={inputClasses}
                            value={event.weather_conditions}
                            onChange={(e) =>
                                setEvent({ ...event, weather_conditions: e.target.value })
                            }
                        >
                            <option value="">Select...</option>
                            <option value="Clear">Clear</option>
                            <option value="Partly Cloudy">Partly Cloudy</option>
                            <option value="Overcast">Overcast</option>
                            <option value="Light Rain">Light Rain</option>
                            <option value="Rain">Rain</option>
                        </select>
                    </div>
                </div>
            </div>

            <div>
                <label className={labelClasses}>Notes</label>
                <textarea
                    className={`${inputClasses} min-h-[100px] resize-none`}
                    placeholder="Additional notes about this application..."
                    value={event.notes}
                    onChange={(e) => setEvent({ ...event, notes: e.target.value })}
                />
            </div>

            <div className="pt-4 flex gap-4">
                <button
                    type="button"
                    onClick={onCancel}
                    className="flex-1 px-6 py-4 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    className="flex-1 px-6 py-4 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm"
                >
                    {initialData ? 'Update Application' : 'Record Application'}
                </button>
            </div>
        </form>
    );
}
