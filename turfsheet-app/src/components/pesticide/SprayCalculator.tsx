import { useState, useEffect, useMemo, useCallback } from 'react';
import {
    Calculator,
    FlaskConical,
    AlertTriangle,
    Wind,
    Thermometer,
    CloudRain,
    Droplets,
    Compass,
    RefreshCw,
    ClipboardList,
    Printer,
    Save,
    Plus,
    FolderOpen,
    Ruler,
    Truck,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
    closeKeptMix,
    fetchCourseSettings,
    fetchInventoryOnHand,
    fetchOpenKeptMixes,
} from '../../lib/pesticideData';
import { getCurrentWeather } from '../../services/weather';
import { celsiusToFahrenheit, kmhToMph, whole } from '../../lib/weatherUnits';
import {
    parseRecipeProduct,
    perTankAmount,
    planApplication,
    round2,
    remainingHoles,
    isDryRecipe,
} from '../../lib/mixMath';
import {
    keptMixWarning,
    mixKeyFor,
    mixTankHold,
    readTankHold,
    tankHoldWarning,
    TANK_HOLD_TONE_CLASS,
} from '../../lib/tankHold';
import { todayInCourseTimeZone } from '../../lib/courseDate';
import { useCourseTimeZone } from '../../lib/useCourseTimeZone';
import { formatOnHand, stockCheck } from '../../lib/stockMath';
import type { PlanResult } from '../../lib/mixMath';
import type { MixTankHold } from '../../lib/tankHold';
import type { StockCheckRow, StockNeed, StockOnHandRow } from '../../lib/stockMath';
import type {
    CalculatorRecordPayload,
    ChemicalProduct,
    CourseFeatureAcreage,
    CourseSettings,
    HoleGroup,
    InventoryOnHand,
    KeptMix,
    Sprayer,
    SprayMixTemplate,
    SpraySurface,
} from '../../types';
import type { WeatherData } from '../../types/weather';
import HoleAcreageEditor from './HoleAcreageEditor';
import SprayerManager from './SprayerManager';

interface MixItem {
    productId: number | '';
    amount: string;
    unit: string;
    basis: string;
}

interface CurrentConditions {
    temp_f: number;
    wind_mph: number;
    wind_direction: string;
    humidity: number;
    description: string;
    precip_chance: number;
}

interface SprayCalculatorProps {
    onRecordApplication?: (data: CalculatorRecordPayload) => void;
    /**
     * Bumped by the page whenever a kept-mix row changed somewhere else (a save,
     * an edit, a consume). The open kept rows are refetched, so the credit this
     * screen offers matches what the database holds.
     */
    keptRefreshKey?: number;
}

/**
 * The five surfaces the calculator plans by, and the course_features type each
 * one is stored as. The names are the label; the type is what the acreage
 * editor writes.
 */
const SURFACES: { key: SpraySurface; label: string }[] = [
    { key: 'fairway', label: 'Fairways' },
    { key: 'approach', label: 'Approaches' },
    { key: 'tee', label: 'Tees' },
    { key: 'green', label: 'Greens' },
    { key: 'collar', label: 'Collars' },
];

const UNITS = ['lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz'];
const BASES: { key: string; label: string }[] = [
    { key: 'per_tank', label: 'per tank' },
    { key: 'per_acre', label: 'per acre' },
    { key: 'per_1000sqft', label: 'per 1,000 sq ft' },
];

const SQFT_PER_ACRE = 43560;

function degreesToCardinal(deg: number): string {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
}

function weatherCodeToDescription(code: number): string {
    if (code === 0) return 'Clear';
    if (code <= 3) return 'Partly Cloudy';
    if (code <= 48) return 'Overcast/Fog';
    if (code <= 57) return 'Drizzle';
    if (code <= 67) return 'Rain';
    if (code <= 77) return 'Snow';
    if (code <= 82) return 'Rain Showers';
    if (code <= 86) return 'Snow Showers';
    if (code >= 95) return 'Thunderstorm';
    return 'Unknown';
}

/** "1-5, 10-14" from [1,2,3,4,5,10,11,12,13,14]. */
function holeRanges(holes: number[]): string {
    const sorted = [...new Set(holes)].sort((a, b) => a - b);
    if (sorted.length === 0) return '';
    const parts: string[] = [];
    let start = sorted[0];
    let prev = sorted[0];
    for (const hole of sorted.slice(1)) {
        if (hole === prev + 1) {
            prev = hole;
            continue;
        }
        parts.push(start === prev ? String(start) : `${start}-${prev}`);
        start = hole;
        prev = hole;
    }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    return parts.join(', ');
}

/** 'Holes 1-5, 10-14 fairways and approaches' — the record's printed area. */
function areaLabelFor(holes: number[], surfaces: string[]): string {
    const holeText = holeRanges(holes);
    const surfaceText = surfaces
        .map((s) => {
            const found = SURFACES.find((x) => x.key === s);
            return (found?.label ?? s).toLowerCase();
        })
        .join(', ');
    if (holeText === '' && surfaceText === '') return '';
    if (holeText === '') return surfaceText.charAt(0).toUpperCase() + surfaceText.slice(1);
    if (surfaceText === '') return `Holes ${holeText}`;
    return `Holes ${holeText} ${surfaceText}`;
}

const SIGNAL_COLORS: Record<string, string> = {
    CAUTION: 'bg-yellow-100 border-yellow-400 text-yellow-800',
    WARNING: 'bg-orange-100 border-orange-400 text-orange-800',
    DANGER: 'bg-red-100 border-red-400 text-red-800',
};

export default function SprayCalculator({ onRecordApplication, keptRefreshKey }: SprayCalculatorProps) {
    /** The course's day, not the browser's: a kept mix and its warning use it. */
    const timeZone = useCourseTimeZone();
    const courseToday = todayInCourseTimeZone(timeZone);
    const [products, setProducts] = useState<ChemicalProduct[]>([]);
    const [templates, setTemplates] = useState<SprayMixTemplate[]>([]);
    const [sprayers, setSprayers] = useState<Sprayer[]>([]);
    const [holeGroups, setHoleGroups] = useState<HoleGroup[]>([]);
    const [course, setCourse] = useState<CourseSettings | null>(null);
    const [acreage, setAcreage] = useState<CourseFeatureAcreage[]>([]);
    /** What the shed holds, per product, read from turfsheet.inventory_on_hand. */
    const [onHandRows, setOnHandRows] = useState<InventoryOnHand[]>([]);
    /**
     * Gallons of a mix still in the tank from last time, one row per mix key.
     * A kept mix is an offer, never an obligation: the checkbox below turns the
     * credit off for this load and leaves the row alone.
     */
    const [keptMixes, setKeptMixes] = useState<KeptMix[]>([]);
    /** The mix key whose kept gallons the user unticked. Null means "use it". */
    const [declinedKey, setDeclinedKey] = useState<string | null>(null);
    /** What the last kept-mix write said, so the screen answers back. */
    const [keptNote, setKeptNote] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    // Typed answers only. Empty means "use the course default", which is
    // derived below rather than copied into state.
    const [sprayerIdInput, setSprayerIdInput] = useState('');
    const [recipeTankInput, setRecipeTankInput] = useState('');
    const [sprayerTankInput, setSprayerTankInput] = useState('');
    const [rateInput, setRateInput] = useState('');

    const [holes, setHoles] = useState<number[]>([]);
    const [surfaces, setSurfaces] = useState<string[]>(['fairway']);

    const [tanksInput, setTanksInput] = useState('');
    const [gallonsInput, setGallonsInput] = useState('');
    const [acresInput, setAcresInput] = useState('');
    // True once the user types one of the linked numbers: the hole acreage
    // then stops overwriting their answer.
    const [overrode, setOverrode] = useState(false);

    const [mixItems, setMixItems] = useState<MixItem[]>([
        { productId: '', amount: '', unit: 'lbs', basis: 'per_tank' },
    ]);
    const [mixName, setMixName] = useState('');
    const [areaLabel, setAreaLabel] = useState('');
    const [conditions, setConditions] = useState<CurrentConditions | null>(null);

    const [showSaveModal, setShowSaveModal] = useState(false);
    const [templateName, setTemplateName] = useState('');
    const [templateDesc, setTemplateDesc] = useState('');
    const [showLoadDropdown, setShowLoadDropdown] = useState(false);
    const [showAcreageEditor, setShowAcreageEditor] = useState(false);
    const [showSprayerManager, setShowSprayerManager] = useState(false);

    // The holes the last "Record This Application" took, and the holes the plan
    // started with. What is left is planned minus recorded, held here until the
    // user clears it or starts the next record.
    const [plannedHoles, setPlannedHoles] = useState<number[]>([]);
    const [recordedHoles, setRecordedHoles] = useState<number[]>([]);

    const inputClasses =
        'w-full bg-dashboard-bg border border-border-color px-4 py-3 text-sm focus:border-turf-green outline-none transition-colors font-sans';
    const labelClasses =
        'block text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest mb-2';

    const fetchWeather = useCallback(async () => {
        try {
            // Coordinates and timezone come from the course settings. No
            // coordinates means no request: conditions stay for the user.
            const settings = await fetchCourseSettings();
            if (!settings || settings.latitude == null || settings.longitude == null) {
                return;
            }
            const data: WeatherData = await getCurrentWeather(
                settings.latitude,
                settings.longitude,
                settings.timezone
            );
            setConditions({
                temp_f: whole(celsiusToFahrenheit(data.current.temperature_2m)),
                wind_mph: whole(kmhToMph(data.current.wind_speed_10m)),
                wind_direction: degreesToCardinal(data.current.wind_direction_10m),
                humidity: data.current.relative_humidity_2m,
                description: weatherCodeToDescription(data.current.weather_code),
                precip_chance:
                    data.current.precipitation_probability ??
                    data.daily.precipitation_probability_max?.[0] ??
                    0,
            });
        } catch (err) {
            console.warn('Weather fetch failed:', err);
        }
    }, []);

    const fetchTemplates = useCallback(async () => {
        const { data } = await supabase.from('spray_mix_templates').select('*').order('name');
        if (data) setTemplates(data as SprayMixTemplate[]);
    }, []);

    const fetchSprayers = useCallback(async () => {
        const { data } = await supabase
            .from('sprayers')
            .select('*')
            .eq('active', true)
            .order('tank_gallons', { ascending: false });
        if (data) setSprayers(data as Sprayer[]);
    }, []);

    const fetchHoleGroups = useCallback(async () => {
        const { data } = await supabase.from('hole_groups').select('*').order('name');
        if (data) setHoleGroups(data as HoleGroup[]);
    }, []);

    const fetchAcreage = useCallback(async () => {
        const { data } = await supabase
            .from('course_features')
            .select('id, hole_number, feature_type, area_sq_ft')
            .eq('active', true);
        if (data) setAcreage(data as CourseFeatureAcreage[]);
    }, []);

    // Defaults fill the screen from course data. Nothing here is a constant the
    // user cannot change: every one of these is an input.
    useEffect(() => {
        const load = async () => {
            const [
                { data: productRows },
                settings,
                stockRows,
                keptRows,
            ] = await Promise.all([
                supabase
                    .from('chemical_products')
                    .select('*')
                    .eq('is_active', true)
                    .order('name'),
                fetchCourseSettings(),
                // The stock check is a convenience: a course whose ledger cannot
                // be read still plans and records. An empty list says "not
                // counted" rather than pretending the shelf is full.
                fetchInventoryOnHand().catch(() => [] as InventoryOnHand[]),
                // Same for the kept mix: a row that cannot be read is a credit
                // not offered, never a plan that fails.
                fetchOpenKeptMixes().catch(() => [] as KeptMix[]),
            ]);

            setProducts(productRows || []);
            setCourse(settings);
            setOnHandRows(stockRows);
            setKeptMixes(keptRows);

            await Promise.all([fetchWeather(), fetchTemplates(), fetchSprayers(), fetchHoleGroups(), fetchAcreage()]);
            setLoading(false);
        };
        void load();
    }, [fetchWeather, fetchTemplates, fetchSprayers, fetchHoleGroups, fetchAcreage]);

    /**
     * A kept row changed on another screen (a save consumed it, an edit moved
     * it). Refetch what is still open so this screen stops offering gallons
     * that are already spent. A failed read leaves the list as it was.
     */
    useEffect(() => {
        let stale = false;
        fetchOpenKeptMixes()
            .then((rows) => {
                if (!stale) setKeptMixes(rows);
            })
            .catch(() => undefined);
        return () => {
            stale = true;
        };
    }, [keptRefreshKey]);

    // ------------------------------------------------------------------
    // Defaults are derived, not copied into state. That is what lets the
    // course's water rate and the first sprayer fill the screen without an
    // effect writing state back over an answer the user typed.
    // ------------------------------------------------------------------

    const holeCountNow = course?.hole_count && course.hole_count > 0 ? course.hole_count : 18;

    const activeSprayer =
        sprayers.find((s) => String(s.id) === sprayerIdInput) ?? (sprayers.length > 0 ? sprayers[0] : null);
    const sprayerId = activeSprayer ? String(activeSprayer.id) : '';

    const sprayerTankGal =
        sprayerTankInput !== ''
            ? sprayerTankInput
            : activeSprayer
              ? String(activeSprayer.tank_gallons)
              : '';

    const recipeTankGal = recipeTankInput !== '' ? recipeTankInput : sprayerTankGal;

    const gallonsPerAcre =
        rateInput !== ''
            ? rateInput
            : activeSprayer?.gallons_per_acre != null
              ? String(activeSprayer.gallons_per_acre)
              : course?.water_rate_gal_per_acre != null
                ? String(course.water_rate_gal_per_acre)
                : '';

    const recipeTank = parseFloat(recipeTankGal);
    const tankGallons = parseFloat(sprayerTankGal);
    const ratePerAcre = parseFloat(gallonsPerAcre);
    const loadSize = tankGallons > 0 ? tankGallons : recipeTank;

    /** Acreage of the selected holes x selected surfaces. */
    const holeAcres = useMemo(() => {
        const sqft = acreage
            .filter(
                (row) =>
                    row.hole_number != null &&
                    holes.includes(row.hole_number) &&
                    surfaces.includes(row.feature_type) &&
                    row.area_sq_ft != null
            )
            .reduce((sum, row) => sum + (row.area_sq_ft ?? 0), 0);
        return sqft / SQFT_PER_ACRE;
    }, [acreage, holes, surfaces]);

    // A hole selection with acreage fills the linked row. Typing an override
    // stops that, and the holes stay on the record either way.
    const derivedAcres = holeAcres > 0 ? String(round2(holeAcres)) : '';
    const derivedGallons = holeAcres > 0 && ratePerAcre > 0 ? String(round2(holeAcres * ratePerAcre)) : '';
    const derivedTanks =
        derivedGallons !== '' && loadSize > 0 ? String(round2(parseFloat(derivedGallons) / loadSize)) : '';

    const acresValue = overrode ? acresInput : derivedAcres;
    const gallonsValue = overrode ? gallonsInput : derivedGallons;
    const tanksValue = overrode ? tanksInput : derivedTanks;

    const setGallonsLinked = (value: string) => {
        setOverrode(true);
        setGallonsInput(value);
        const gallons = parseFloat(value);
        if (!Number.isFinite(gallons)) return;
        if (ratePerAcre > 0) setAcresInput(String(round2(gallons / ratePerAcre)));
        if (loadSize > 0) setTanksInput(String(round2(gallons / loadSize)));
    };

    const setAcresLinked = (value: string) => {
        setOverrode(true);
        setAcresInput(value);
        const acres = parseFloat(value);
        if (!Number.isFinite(acres)) return;
        if (ratePerAcre > 0) {
            const gallons = acres * ratePerAcre;
            setGallonsInput(String(round2(gallons)));
            const loadSize = tankGallons > 0 ? tankGallons : recipeTank;
            if (loadSize > 0) setTanksInput(String(round2(gallons / loadSize)));
        }
    };

    const setTanksLinked = (value: string) => {
        setOverrode(true);
        setTanksInput(value);
        const tanks = parseFloat(value);
        if (!Number.isFinite(tanks)) return;
        const loadSize = tankGallons > 0 ? tankGallons : recipeTank;
        if (loadSize > 0) {
            const gallons = tanks * loadSize;
            setGallonsInput(String(round2(gallons)));
            if (ratePerAcre > 0) setAcresInput(String(round2(gallons / ratePerAcre)));
        }
    };

    const toggleHole = (hole: number) => {
        setHoles((prev) =>
            prev.includes(hole) ? prev.filter((h) => h !== hole) : [...prev, hole].sort((a, b) => a - b)
        );
    };

    const toggleSurface = (surface: string) => {
        setSurfaces((prev) =>
            prev.includes(surface) ? prev.filter((s) => s !== surface) : [...prev, surface]
        );
    };

    const applyHoleSet = (next: number[]) => {
        setHoles(next);
        setOverrode(false);
    };

    const applyGroup = (group: HoleGroup) => {
        setHoles([...(group.holes ?? [])].sort((a, b) => a - b));
        setSurfaces([...(group.surfaces ?? [])]);
        setOverrode(false);
    };

    const saveGroup = async () => {
        const name = window.prompt('Name this hole group');
        if (!name || !name.trim()) return;
        const { error } = await supabase.from('hole_groups').insert([
            { name: name.trim(), holes, surfaces },
        ]);
        if (error) {
            window.alert(`The group was not saved: ${error.message}`);
            return;
        }
        await fetchHoleGroups();
    };

    const handleProductSelect = (index: number, productId: string) => {
        const updated = [...mixItems];
        const id = productId ? parseInt(productId, 10) : '';
        updated[index] = { ...updated[index], productId: id };
        if (id) {
            const product = products.find((p) => p.id === id);
            if (product?.default_rate != null && updated[index].amount === '') {
                updated[index].amount = String(product.default_rate);
            }
        }
        setMixItems(updated);
    };

    const addMixItem = () => {
        setMixItems([...mixItems, { productId: '', amount: '', unit: 'lbs', basis: 'per_tank' }]);
    };

    const removeMixItem = (index: number) => {
        if (mixItems.length <= 1) return;
        setMixItems(mixItems.filter((_, i) => i !== index));
    };

    /** Rows that the math could not read. They are named, never read as 0. */
    const productErrors = useMemo(
        () =>
            mixItems
                .map((item, index) => {
                    if (item.productId === '') return null;
                    const parsed = parseRecipeProduct({
                        productId: item.productId,
                        amount: item.amount,
                        unit: item.unit,
                        basis: item.basis,
                    });
                    if (parsed.ok) return null;
                    const product = products.find((p) => p.id === item.productId);
                    return {
                        index,
                        name: product?.name ?? `Product ${item.productId}`,
                        error: parsed.error,
                    };
                })
                .filter((row): row is { index: number; name: string; error: string } => row !== null),
        [mixItems, products]
    );

    const scriptedProducts = useMemo(
        () =>
            mixItems
                .filter((item) => item.productId !== '')
                .map((item) => ({
                    productId: Number(item.productId),
                    amount: item.amount,
                    unit: item.unit,
                    basis: item.basis,
                })),
        [mixItems]
    );

    const dry = isDryRecipe({
        tankGallons: recipeTank,
        gallonsPerAcre: ratePerAcre,
        products: scriptedProducts,
    });

    /**
     * The mix's identity: its concentration per gallon of mix. A saved template
     * and the same products typed by hand produce the same key, and a kept mix
     * is only ever credited against the exact same dose.
     */
    const mixKey = useMemo(
        () => mixKeyFor(scriptedProducts, recipeTank, ratePerAcre),
        [scriptedProducts, recipeTank, ratePerAcre]
    );

    /** The open kept row for this exact mix, if there is one. */
    const keptRow = useMemo(
        () => (mixKey === null ? null : keptMixes.find((row) => row.mix_key === mixKey) ?? null),
        [keptMixes, mixKey]
    );

    /**
     * True when this load starts from the kept gallons. Unticking the box is
     * remembered per mix key, so a new mix automatically uses its own row.
     */
    const creditOn = keptRow !== null && declinedKey !== mixKey;

    const plan: PlanResult = useMemo(
        () =>
            planApplication({
                recipe: {
                    tankGallons: recipeTank,
                    gallonsPerAcre: ratePerAcre,
                    products: scriptedProducts,
                },
                holesAcres: holeAcres,
                // A dry mix has no gallons, so its amounts scale by the typed
                // acres and tanks. On a wet mix the gallons win, which is what
                // the linked row already worked out from these same numbers.
                acres: acresValue === '' ? null : parseFloat(acresValue),
                tanks: tanksValue === '' ? null : parseFloat(tanksValue),
                gallonsMixed: gallonsValue === '' ? null : parseFloat(gallonsValue),
                gallonsSprayed: gallonsValue === '' ? null : parseFloat(gallonsValue),
                loadTankGallons: tankGallons > 0 ? tankGallons : recipeTank,
                // Kept gallons fill the first load before any fresh product.
                keptGallons: creditOn && keptRow !== null ? keptRow.gallons : null,
            }),
        [
            recipeTank,
            ratePerAcre,
            scriptedProducts,
            holeAcres,
            acresValue,
            tanksValue,
            gallonsValue,
            tankGallons,
            creditOn,
            keptRow,
        ]
    );

    const mixEmpty = scriptedProducts.length === 0;

    const selectedProducts = useMemo(
        () =>
            mixItems
                .filter((item) => item.productId !== '')
                .map((item) => products.find((p) => p.id === item.productId))
                .filter((p): p is ChemicalProduct => !!p),
        [mixItems, products]
    );

    /**
     * The mix's tank hold: the strictest value among its products, and "Not
     * checked" whenever a product in the tank was never read. Advisory only:
     * nothing on this screen is disabled by it.
     */
    const mixHold: MixTankHold = useMemo(
        () =>
            mixTankHold(
                selectedProducts.map((product) => ({
                    productId: product.id,
                    productName: product.name,
                    ...readTankHold(product),
                }))
            ),
        [selectedProducts]
    );

    /** The kept row's age against the mix's own hold. Null when it is inside it. */
    const keptAgeWarning = useMemo(
        () =>
            keptRow === null
                ? null
                : keptMixWarning(mixHold.source, keptRow.kept_on, courseToday),
        [keptRow, mixHold.source, courseToday]
    );

    const weatherAlerts = useMemo(() => {
        if (!conditions) return [];
        const alerts: { product: string; message: string; severity: 'warning' | 'danger' }[] = [];
        selectedProducts.forEach((product) => {
            if (product.max_wind_mph && conditions.wind_mph > product.max_wind_mph) {
                alerts.push({
                    product: product.name,
                    message: `Current wind ${conditions.wind_mph} mph ${conditions.wind_direction} exceeds label max ${product.max_wind_mph} mph`,
                    severity: 'danger',
                });
            }
            if (product.max_temp_f && conditions.temp_f > product.max_temp_f) {
                alerts.push({
                    product: product.name,
                    message: `Current temp ${conditions.temp_f}°F exceeds label max ${product.max_temp_f}°F`,
                    severity: 'danger',
                });
            }
            if (product.min_temp_f && conditions.temp_f < product.min_temp_f) {
                alerts.push({
                    product: product.name,
                    message: `Current temp ${conditions.temp_f}°F below label min ${product.min_temp_f}°F`,
                    severity: 'danger',
                });
            }
            if (product.rain_delay_hours && conditions.precip_chance >= 50) {
                alerts.push({
                    product: product.name,
                    message: `${conditions.precip_chance}% chance of rain — label requires ${product.rain_delay_hours}h rain-free after application`,
                    severity: 'warning',
                });
            }
        });
        return alerts;
    }, [selectedProducts, conditions]);

    const resetMix = () => {
        setMixName('');
        setMixItems([{ productId: '', amount: '', unit: 'lbs', basis: 'per_tank' }]);
        setShowLoadDropdown(false);
        setOverrode(false);
        // Back to the course defaults: the sprayer's tank and water rate.
        setRecipeTankInput('');
        setRateInput('');
        setSprayerTankInput('');
        setPlannedHoles([]);
        setRecordedHoles([]);
        // A new mix starts from whatever it has kept, so the answer to the old
        // mix's box does not follow it.
        setDeclinedKey(null);
        setKeptNote(null);
    };

    /**
     * "No longer in the tank": the kept mix was dumped or spoiled. Closing the
     * row stops it being offered. Nothing is subtracted for it: the gallons were
     * never sprayed, so a shed count is what brings the shelf back in line.
     */
    const handleDumpKept = async () => {
        if (!keptRow) return;
        try {
            const closed = await closeKeptMix(
                keptRow.id,
                keptRow.gallons,
                courseToday,
                null
            );
            const rows = await fetchOpenKeptMixes().catch(() => [] as KeptMix[]);
            setKeptMixes(rows);
            setKeptNote(
                closed
                    ? 'Kept mix closed. If it was dumped, clear the shelf with a shed count.'
                    : 'Kept mix changed on another screen.'
            );
        } catch {
            setKeptNote('Kept mix not closed. Try again.');
        }
    };

    const loadTemplate = (template: SprayMixTemplate) => {
        setMixName(template.name);
        if (template.tank_size_gal != null) setRecipeTankInput(String(template.tank_size_gal));
        if (template.gallons_per_acre != null) setRateInput(String(template.gallons_per_acre));
        setMixItems(
            (template.products ?? []).map((product) => ({
                productId: product.productId,
                // An old-shape row has no amount: the row then fails
                // parseRecipeProduct and says so, instead of reading 0.
                amount: product.amount != null ? String(product.amount) : '',
                unit: product.unit ?? (product.rateUnit ?? ''),
                basis: product.basis ?? '',
            }))
        );
        setShowLoadDropdown(false);
        setOverrode(false);
    };

    const perTankByProduct = useMemo(() => {
        return scriptedProducts.map((product) => {
            const parsed = parseRecipeProduct(product);
            if (!parsed.ok) return { productId: Number(product.productId), amount: null };
            try {
                return {
                    productId: parsed.productId,
                    amount: perTankAmount(parsed, recipeTank, ratePerAcre),
                };
            } catch {
                return { productId: parsed.productId, amount: null };
            }
        });
    }, [scriptedProducts, recipeTank, ratePerAcre]);

    /**
     * What a load is called. A load that starts from kept mix says so in the
     * same breath: the tank size is the tank, the mix is what has to be made
     * fresh. "Full tank 300 gal (mix 230 gal)" is the 70 kept plus 230 made up.
     */
    const describeLoad = (index: number, kind: 'full' | 'partial', gallons: number, freshGallons = gallons) => {
        if (kind === 'full') {
            return gallons > freshGallons
                ? `Full tank ${round2(gallons)} gal (mix ${round2(freshGallons)} gal)`
                : `Tank ${index + 1}`;
        }
        return gallons > freshGallons
            ? `Partial tank ${round2(gallons)} gal (mix ${round2(freshGallons)} gal)`
            : `Last load (${round2(gallons)} gal)`;
    };

    const handlePrintMixInstructions = () => {
        if (!plan.ok || plan.loads.length === 0) return;
        const today = new Date().toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
        });
        const time = new Date().toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
        });

        const nameFor = (productId: number) =>
            products.find((p) => p.id === productId)?.name ?? `Product ${productId}`;

        const headCells = plan.loads
            .map(
                (load, i) =>
                    `<th>${describeLoad(i, load.kind, load.gallons, load.freshGallons)}</th>`
            )
            .join('');

        const rows = plan.totals
            .map((total) => {
                const cells = plan.loads
                    .map((load) => {
                        const found = load.products.find((p) => p.productId === total.productId);
                        return `<td>${found ? `${round2(found.amount).toFixed(2)} ${found.unit}` : '—'}</td>`;
                    })
                    .join('');
                return `
                    <tr>
                        <td style="padding:8px 12px; border-bottom:1px solid #E0E4E8; font-weight:600;">${nameFor(total.productId)}</td>
                        ${cells}
                        <td style="padding:8px 12px; border-bottom:1px solid #E0E4E8; font-weight:700; color:#73A657;">${round2(total.amount).toFixed(2)} ${total.unit}</td>
                    </tr>`;
            })
            .join('');

        const keptLine =
            plan.keptCredited > 0 && keptRow !== null
                ? `Kept ${round2(plan.keptCredited)} gal of this mix from ${keptRow.kept_on} used in this load.`
                : '';
        // The hold goes on the sheet that hangs on the tank, not only on screen.
        const holdLine =
            mixHold.kind !== 'not_checked'
                ? `Tank hold: ${mixHold.label}${
                      mixHold.source?.wording ? ` - ${mixHold.source.wording}` : ''
                  }`
                : 'Tank hold: Not checked';

        const html = `<!DOCTYPE html><html><head><title>Mix Instructions</title>
            <style>
                body { font-family: Inter, Arial, sans-serif; padding: 40px; color: #2C3E50; }
                h1 { font-family: Outfit, Arial, sans-serif; font-size: 18px; text-transform: uppercase; letter-spacing: 0.15em; margin: 0 0 4px 0; }
                table { width: 100%; border-collapse: collapse; margin-top: 16px; }
                th { background: #73A657; color: white; padding: 8px 12px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; }
                .summary { display: flex; gap: 16px; margin-top: 16px; }
                .summary-box { flex: 1; text-align: center; padding: 12px; border: 1px solid #E0E4E8; }
                .summary-box .value { font-size: 24px; font-weight: 700; color: #73A657; }
                .summary-box .label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.1em; color: #7F8C8D; }
                .notes-box { margin-top: 24px; border: 1px solid #E0E4E8; padding: 16px; min-height: 80px; }
                .notes-box h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; margin: 0 0 8px 0; color: #7F8C8D; }
                .footer { margin-top: 24px; font-size: 10px; color: #BDC3C7; text-align: center; }
            </style>
        </head><body>
            <h1>Tank Mix Instructions</h1>
            <div style="font-size:12px; color:#7F8C8D;">${today} at ${time}${mixName ? ` — ${mixName}` : ''}</div>

            <div class="summary">
                <div class="summary-box">
                    <div class="value">${round2(plan.acres).toFixed(2)}</div>
                    <div class="label">Acres</div>
                </div>
                <div class="summary-box">
                    <div class="value">${round2(plan.gallonsMixed).toFixed(1)}</div>
                    <div class="label">Gallons Mixed</div>
                </div>
                <div class="summary-box">
                    <div class="value">${round2(plan.gallonsSprayed).toFixed(1)}</div>
                    <div class="label">Gallons Sprayed</div>
                </div>
                <div class="summary-box">
                    <div class="value">${plan.tankCount || '—'}</div>
                    <div class="label">Tanks</div>
                </div>
            </div>

            <table>
                <thead><tr><th>Product</th>${headCells}<th>Total applied</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>

            <div class="notes-box">
                <h3>Notes / Special Instructions</h3>
                ${keptLine !== '' ? `<p style="margin:0 0 6px 0;">${keptLine}</p>` : ''}
                <p style="margin:0;">${holdLine}</p>
            </div>

            <div class="footer">TurfSheet — Tank Mix Instructions — ${today}</div>
            <script>window.onload = function() { window.print(); }</script>
        </body></html>`;

        const printWindow = window.open('', '_blank');
        if (printWindow) {
            printWindow.document.write(html);
            printWindow.document.close();
        }
    };

    const handleRecord = () => {
        if (!onRecordApplication) return;
        if (!plan.ok || plan.totals.length === 0) return;

        const lines = plan.totals.map((total) => {
            const product = products.find((p) => p.id === total.productId);
            const item = mixItems.find((m) => Number(m.productId) === total.productId);
            const perTank = perTankByProduct.find((p) => p.productId === total.productId)?.amount ?? null;
            const unit = total.unit;
            return {
                product_name: product?.name ?? `Product ${total.productId}`,
                epa_registration_number: product?.epa_registration || '',
                active_ingredient: product?.active_ingredient || '',
                application_rate: item ? `${item.amount} ${item.unit} ${item.basis.replace('_', ' ')}` : '',
                rate_unit: unit,
                total_amount_used: `${round2(total.amount).toFixed(2)} ${unit}`,
                amount_per_tank:
                    perTank != null && recipeTank > 0
                        ? `${round2(perTank).toFixed(2)} ${unit} per ${recipeTank} gal`
                        : '',
                manufacturer: product?.manufacturer || '',
                epa_lot_number: '',
                rei_hours: product?.rei_hours != null ? String(product.rei_hours) : '',
                target_pest: '',
                method: product?.carrier_volume_gal === 0 ? 'granular' : 'spray',
                product_id: total.productId,
                total_used: String(round2(total.amount)),
                total_used_unit: unit,
            };
        });

        const methods = [...new Set(lines.map((l) => l.method).filter(Boolean))];
        const leftover = round2(plan.gallonsMixed - plan.gallonsSprayed);
        const acresText = round2(plan.acres);

        setPlannedHoles((prev) => (prev.length === 0 ? [...holes] : prev));
        setRecordedHoles((prev) => [...new Set([...prev, ...holes])].sort((a, b) => a - b));

        onRecordApplication({
            event: {
                area_applied: areaLabel.trim() || areaLabelFor(holes, surfaces),
                area_size: [
                    `${acresText} acres`,
                    `${round2(plan.gallonsMixed)} gal mixed`,
                    `${round2(plan.gallonsSprayed)} gal sprayed`,
                    `${leftover} gal left`,
                ].join(', '),
                method: methods.length === 1 ? methods[0] : methods[0] || 'spray',
                temperature: conditions?.temp_f?.toString() || '',
                wind_speed: conditions?.wind_mph?.toString() || '',
                wind_direction: conditions?.wind_direction || '',
                humidity: conditions?.humidity?.toString() || '',
                weather_conditions: conditions?.description || '',
                holes,
                surfaces,
                acres: String(acresText),
                gallons_mixed: String(round2(plan.gallonsMixed)),
                gallons_sprayed: String(round2(plan.gallonsSprayed)),
                tank_count: String(plan.tankCount),
                equipment_used: sprayers.find((s) => String(s.id) === sprayerId)?.name ?? '',
                // The kept gallons are a fact about this load, and the record is
                // where a person reading it later finds them.
                notes:
                    plan.keptCredited > 0 && keptRow !== null
                        ? `Kept ${round2(plan.keptCredited)} gal of this mix from ${keptRow.kept_on} used in this load.`
                        : '',
            },
            lines,
            mix: {
                tankGallons: recipeTank,
                gallonsPerAcre: ratePerAcre,
                products: scriptedProducts.map((p) => ({
                    productId: Number(p.productId),
                    amount: parseFloat(p.amount),
                    unit: p.unit,
                    basis: p.basis,
                })),
                // What the page needs to spend the kept row and to find it
                // again, worked out from the draft's own gallons.
                mixKey,
                templateName: mixName || null,
                loadTankGallons: tankGallons > 0 ? tankGallons : recipeTank,
                keptMixId: creditOn && keptRow !== null ? keptRow.id : null,
                keptGallons: plan.keptCredited,
            },
        });
    };

    const startNextRecord = () => {
        const left = remainingHoles(plannedHoles, recordedHoles);
        setHoles(left);
        setOverrode(false);
        setRecordedHoles([]);
        setPlannedHoles(left);
    };

    // ------------------------------------------------------------------
    // Stock check: needed for the planned holes against what the shed holds.
    //
    // It is a read-only comparison. A short product is flagged and never
    // blocks the plan, the print sheet or the record: the spray happened, or
    // is going to happen, and the count is what has to catch up.
    // ------------------------------------------------------------------
    const stockCheckRows: StockCheckRow[] = useMemo(() => {
        const totals = plan.ok ? plan.totals : [];
        if (totals.length === 0) return [];

        const needs: StockNeed[] = totals.map((total) => ({
            productId: total.productId,
            needed: total.amount,
            unit: total.unit,
        }));

        // A line the calculator could not read is listed so it reads as "not
        // counted" instead of silently disappearing from the check.
        for (let i = 0; i < productErrors.length; i++) {
            needs.push({ productId: null, needed: null, unit: null });
        }

        const rows: StockOnHandRow[] = onHandRows.map((row) => ({
            productId: row.product_id,
            onHand: Number(row.on_hand),
            stockUnit: row.stock_unit,
        }));
        const noMoves = onHandRows
            .filter((row) => Number(row.move_count) === 0)
            .map((row) => row.product_id);

        return stockCheck(needs, rows, noMoves);
    }, [plan, productErrors, onHandRows]);

    const shortCount = stockCheckRows.filter((row) => !row.notCounted && row.shortBy > 0).length;
    const notCountedCount = stockCheckRows.filter((row) => row.notCounted).length;

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <p className="text-text-secondary">Loading...</p>
            </div>
        );
    }

    const remaining = remainingHoles(plannedHoles, recordedHoles);
    const planOk = plan.ok ? plan : null;
    const planError = plan.ok ? null : plan.error;

    const holeShortcuts = () => {
        const all = Array.from({ length: holeCountNow }, (_, i) => i + 1);
        const rows: { label: string; holes: number[] }[] = [];
        if (holeCountNow >= 9) {
            rows.push({ label: 'Front 9', holes: all.slice(0, 9) });
            rows.push({
                label: holeCountNow === 27 ? 'Middle 9' : 'Back 9',
                holes: all.slice(9, 18),
            });
        }
        if (holeCountNow === 27) rows.push({ label: 'Back 9', holes: all.slice(18, 27) });
        rows.push({ label: `All ${holeCountNow}`, holes: all });
        return rows;
    };

    return (
        <div className="space-y-6">
            {/* Unreadable recipe rows: named, and nothing computed from them. */}
            {productErrors.length > 0 && (
                <div className="bg-red-50 border-2 border-red-300 p-4 space-y-2">
                    <div className="flex items-center gap-2">
                        <AlertTriangle className="w-5 h-5 text-red-600" />
                        <h4 className="font-heading font-black text-sm uppercase tracking-wider text-red-800">
                            This mix cannot be read
                        </h4>
                    </div>
                    {productErrors.map((row) => (
                        <p key={row.index} className="text-sm text-red-700 font-sans ml-7">
                            <span className="font-medium">{row.name}:</span> {row.error}
                        </p>
                    ))}
                    <p className="text-xs text-red-700 font-sans ml-7">
                        Nothing is computed for these rows. Enter an amount, a unit and a basis, and
                        the mix will calculate.
                    </p>
                </div>
            )}

            {weatherAlerts.length > 0 && (
                <div className="bg-red-50 border-2 border-red-300 p-4 space-y-2">
                    <div className="flex items-center gap-2">
                        <AlertTriangle className="w-5 h-5 text-red-600" />
                        <h4 className="font-heading font-black text-sm uppercase tracking-wider text-red-800">
                            Weather Alerts
                        </h4>
                    </div>
                    {weatherAlerts.map((alert, i) => (
                        <p key={i} className="text-sm text-red-700 font-sans ml-7">
                            <span className="font-medium">{alert.product}:</span> {alert.message}
                        </p>
                    ))}
                </div>
            )}

            {selectedProducts.filter((p) => p.warnings || p.signal_word).length > 0 && (
                <div className="space-y-3">
                    {selectedProducts
                        .filter((p) => p.warnings || p.signal_word)
                        .map((product) => (
                            <div
                                key={product.id}
                                className={`border-l-4 p-4 ${
                                    SIGNAL_COLORS[product.signal_word || 'CAUTION'] || SIGNAL_COLORS.CAUTION
                                }`}
                            >
                                <div className="flex items-start gap-3">
                                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                                    <div>
                                        <p className="font-heading font-black text-xs uppercase tracking-wider mb-1">
                                            {product.signal_word || 'CAUTION'} — {product.name}
                                        </p>
                                        {product.warnings && (
                                            <p className="text-xs font-sans leading-relaxed">
                                                {product.warnings}
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-4 mt-2">
                                            {product.max_wind_mph && (
                                                <span className="flex items-center gap-1 text-xs font-sans">
                                                    <Wind className="w-3 h-3" /> Max Wind:{' '}
                                                    {product.max_wind_mph} mph
                                                </span>
                                            )}
                                            {(product.min_temp_f || product.max_temp_f) && (
                                                <span className="flex items-center gap-1 text-xs font-sans">
                                                    <Thermometer className="w-3 h-3" />
                                                    Temp: {product.min_temp_f ? `${product.min_temp_f}°F` : '--'} to{' '}
                                                    {product.max_temp_f ? `${product.max_temp_f}°F` : '--'}
                                                </span>
                                            )}
                                            {product.rain_delay_hours && (
                                                <span className="flex items-center gap-1 text-xs font-sans">
                                                    <CloudRain className="w-3 h-3" /> Rain-free:{' '}
                                                    {product.rain_delay_hours}h
                                                </span>
                                            )}
                                            {product.rei_hours > 0 && (
                                                <span className="text-xs font-sans">
                                                    REI: {product.rei_hours}h
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                </div>
            )}

            {/* Header */}
            <div className="bg-panel-white border border-border-color p-8 shadow-sm space-y-8">
                <div className="flex flex-wrap items-center gap-3 pb-6 border-b border-border-color">
                    <div className="flex items-center gap-3 w-full md:w-auto shrink-0">
                        <Calculator className="w-5 h-5 text-turf-green" />
                        <h3 className="font-heading font-black text-sm uppercase tracking-wider text-text-primary">
                            Spray Mix Calculator
                        </h3>
                    </div>
                    {conditions && (
                        <span className="ml-0 md:ml-auto text-xs text-text-secondary font-sans flex flex-wrap items-center gap-3 mt-2 md:mt-0">
                            <span className="flex items-center gap-1">
                                <Thermometer className="w-3 h-3" /> {conditions.temp_f}°F
                            </span>
                            <span className="flex items-center gap-1">
                                <Wind className="w-3 h-3" /> {conditions.wind_mph} mph
                            </span>
                            <span className="flex items-center gap-1">
                                <Compass className="w-3 h-3" /> {conditions.wind_direction}
                            </span>
                            <span className="flex items-center gap-1">
                                <Droplets className="w-3 h-3" /> {conditions.humidity}%
                            </span>
                            <span>{conditions.description}</span>
                            <button
                                type="button"
                                onClick={fetchWeather}
                                className="text-text-secondary hover:text-turf-green transition-colors"
                                title="Refresh weather"
                            >
                                <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                        </span>
                    )}
                </div>

                {/* Template controls */}
                <div className="flex flex-wrap items-center gap-3 pb-6 border-b border-border-color">
                    <button
                        type="button"
                        onClick={resetMix}
                        className="bg-turf-green text-white px-5 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-turf-green-dark hover:-translate-y-0.5 transition-all duration-300 text-[0.7rem] uppercase tracking-[0.15em]"
                    >
                        <Plus className="w-3.5 h-3.5" />
                        New Mix
                    </button>
                    {templates.length > 0 && (
                        <>
                            {!showLoadDropdown ? (
                                <button
                                    type="button"
                                    onClick={() => setShowLoadDropdown(true)}
                                    className="bg-panel-white border border-border-color text-text-primary px-5 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                                >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                    Load Saved
                                </button>
                            ) : (
                                <div className="flex-1">
                                    <select
                                        autoFocus
                                        value=""
                                        onChange={(e) => {
                                            const template = templates.find(
                                                (t) => t.id === parseInt(e.target.value, 10)
                                            );
                                            if (template) loadTemplate(template);
                                        }}
                                        onBlur={() => setShowLoadDropdown(false)}
                                        className={inputClasses}
                                    >
                                        <option value="">Select a saved mix...</option>
                                        {templates.map((t) => (
                                            <option key={t.id} value={t.id}>
                                                {t.name}
                                                {t.description ? ` — ${t.description}` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </>
                    )}
                    {mixEmpty ? null : (
                        <button
                            type="button"
                            onClick={() => setShowSaveModal(true)}
                            className="bg-panel-white border border-border-color text-text-primary px-5 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em] ml-auto"
                        >
                            <Save className="w-3.5 h-3.5" />
                            Save Mix
                        </button>
                    )}
                </div>

                {/* Sprayer, recipe tank, water rate */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
                    <div>
                        <label className={labelClasses}>Sprayer</label>
                        <select
                            className={inputClasses}
                            value={sprayerId}
                            onChange={(e) => {
                                setSprayerIdInput(e.target.value);
                                // The chosen machine's own size and water rate
                                // win for the next mix.
                                setSprayerTankInput('');
                                setRecipeTankInput('');
                                setRateInput('');
                            }}
                        >
                            <option value="">Select a sprayer...</option>
                            {sprayers.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {s.name} — {s.tank_gallons} gal
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className={labelClasses}>Sprayer Tank (gal)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            className={inputClasses}
                            placeholder="e.g. 300"
                            value={sprayerTankGal}
                            onChange={(e) => setSprayerTankInput(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Recipe Tank (gal)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            className={inputClasses}
                            placeholder="e.g. 300"
                            value={recipeTankGal}
                            onChange={(e) => setRecipeTankInput(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Carrier (gal / acre)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.1"
                            className={inputClasses}
                            placeholder="e.g. 40"
                            value={gallonsPerAcre}
                            onChange={(e) => setRateInput(e.target.value)}
                        />
                    </div>
                </div>

                <div className="flex flex-wrap gap-3">
                    <button
                        type="button"
                        onClick={() => setShowSprayerManager(true)}
                        className="text-[0.7rem] font-heading font-black uppercase tracking-[0.15em] text-turf-green hover:text-turf-green-dark flex items-center gap-2"
                    >
                        <Truck className="w-3.5 h-3.5" /> Manage sprayers
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowAcreageEditor(true)}
                        className="text-[0.7rem] font-heading font-black uppercase tracking-[0.15em] text-turf-green hover:text-turf-green-dark flex items-center gap-2"
                    >
                        <Ruler className="w-3.5 h-3.5" /> Edit hole acreage
                    </button>
                </div>

                {/* Plan by holes */}
                <div className="space-y-4">
                    <div>
                        <label className={labelClasses}>Area / Location</label>
                        <input
                            type="text"
                            className={inputClasses}
                            placeholder="e.g. Front 9 fairways. Leave blank and the holes and surfaces are written out."
                            value={areaLabel}
                            onChange={(e) => setAreaLabel(e.target.value)}
                        />
                    </div>
                    <label className={labelClasses}>Holes</label>
                    <div className="flex flex-wrap gap-2">
                        {holeShortcuts().map((shortcut) => (
                            <button
                                key={shortcut.label}
                                type="button"
                                onClick={() => applyHoleSet(shortcut.holes)}
                                className="px-3 py-2 border border-border-color text-[0.7rem] font-heading font-black uppercase tracking-wider hover:bg-dashboard-bg transition-colors"
                            >
                                {shortcut.label}
                            </button>
                        ))}
                        {holeGroups.map((group) => (
                            <button
                                key={group.id}
                                type="button"
                                onClick={() => applyGroup(group)}
                                className="px-3 py-2 border border-turf-green/40 text-turf-green text-[0.7rem] font-heading font-black uppercase tracking-wider hover:bg-turf-green-light transition-colors"
                            >
                                {group.name}
                            </button>
                        ))}
                    </div>

                    <div className="flex flex-wrap gap-1">
                        {Array.from({ length: holeCountNow }, (_, i) => i + 1).map((hole) => {
                            const on = holes.includes(hole);
                            return (
                                <button
                                    key={hole}
                                    type="button"
                                    onClick={() => toggleHole(hole)}
                                    className={`w-9 h-9 border text-xs font-heading font-black transition-colors ${
                                        on
                                            ? 'bg-turf-green text-white border-turf-green'
                                            : 'bg-dashboard-bg border-border-color text-text-secondary hover:border-turf-green'
                                    }`}
                                >
                                    {hole}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap gap-2">
                        {SURFACES.map((surface) => {
                            const on = surfaces.includes(surface.key);
                            return (
                                <button
                                    key={surface.key}
                                    type="button"
                                    onClick={() => toggleSurface(surface.key)}
                                    className={`px-3 py-2 border text-[0.7rem] font-heading font-black uppercase tracking-wider transition-colors ${
                                        on
                                            ? 'bg-turf-green text-white border-turf-green'
                                            : 'bg-dashboard-bg border-border-color text-text-secondary hover:border-turf-green'
                                    }`}
                                >
                                    {surface.label}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary font-sans">
                        <span>
                            Selected acreage:{' '}
                            <span className="font-medium text-text-primary">
                                {round2(holeAcres).toFixed(2)} acres
                            </span>
                        </span>
                        <button
                            type="button"
                            onClick={saveGroup}
                            className="text-[0.7rem] font-heading font-black uppercase tracking-wider text-turf-green hover:text-turf-green-dark"
                        >
                            Save this group
                        </button>
                        {holeAcres === 0 && holes.length > 0 && (
                            <span>
                                No acreage is entered for these holes. Type gallons, tanks or acres below and
                                the plan still works.
                            </span>
                        )}
                    </div>
                </div>

                {/* Linked tanks / gallons / acres */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
                    <div>
                        <label className={labelClasses}>Tanks</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            className={inputClasses}
                            placeholder="e.g. 1.5"
                            value={tanksValue}
                            onChange={(e) => setTanksLinked(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Gallons Mixed</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            className={inputClasses}
                            placeholder="e.g. 450"
                            value={gallonsValue}
                            onChange={(e) => setGallonsLinked(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className={labelClasses}>Acres</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            className={inputClasses}
                            placeholder="e.g. 11.25"
                            value={acresValue}
                            onChange={(e) => setAcresLinked(e.target.value)}
                        />
                    </div>
                </div>

                {/* Products */}
                <div>
                    <label className={labelClasses}>Products to Mix</label>
                    <div className="space-y-4">
                        {mixItems.map((item, index) => (
                            <div
                                key={index}
                                className="grid grid-cols-12 gap-3 lg:gap-4 items-end border-b border-border-color pb-4 md:border-0 md:pb-0 mb-3 md:mb-0"
                            >
                                <div className="col-span-12 md:col-span-4">
                                    <select
                                        className={inputClasses}
                                        value={item.productId}
                                        onChange={(e) => handleProductSelect(index, e.target.value)}
                                    >
                                        <option value="">Select product...</option>
                                        {products.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name}
                                                {p.signal_word ? ` [${p.signal_word}]` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="col-span-4 md:col-span-2">
                                    <input
                                        type="number"
                                        step="0.0001"
                                        min="0"
                                        className={inputClasses}
                                        placeholder="Amount"
                                        value={item.amount}
                                        onChange={(e) => {
                                            const updated = [...mixItems];
                                            updated[index] = { ...updated[index], amount: e.target.value };
                                            setMixItems(updated);
                                        }}
                                    />
                                </div>
                                <div className="col-span-4 md:col-span-2">
                                    <select
                                        className={inputClasses}
                                        value={item.unit}
                                        onChange={(e) => {
                                            const updated = [...mixItems];
                                            updated[index] = { ...updated[index], unit: e.target.value };
                                            setMixItems(updated);
                                        }}
                                    >
                                        {UNITS.map((unit) => (
                                            <option key={unit} value={unit}>
                                                {unit}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="col-span-3 md:col-span-3">
                                    <select
                                        className={inputClasses}
                                        value={item.basis}
                                        onChange={(e) => {
                                            const updated = [...mixItems];
                                            updated[index] = { ...updated[index], basis: e.target.value };
                                            setMixItems(updated);
                                        }}
                                    >
                                        {BASES.map((basis) => (
                                            <option key={basis.key} value={basis.key}>
                                                {basis.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="col-span-1">
                                    <button
                                        type="button"
                                        onClick={() => removeMixItem(index)}
                                        className="w-full px-2 py-3 text-text-secondary hover:text-red-500 border border-border-color hover:border-red-300 transition-colors text-sm"
                                        disabled={mixItems.length <= 1}
                                    >
                                        &times;
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={addMixItem}
                        className="mt-3 text-sm text-turf-green hover:text-turf-green-dark font-heading font-black uppercase tracking-wider transition-colors"
                    >
                        + Add Another Product
                    </button>
                </div>

                {(mixErrorInline(planError, productErrors.length)) && (
                    <p className="text-sm text-red-700 font-sans">{planError}</p>
                )}
            </div>

            {/* Load table */}
            {planOk && planOk.totals.length > 0 && (
                <div className="bg-panel-white border border-border-color shadow-sm">
                    <div className="bg-turf-green px-6 py-4 flex items-center gap-3">
                        <FlaskConical className="w-5 h-5 text-white" />
                        <h3 className="text-white font-heading font-black text-sm uppercase tracking-[0.15em]">
                            Mix Summary
                        </h3>
                    </div>

                    <div className="p-6 space-y-6">
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                            <div className="text-center p-4 bg-turf-green-light border border-turf-green/20">
                                <p className="text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-1">
                                    Acres
                                </p>
                                <p className="text-2xl font-heading font-black text-text-primary">
                                    {round2(planOk.acres).toFixed(2)}
                                </p>
                            </div>
                            <div className="text-center p-4 bg-blue-50 border border-blue-200">
                                <p className="text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-1">
                                    Gallons Mixed
                                </p>
                                <p className="text-2xl font-heading font-black text-text-primary">
                                    {round2(planOk.gallonsMixed).toFixed(1)}
                                </p>
                            </div>
                            <div className="text-center p-4 bg-amber-50 border border-amber-200">
                                <p className="text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-1">
                                    Tanks
                                </p>
                                <p className="text-2xl font-heading font-black text-text-primary">
                                    {planOk.tankCount}
                                </p>
                                <p className="text-xs text-text-secondary">
                                    @ {tankGallons > 0 ? tankGallons : recipeTank} gal each
                                </p>
                            </div>
                            <div
                                className={`text-center p-4 border ${
                                    planOk.leftover < 0
                                        ? 'bg-red-50 border-red-200'
                                        : 'bg-dashboard-bg border-border-color'
                                }`}
                            >
                                <p className="text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-1">
                                    Left Over
                                </p>
                                <p className="text-2xl font-heading font-black text-text-primary">
                                    {round2(planOk.leftover).toFixed(1)}
                                </p>
                                <p className="text-xs text-text-secondary">
                                    {planOk.leftover < 0
                                        ? 'sprayed more than was mixed'
                                        : 'gallons not sprayed'}
                                </p>
                            </div>
                        </div>

                        {/* Tank hold: the strictest value among the products in
                            this mix. It warns and never disables anything. An
                            unchecked product keeps the panel neutral, and
                            neutral is never a green tick. */}
                        <div className={`border p-4 space-y-1 ${TANK_HOLD_TONE_CLASS[mixHold.tone]}`}>
                            <p className="text-[0.6rem] font-heading font-black uppercase tracking-widest">
                                Tank hold
                            </p>
                            <p className="text-sm font-heading font-black">{mixHold.label}</p>
                            <p className="text-xs font-sans leading-relaxed">{mixHold.detail}</p>
                            {mixHold.source?.wording &&
                                !mixHold.detail.includes(mixHold.source.wording) && (
                                    <p className="text-xs font-sans italic">
                                        &ldquo;{mixHold.source.wording}&rdquo;
                                        {mixHold.source.isRecommendation
                                            ? ' (label recommendation)'
                                            : ''}
                                    </p>
                                )}
                            {mixHold.source?.sourceUrl && (
                                <a
                                    href={mixHold.source.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-xs font-sans underline"
                                >
                                    Label source
                                </a>
                            )}
                            {tankHoldWarning(mixHold) !== null && (
                                <p className="text-xs font-sans font-medium">
                                    {tankHoldWarning(mixHold)}
                                </p>
                            )}
                            {keptAgeWarning !== null && (
                                <p className="text-xs font-sans font-medium">{keptAgeWarning}</p>
                            )}
                        </div>

                        {/* Kept mix from last time. An offer: unticking it mixes
                            fresh and leaves the row alone. */}
                        {keptRow !== null && (
                            <div className="border border-border-color bg-dashboard-bg p-4 space-y-2">
                                <label className="flex items-center gap-3 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        className="w-4 h-4 accent-turf-green"
                                        checked={creditOn}
                                        onChange={(e) =>
                                            setDeclinedKey(e.target.checked ? null : mixKey)
                                        }
                                    />
                                    <span className="text-sm font-sans text-text-primary">
                                        Use kept mix
                                    </span>
                                </label>
                                {creditOn && (
                                    <p className="text-xs font-sans text-text-secondary">
                                        Starting from {round2(keptRow.gallons)} gal kept from{' '}
                                        {keptRow.kept_on}: mixing fresh product for{' '}
                                        {round2(planOk.gallonsMixed - planOk.keptCredited)} gal.
                                    </p>
                                )}
                                {creditOn && planOk.keptRemaining > 0 && (
                                    <p className="text-xs font-sans text-text-secondary">
                                        {round2(planOk.keptRemaining)} gal stays kept.
                                    </p>
                                )}
                                {!creditOn && (
                                    <p className="text-xs font-sans text-text-secondary">
                                        Using fresh product; the kept row is left open.
                                    </p>
                                )}
                                <button
                                    type="button"
                                    onClick={handleDumpKept}
                                    className="text-[0.7rem] font-heading font-black uppercase tracking-[0.15em] text-text-secondary hover:text-red-700"
                                >
                                    No longer in the tank
                                </button>
                            </div>
                        )}

                        {/* What the last kept-mix write said. It sits outside the
                            kept block on purpose: closing the row removes that
                            block, and the answer to the click has to outlive it.
                            Dismissed by hand, or cleared when a new mix starts. */}
                        {keptNote !== null && (
                            <div className="border border-border-color bg-dashboard-bg p-4 flex items-start justify-between gap-3">
                                <p className="text-xs font-sans text-text-secondary">
                                    {keptNote}
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setKeptNote(null)}
                                    className="shrink-0 text-[0.65rem] font-heading font-black uppercase tracking-[0.15em] text-text-secondary hover:text-text-primary"
                                >
                                    Dismiss
                                </button>
                            </div>
                        )}

                        <div>
                            <h4 className="text-[0.65rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-3">
                                What Goes In Each Load
                            </h4>
                            <div className="border border-border-color overflow-x-auto">
                                <table className="w-full min-w-[600px]">
                                    <thead>
                                        <tr className="bg-dashboard-bg text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                            <th className="text-left px-4 py-2">Product</th>
                                            {planOk.loads.map((load, i) => (
                                                <th key={i} className="text-left px-4 py-2">
                                                    {describeLoad(
                                                        i,
                                                        load.kind,
                                                        load.gallons,
                                                        load.freshGallons
                                                    )}
                                                </th>
                                            ))}
                                            <th className="text-left px-4 py-2">Total applied</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {planOk.totals.map((total) => (
                                            <tr key={`${total.productId}-${total.unit}`} className="border-t border-border-color">
                                                <td className="px-4 py-3 text-sm font-sans font-medium text-text-primary">
                                                    {products.find((p) => p.id === total.productId)?.name ??
                                                        `Product ${total.productId}`}
                                                </td>
                                                {planOk.loads.map((load, i) => {
                                                    const found = load.products.find(
                                                        (p) => p.productId === total.productId && p.unit === total.unit
                                                    );
                                                    return (
                                                        <td key={i} className="px-4 py-3 text-sm font-sans text-text-secondary">
                                                            {found
                                                                ? `${round2(found.amount).toFixed(2)} ${found.unit}`
                                                                : '—'}
                                                        </td>
                                                    );
                                                })}
                                                <td className="px-4 py-3 text-sm font-sans font-medium text-turf-green">
                                                    {round2(total.amount).toFixed(2)} {total.unit}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Stock check: needed against on hand. Never blocks anything. */}
                        {stockCheckRows.length > 0 && (
                            <div>
                                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                                    <h4 className="text-[0.65rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                        Stock check
                                    </h4>
                                    <p className="text-xs font-sans text-text-secondary">
                                        Needed for the {holes.length} hole{holes.length === 1 ? '' : 's'} in this
                                        plan, against what the shed holds.
                                    </p>
                                </div>
                                <div className="border border-border-color overflow-x-auto">
                                    <table className="w-full min-w-[620px]">
                                        <thead>
                                            <tr className="bg-dashboard-bg text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                                <th className="text-left px-4 py-2">Product</th>
                                                <th className="text-left px-4 py-2">Needed</th>
                                                <th className="text-left px-4 py-2">On hand</th>
                                                <th className="text-left px-4 py-2">Short by</th>
                                                <th className="text-left px-4 py-2">Stock</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {stockCheckRows.map((row, i) => {
                                                const product =
                                                    row.productId === null
                                                        ? undefined
                                                        : products.find((p) => p.id === row.productId);
                                                const unit = product?.stock_unit ?? 'lbs';
                                                const short = !row.notCounted && row.shortBy > 0;
                                                return (
                                                    <tr
                                                        key={`${row.productId ?? 'no-product'}-${i}`}
                                                        className={`border-t border-border-color ${
                                                            short ? 'bg-red-50' : ''
                                                        }`}
                                                    >
                                                        <td className="px-4 py-3 text-sm font-sans font-medium text-text-primary">
                                                            {product?.name ?? 'Line without a product'}
                                                        </td>
                                                        <td className="px-4 py-3 text-sm font-sans text-text-secondary">
                                                            {row.notCounted
                                                                ? 'not counted'
                                                                : `${round2(row.needed).toFixed(2)} ${unit}`}
                                                        </td>
                                                        <td className="px-4 py-3 text-sm font-sans text-text-secondary">
                                                            {row.notCounted
                                                                ? '—'
                                                                : formatOnHand(
                                                                      row.onHand,
                                                                      product?.package_size,
                                                                      product?.package_name,
                                                                      unit
                                                                  )}
                                                        </td>
                                                        <td
                                                            className={`px-4 py-3 text-sm font-sans ${
                                                                short
                                                                    ? 'font-heading font-black text-red-700'
                                                                    : 'text-text-secondary'
                                                            }`}
                                                        >
                                                            {row.notCounted
                                                                ? '—'
                                                                : short
                                                                  ? `${round2(row.shortBy).toFixed(2)} ${unit}`
                                                                  : 'Covered'}
                                                        </td>
                                                        <td className="px-4 py-3">
                                                            <span
                                                                className={`text-[0.6rem] font-heading font-black uppercase tracking-[0.1em] ${
                                                                    short
                                                                        ? 'text-red-700'
                                                                        : row.notCounted
                                                                          ? 'text-amber-700'
                                                                          : 'text-turf-green'
                                                                }`}
                                                            >
                                                                {short
                                                                    ? 'Short'
                                                                    : row.notCounted
                                                                      ? 'Not counted'
                                                                      : 'OK'}
                                                            </span>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                <div className="mt-3 space-y-1">
                                    <p className="text-sm font-sans text-text-primary">
                                        {shortCount === 0
                                            ? 'What is on hand covers this plan.'
                                            : `${shortCount} product${
                                                  shortCount === 1 ? '' : 's'
                                              } short for this plan.`}
                                    </p>
                                    {notCountedCount > 0 && (
                                        <p className="text-xs font-sans text-amber-800">
                                            {notCountedCount} line{notCountedCount === 1 ? '' : 's'} not counted:
                                            no product, no numeric total, a unit that cannot be compared with the
                                            shelf, or no shed count yet.
                                        </p>
                                    )}
                                    <p className="text-xs font-sans text-text-secondary">
                                        A short product never blocks the plan or the record. The spray happened:
                                        the count is what catches up.
                                    </p>
                                </div>
                            </div>
                        )}

                        <div className="flex flex-wrap justify-end gap-3 pt-2">
                            <button
                                type="button"
                                onClick={handlePrintMixInstructions}
                                className="bg-panel-white border border-border-color text-text-primary px-6 py-3 shadow-sm flex items-center justify-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em] w-full sm:w-auto"
                            >
                                <Printer className="w-3.5 h-3.5" />
                                Print Mix Sheet
                            </button>
                            {onRecordApplication && (
                                <button
                                    type="button"
                                    onClick={handleRecord}
                                    className="bg-turf-green text-white px-6 py-3 shadow-sm flex items-center justify-center gap-2 font-heading font-black hover:bg-turf-green-dark hover:-translate-y-0.5 transition-all duration-300 text-[0.7rem] uppercase tracking-[0.15em] w-full sm:w-auto"
                                >
                                    <ClipboardList className="w-3.5 h-3.5" />
                                    Record This Application
                                </button>
                            )}
                        </div>

                        {remaining.length > 0 && recordedHoles.length > 0 && (
                            <div className="border border-border-color bg-dashboard-bg p-4 space-y-2">
                                <p className="text-sm font-sans text-text-primary">
                                    {recordedHoles.length} hole{recordedHoles.length === 1 ? '' : 's'} recorded.{' '}
                                    {remaining.length} left of this plan: {holeRanges(remaining)}.
                                </p>
                                <button
                                    type="button"
                                    onClick={startNextRecord}
                                    className="text-[0.7rem] font-heading font-black uppercase tracking-[0.15em] text-turf-green hover:text-turf-green-dark"
                                >
                                    Start next record
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {planOk && planOk.totals.length === 0 && (
                <p className="text-sm text-text-secondary font-sans">
                    Pick at least one product to plan this mix.
                </p>
            )}

            {dry && planOk && (
                <p className="text-xs text-text-secondary font-sans">
                    This mix adds no water: amounts are scaled by tanks or acres, and no gallons are
                    recorded.
                </p>
            )}

            <HoleAcreageEditor
                open={showAcreageEditor}
                onClose={() => setShowAcreageEditor(false)}
                holeCount={holeCountNow}
                acreage={acreage}
                onSaved={fetchAcreage}
            />

            <SprayerManager
                open={showSprayerManager}
                onClose={() => setShowSprayerManager(false)}
                sprayers={sprayers}
                onSaved={fetchSprayers}
            />

            {showSaveModal && (
                <div className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center">
                    <div className="bg-panel-white p-8 w-full max-w-md shadow-xl">
                        <h3 className="text-sm font-heading font-black uppercase tracking-widest mb-6">
                            Save Mix Template
                        </h3>
                        <div className="space-y-4">
                            <div>
                                <label className={labelClasses}>Template Name *</label>
                                <input
                                    value={templateName}
                                    onChange={(e) => setTemplateName(e.target.value)}
                                    placeholder="e.g. Greens Weekly"
                                    className={inputClasses}
                                />
                            </div>
                            <div>
                                <label className={labelClasses}>Description</label>
                                <input
                                    value={templateDesc}
                                    onChange={(e) => setTemplateDesc(e.target.value)}
                                    placeholder="Optional notes"
                                    className={inputClasses}
                                />
                            </div>
                        </div>
                        <div className="flex gap-4 mt-6">
                            <button
                                type="button"
                                onClick={() => {
                                    setShowSaveModal(false);
                                    setTemplateName('');
                                    setTemplateDesc('');
                                }}
                                className="flex-1 px-6 py-4 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={!templateName.trim()}
                                onClick={async () => {
                                    const { error } = await supabase.from('spray_mix_templates').insert([
                                        {
                                            name: templateName.trim(),
                                            description: templateDesc.trim() || null,
                                            tank_size_gal: recipeTank > 0 ? recipeTank : null,
                                            gallons_per_acre: ratePerAcre > 0 ? ratePerAcre : null,
                                            products: scriptedProducts.map((p) => ({
                                                productId: Number(p.productId),
                                                amount: parseFloat(p.amount),
                                                unit: p.unit,
                                                basis: p.basis,
                                            })),
                                        },
                                    ]);
                                    if (error) {
                                        window.alert(`The mix was not saved: ${error.message}`);
                                        return;
                                    }
                                    await fetchTemplates();
                                    setShowSaveModal(false);
                                    setTemplateName('');
                                    setTemplateDesc('');
                                }}
                                className="flex-1 px-6 py-4 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm disabled:opacity-50"
                            >
                                Save Template
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * The inline error line is for a plan refusal that is not already on screen as
 * a product row error. Showing both would say the same thing twice.
 */
function mixErrorInline(planError: string | null, rowErrorCount: number): boolean {
    return planError !== null && rowErrorCount === 0;
}
