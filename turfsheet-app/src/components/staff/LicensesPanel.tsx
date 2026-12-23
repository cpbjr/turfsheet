import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Camera, Check, FileText, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
    LICENSE_TYPES,
    creditPace,
    creditsForLicense,
    formatCredits,
    formatDateLabel,
    licensePeriod,
    licenseSaveErrorMessage,
    licenseStatusInfo,
    totalCredits,
} from '../../lib/licenses';
import type {
    CreditRowLike,
    LicenseRowLike,
    LicenseType,
    PhotoDraftKind,
    StaffNameLike,
} from '../../lib/licenses';
import type { Staff } from '../../types';

const LICENSE_PHOTO_BUCKET = 'license-photos';

const inputClasses =
    'bg-panel-white border border-border-color px-3 py-2 text-sm focus:border-turf-green outline-none transition-colors font-sans w-full';
const labelClasses =
    'text-[0.6rem] font-heading font-black uppercase tracking-[0.15em] text-text-secondary';
const buttonPrimary =
    'bg-turf-green text-white px-5 py-2.5 font-heading font-black uppercase tracking-[0.15em] text-[0.65rem] hover:bg-turf-green-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2';
const buttonQuiet =
    'border border-border-color px-4 py-2 font-heading font-black uppercase tracking-[0.15em] text-[0.6rem] text-text-secondary hover:text-turf-green hover:border-turf-green transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2';

/** One row of turfsheet.license_photo_drafts, as the page reads it. */
interface PhotoDraftRow {
    id: number | string;
    staff_id: number | string;
    license_id: number | string | null;
    kind: PhotoDraftKind;
    photo_path: string;
    created_at: string;
}

interface LicensesPanelProps {
    staff: Staff;
    staffMembers: Staff[];
}

interface LicenseFormState {
    license_type: LicenseType;
    license_number: string;
    categories: string;
    issue_date: string;
    period_start: string;
    period_end: string;
    credits_required: string;
    supervising_professional_id: string;
}

interface CreditFormState {
    license_id: string;
    seminar_date: string;
    title: string;
    sponsor: string;
    credits: string;
}

function emptyLicenseForm(): LicenseFormState {
    return {
        license_type: 'professional',
        license_number: '',
        categories: '',
        issue_date: '',
        period_start: '',
        period_end: '',
        credits_required: '0',
        supervising_professional_id: '',
    };
}

function emptyCreditForm(licenseId: number | string): CreditFormState {
    return {
        license_id: String(licenseId),
        seminar_date: '',
        title: '',
        sponsor: '',
        credits: '',
    };
}

function parseCategories(text: string): string[] {
    return text
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry !== '');
}

function categoriesText(categories: string[] | null | undefined): string {
    return Array.isArray(categories) ? categories.join(', ') : '';
}

/** The file extension the bucket path ends in, defaulted rather than guessed wrong. */
function fileExtension(name: string): string {
    const match = name.match(/\.([A-Za-z0-9]+)$/);
    return match ? match[1].toLowerCase() : 'jpg';
}

export default function LicensesPanel({ staff, staffMembers }: LicensesPanelProps) {
    const staffId = Number(staff.id);
    const [licenses, setLicenses] = useState<LicenseRowLike[]>([]);
    const [creditRows, setCreditRows] = useState<CreditRowLike[]>([]);
    const [drafts, setDrafts] = useState<PhotoDraftRow[]>([]);
    const [professionalHolders, setProfessionalHolders] = useState<string[]>([]);
    const [currentStaffId, setCurrentStaffId] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const [licenseFormOpen, setLicenseFormOpen] = useState(false);
    const [editingLicenseId, setEditingLicenseId] = useState<number | string | null>(null);
    const [licenseForm, setLicenseForm] = useState<LicenseFormState>(emptyLicenseForm);
    const [licenseFormError, setLicenseFormError] = useState<string | null>(null);

    const [creditForm, setCreditForm] = useState<CreditFormState | null>(null);
    const [creditFormError, setCreditFormError] = useState<string | null>(null);

    /** The draft that a Confirm button is standing behind, by target row. */
    const [pendingDrafts, setPendingDrafts] = useState<Record<string, string>>({});
    const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

    const today = useMemo(() => {
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${now.getFullYear()}-${month}-${day}`;
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            // Who the signed-in login is, straight from the database. It decides
            // one thing: whether this person may draft a photo of their own. The
            // draft table's insert policy is own rows only, so a Superintendent
            // opening someone else's record sees the photo status and no draft
            // control, rather than a button that RLS would refuse.
            const { data: me, error: meError } = await supabase.rpc('current_staff_id');
            if (meError) throw meError;
            setCurrentStaffId(me === null || me === undefined ? null : Number(me));

            const { data: licenseData, error: licenseError } = await supabase
                .from('applicator_licenses')
                .select('*')
                .eq('staff_id', staffId)
                .order('issue_date', { ascending: false });
            if (licenseError) throw licenseError;

            const rows = (licenseData ?? []) as LicenseRowLike[];
            setLicenses(rows);

            const ids = rows.map((row) => row.id);
            if (ids.length > 0) {
                const { data: creditData, error: creditError } = await supabase
                    .from('license_credits')
                    .select('*')
                    .in('license_id', ids)
                    .order('seminar_date', { ascending: false });
                if (creditError) throw creditError;
                setCreditRows((creditData ?? []) as CreditRowLike[]);
            } else {
                setCreditRows([]);
            }

            const { data: draftData, error: draftError } = await supabase
                .from('license_photo_drafts')
                .select('*')
                .eq('staff_id', staffId)
                .order('created_at', { ascending: false });
            if (draftError) throw draftError;
            setDrafts((draftData ?? []) as PhotoDraftRow[]);

            // Every professional license the signed-in person may read, for the
            // supervising professional picker. A Superintendent sees the whole
            // crew here; an applicator sees only their own row, so the picker can
            // be empty for them and the picker says so.
            const { data: professionals, error: professionalError } = await supabase
                .from('applicator_licenses')
                .select('staff_id, license_type')
                .eq('license_type', 'professional');
            if (professionalError) throw professionalError;
            setProfessionalHolders(
                ((professionals ?? []) as { staff_id: number | string }[]).map((row) =>
                    String(row.staff_id)
                )
            );
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The license records could not be loaded.');
        } finally {
            setLoading(false);
        }
    }, [staffId]);

    useEffect(() => {
        load();
    }, [load]);

    const staffForPicker: StaffNameLike[] = useMemo(
        () =>
            staffMembers.map((person) => ({
                id: person.id,
                name: person.name,
                role: person.role,
            })),
        [staffMembers]
    );

    const supervisorName = (id: number | string | null | undefined): string => {
        if (id === null || id === undefined) return '';
        const person = staffForPicker.find((entry) => String(entry.id) === String(id));
        return person ? person.name : `staff ${id}`;
    };

    const supervisorOptions = useMemo(() => {
        const options: StaffNameLike[] = [];
        for (const holderId of professionalHolders) {
            if (holderId === String(staffId)) continue;
            const person = staffForPicker.find((entry) => String(entry.id) === holderId);
            if (person) options.push(person);
        }
        return options.sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        );
    }, [professionalHolders, staffForPicker, staffId]);

    /** The supervisor already on the row being edited, so an edit never drops it. */
    const currentSupervisor = useMemo(() => {
        const id = licenseForm.supervising_professional_id;
        if (id === '' || id === null || id === undefined) return null;
        const person = staffForPicker.find((entry) => String(entry.id) === String(id));
        return person ?? { id, name: `staff ${id}` };
    }, [licenseForm.supervising_professional_id, staffForPicker]);

    const supervisorSelectOptions = useMemo(() => {
        if (!currentSupervisor) return supervisorOptions;
        if (supervisorOptions.some((person) => String(person.id) === String(currentSupervisor.id))) {
            return supervisorOptions;
        }
        return [currentSupervisor, ...supervisorOptions];
    }, [currentSupervisor, supervisorOptions]);

    // ---------------------------------------------------------------------
    // The license form
    // ---------------------------------------------------------------------

    const openNewLicense = () => {
        setEditingLicenseId(null);
        setLicenseForm(emptyLicenseForm());
        setLicenseFormError(null);
        setLicenseFormOpen(true);
    };

    const openEditLicense = (license: LicenseRowLike) => {
        setEditingLicenseId(license.id);
        setLicenseForm({
            license_type: String(license.license_type).toLowerCase() as LicenseType,
            license_number: license.license_number ?? '',
            categories: categoriesText(license.categories),
            issue_date: license.issue_date ? String(license.issue_date).slice(0, 10) : '',
            period_start: license.period_start ? String(license.period_start).slice(0, 10) : '',
            period_end: license.period_end ? String(license.period_end).slice(0, 10) : '',
            credits_required: String(license.credits_required ?? 0),
            supervising_professional_id: license.supervising_professional_id
                ? String(license.supervising_professional_id)
                : '',
        });
        setLicenseFormError(null);
        setLicenseFormOpen(true);
    };

    /**
     * Picking a type or an issue date prefills the period from
     * turfsheet.license_period(), the same rule card 1a put in SQL. The dates
     * stay editable afterwards, because a card can be reissued with dates the
     * state chose, and the form shows exactly what will be saved.
     */
    const applyPeriodPrefill = (type: string, issueDate: string) => {
        const period = licensePeriod(type, issueDate);
        setLicenseForm((current) => ({
            ...current,
            period_start: period.period_start ?? '',
            period_end: period.period_end ?? '',
            credits_required: String(period.credits_required),
            supervising_professional_id:
                String(type).toLowerCase() === 'apprentice'
                    ? current.supervising_professional_id
                    : '',
        }));
    };

    const saveLicense = async () => {
        setLicenseFormError(null);
        const number = licenseForm.license_number.trim();
        if (number === '') {
            setLicenseFormError('A license number is required.');
            return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(licenseForm.issue_date)) {
            setLicenseFormError('An issue date is required.');
            return;
        }

        const payload = {
            staff_id: staffId,
            license_type: licenseForm.license_type,
            license_number: number,
            categories: parseCategories(licenseForm.categories),
            issue_date: licenseForm.issue_date,
            period_start: licenseForm.period_start || null,
            period_end: licenseForm.period_end || null,
            credits_required: Number(licenseForm.credits_required || 0),
            supervising_professional_id:
                licenseForm.license_type === 'apprentice' &&
                licenseForm.supervising_professional_id !== ''
                    ? Number(licenseForm.supervising_professional_id)
                    : null,
        };

        setBusy(true);
        try {
            if (editingLicenseId === null) {
                const { error: insertError } = await supabase
                    .from('applicator_licenses')
                    .insert([payload]);
                if (insertError) throw insertError;
                setNotice(`License ${number} saved.`);
            } else {
                const { error: updateError } = await supabase
                    .from('applicator_licenses')
                    .update(payload)
                    .eq('id', editingLicenseId);
                if (updateError) throw updateError;
                setNotice(`License ${number} updated.`);
            }
            setLicenseFormOpen(false);
            setEditingLicenseId(null);
            setLicenseForm(emptyLicenseForm());
            await load();
        } catch (err) {
            setLicenseFormError(
                licenseSaveErrorMessage(err, supervisorName(payload.supervising_professional_id))
            );
        } finally {
            setBusy(false);
        }
    };

    // ---------------------------------------------------------------------
    // The credit form
    // ---------------------------------------------------------------------

    const saveCredit = async () => {
        if (!creditForm) return;
        setCreditFormError(null);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(creditForm.seminar_date)) {
            setCreditFormError('A seminar date is required.');
            return;
        }
        if (creditForm.title.trim() === '') {
            setCreditFormError('A seminar title is required.');
            return;
        }
        const credits = Number(creditForm.credits);
        if (!Number.isFinite(credits) || credits < 0) {
            setCreditFormError('Credits must be a number of zero or more.');
            return;
        }

        setBusy(true);
        try {
            const { error: insertError } = await supabase.from('license_credits').insert([
                {
                    license_id: Number(creditForm.license_id),
                    seminar_date: creditForm.seminar_date,
                    title: creditForm.title.trim(),
                    sponsor: creditForm.sponsor.trim() === '' ? null : creditForm.sponsor.trim(),
                    credits,
                },
            ]);
            if (insertError) throw insertError;
            setNotice(`Credit saved: ${creditForm.title.trim()}.`);
            setCreditForm(null);
            await load();
        } catch (err) {
            setCreditFormError(
                err instanceof Error ? err.message : 'The credit was not saved.'
            );
        } finally {
            setBusy(false);
        }
    };

    // ---------------------------------------------------------------------
    // Photos: the draft row, then Confirm (plan decision D6)
    // ---------------------------------------------------------------------

    const targetKey = (kind: PhotoDraftKind, rowId: number | string | null) =>
        `${kind}:${rowId === null ? 'none' : rowId}`;

    /**
     * Store the bytes in the private bucket, then write the draft row. Nothing
     * touches the license or the credit yet: the Confirm button is the step that
     * promotes the path onto the record, and the draft stays behind as the
     * record of what arrived.
     */
    const attachPhoto = async (
        file: File,
        kind: PhotoDraftKind,
        licenseId: number | string,
        confirmTargetId: number | string
    ) => {
        setError(null);
        setNotice(null);
        setBusy(true);
        try {
            const path = `${staffId}/${licenseId}/${kind}-${Date.now()}.${fileExtension(file.name)}`;
            const { error: uploadError } = await supabase.storage
                .from(LICENSE_PHOTO_BUCKET)
                .upload(path, file, { upsert: false, contentType: file.type || undefined });
            if (uploadError) throw uploadError;

            const { error: draftError } = await supabase
                .from('license_photo_drafts')
                .insert([
                    {
                        staff_id: staffId,
                        license_id: Number(licenseId),
                        kind,
                        photo_path: path,
                    },
                ]);
            if (draftError) throw draftError;

            setPendingDrafts((current) => ({
                ...current,
                [targetKey(kind, confirmTargetId)]: path,
            }));
            setNotice('Draft saved. Confirm it to put the photo on the record.');
            await load();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The photo was not stored.');
        } finally {
            setBusy(false);
        }
    };

    const confirmPhoto = async (
        kind: PhotoDraftKind,
        licenseId: number | string,
        confirmTargetId: number | string
    ) => {
        const path = pendingDrafts[targetKey(kind, confirmTargetId)];
        if (!path) return;
        setError(null);
        setBusy(true);
        try {
            // A certificate belongs to the credit row the Confirm was pressed on.
            // A card belongs to the license. The draft row's license_id names the
            // license either way, so the target is the button the person pressed.
            if (kind === 'certificate') {
                const { error: updateError } = await supabase
                    .from('license_credits')
                    .update({ certificate_photo: path })
                    .eq('id', confirmTargetId);
                if (updateError) throw updateError;
            } else {
                const { error: updateError } = await supabase
                    .from('applicator_licenses')
                    .update({ card_photo: path })
                    .eq('id', licenseId);
                if (updateError) throw updateError;
            }

            setPendingDrafts((current) => {
                const next = { ...current };
                delete next[targetKey(kind, confirmTargetId)];
                return next;
            });
            setNotice('Photo confirmed and placed on the record.');
            await load();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The photo was not confirmed.');
        } finally {
            setBusy(false);
        }
    };

    const openPhoto = async (path: string) => {
        setError(null);
        const { data, error: signError } = await supabase.storage
            .from(LICENSE_PHOTO_BUCKET)
            .createSignedUrl(path, 300);
        if (signError || !data?.signedUrl) {
            setError(signError?.message || 'The photo could not be opened.');
            return;
        }
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    };

    // ---------------------------------------------------------------------
    // Render
    // ---------------------------------------------------------------------

    const isOwnRecord = currentStaffId !== null && Number(currentStaffId) === staffId;

    const renderPhotoCell = (
        kind: PhotoDraftKind,
        licenseId: number | string,
        confirmTargetId: number | string,
        currentPath: string | null | undefined,
        label: string
    ) => {
        const key = targetKey(kind, confirmTargetId);
        const pending = pendingDrafts[key];
        return (
            <div className="flex flex-col gap-1">
                <span className={labelClasses}>{label}</span>
                {currentPath ? (
                    <button
                        type="button"
                        onClick={() => openPhoto(currentPath)}
                        className="text-xs text-turf-green underline text-left font-sans"
                    >
                        photo on record, open
                    </button>
                ) : (
                    <span className="text-xs text-text-muted font-sans">no photo on record</span>
                )}
                {!isOwnRecord ? (
                    <span className="text-[0.6rem] text-text-muted font-sans">
                        A {label.toLowerCase()} draft is added by the person it belongs to, and
                        confirmed from there.
                    </span>
                ) : (
                    <>
                        <input
                            ref={(element) => {
                                fileInputs.current[key] = element;
                            }}
                            type="file"
                            accept="image/*,application/pdf"
                            className="hidden"
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = '';
                                if (file) attachPhoto(file, kind, licenseId, confirmTargetId);
                            }}
                        />
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => fileInputs.current[key]?.click()}
                                className={buttonQuiet}
                            >
                                <Camera className="w-3.5 h-3.5" />
                                Add draft
                            </button>
                            {pending && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => confirmPhoto(kind, licenseId, confirmTargetId)}
                                    className={buttonPrimary}
                                >
                                    <Check className="w-3.5 h-3.5" />
                                    Confirm
                                </button>
                            )}
                        </div>
                        {pending && (
                            <span className="text-[0.65rem] text-text-muted font-sans break-all">
                                draft: {pending}
                            </span>
                        )}
                    </>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border-color pb-4">
                <div>
                    <h3 className="text-base font-heading font-black uppercase tracking-tight text-text-primary flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-turf-green" />
                        Licenses and credits
                    </h3>
                    <p className="text-xs text-text-secondary font-sans">
                        {staff.name} · {licenses.length} license{licenses.length === 1 ? '' : 's'} ·{' '}
                        {creditRows.length} credit{creditRows.length === 1 ? '' : 's'}
                    </p>
                </div>
                <button type="button" onClick={openNewLicense} className={buttonPrimary}>
                    <Plus className="w-4 h-4" />
                    Add license
                </button>
            </div>

            {error && (
                <p className="text-xs text-red-600 font-sans border border-red-200 bg-red-50 px-3 py-2">
                    {error}
                </p>
            )}
            {notice && (
                <p className="text-xs text-turf-green font-sans border border-turf-green/30 bg-dashboard-bg px-3 py-2">
                    {notice}
                </p>
            )}

            {licenseFormOpen && (
                <div className="border border-border-color bg-panel-white p-4 space-y-4">
                    <h4 className="text-[0.7rem] font-heading font-black uppercase tracking-[0.15em] text-text-primary">
                        {editingLicenseId === null ? 'New license' : 'Edit license'}
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Type</span>
                            <select
                                className={inputClasses}
                                value={licenseForm.license_type}
                                onChange={(event) => {
                                    const type = event.target.value as LicenseType;
                                    setLicenseForm((current) => ({ ...current, license_type: type }));
                                    applyPeriodPrefill(type, licenseForm.issue_date);
                                }}
                            >
                                {LICENSE_TYPES.map((entry) => (
                                    <option key={entry.value} value={entry.value}>
                                        {entry.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>License number</span>
                            <input
                                className={inputClasses}
                                value={licenseForm.license_number}
                                onChange={(event) =>
                                    setLicenseForm((current) => ({
                                        ...current,
                                        license_number: event.target.value,
                                    }))
                                }
                                placeholder="ID-PA-1001"
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Categories, comma separated</span>
                            <input
                                className={inputClasses}
                                value={licenseForm.categories}
                                onChange={(event) =>
                                    setLicenseForm((current) => ({
                                        ...current,
                                        categories: event.target.value,
                                    }))
                                }
                                placeholder="turf, aquatic"
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Issue date</span>
                            <input
                                type="date"
                                className={inputClasses}
                                value={licenseForm.issue_date}
                                onChange={(event) => {
                                    const issue = event.target.value;
                                    setLicenseForm((current) => ({ ...current, issue_date: issue }));
                                    applyPeriodPrefill(licenseForm.license_type, issue);
                                }}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Period start</span>
                            <input
                                type="date"
                                className={inputClasses}
                                value={licenseForm.period_start}
                                onChange={(event) =>
                                    setLicenseForm((current) => ({
                                        ...current,
                                        period_start: event.target.value,
                                    }))
                                }
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Period end</span>
                            <input
                                type="date"
                                className={inputClasses}
                                value={licenseForm.period_end}
                                onChange={(event) =>
                                    setLicenseForm((current) => ({
                                        ...current,
                                        period_end: event.target.value,
                                    }))
                                }
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className={labelClasses}>Credits required</span>
                            <input
                                type="number"
                                min="0"
                                step="1"
                                className={inputClasses}
                                value={licenseForm.credits_required}
                                onChange={(event) =>
                                    setLicenseForm((current) => ({
                                        ...current,
                                        credits_required: event.target.value,
                                    }))
                                }
                            />
                        </label>
                        {licenseForm.license_type === 'apprentice' && (
                            <label className="flex flex-col gap-1">
                                <span className={labelClasses}>Supervising professional</span>
                                <select
                                    className={inputClasses}
                                    value={licenseForm.supervising_professional_id}
                                    onChange={(event) =>
                                        setLicenseForm((current) => ({
                                            ...current,
                                            supervising_professional_id: event.target.value,
                                        }))
                                    }
                                >
                                    <option value="">Not recorded</option>
                                    {supervisorSelectOptions.map((person) => (
                                        <option key={String(person.id)} value={String(person.id)}>
                                            {person.name}
                                        </option>
                                    ))}
                                </select>
                                <span className="text-[0.6rem] text-text-muted font-sans">
                                    Only holders of a professional license appear here.
                                    {supervisorOptions.length === 0 &&
                                        ' None are visible to you, so leave this to a Superintendent.'}
                                </span>
                            </label>
                        )}
                    </div>
                    <p className="text-[0.65rem] text-text-muted font-sans">
                        The period dates and credits start from the Idaho rule and stay editable.
                    </p>
                    {licenseFormError && (
                        <p className="text-xs text-red-600 font-sans">{licenseFormError}</p>
                    )}
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={saveLicense}
                            className={buttonPrimary}
                        >
                            <Check className="w-4 h-4" />
                            Save license
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                setLicenseFormOpen(false);
                                setEditingLicenseId(null);
                                setLicenseFormError(null);
                            }}
                            className={buttonQuiet}
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {loading ? (
                <p className="text-sm text-text-secondary font-sans">Loading license records...</p>
            ) : licenses.length === 0 ? (
                <p className="text-sm text-text-secondary font-sans border border-dashed border-border-color px-4 py-6">
                    No license on record for {staff.name}. Add one to start the five year clock.
                </p>
            ) : (
                <div className="space-y-4">
                    {licenses.map((license) => {
                        const status = licenseStatusInfo(license.period_end, today);
                        const earned = totalCredits(
                            creditsForLicense(creditRows, license.id).map((row) => row.credits)
                        );
                        const pace = creditPace({
                            period_start: license.period_start,
                            period_end: license.period_end,
                            credits_required: license.credits_required,
                            earned,
                            today,
                        });
                        const credits = creditsForLicense(creditRows, license.id);
                        const supervisor = supervisorName(license.supervising_professional_id);
                        return (
                            <div
                                key={String(license.id)}
                                className="border border-border-color bg-panel-white"
                            >
                                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 p-4 border-b border-border-color">
                                    <div className="space-y-1">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-sm font-heading font-black uppercase tracking-widest text-text-primary">
                                                {String(license.license_type)}
                                            </span>
                                            <span className="text-sm font-sans text-text-primary">
                                                {license.license_number}
                                            </span>
                                            <span
                                                className={`text-[0.6rem] font-heading font-black uppercase tracking-[0.15em] px-2 py-0.5 border ${
                                                    status.status === 'expired'
                                                        ? 'text-red-600 border-red-300 bg-red-50'
                                                        : status.status === 'valid'
                                                          ? 'text-turf-green border-turf-green/40 bg-dashboard-bg'
                                                          : 'text-text-muted border-border-color'
                                                }`}
                                            >
                                                {status.status}
                                            </span>
                                        </div>
                                        <p className="text-xs text-text-secondary font-sans">
                                            Issued {formatDateLabel(license.issue_date)} · period{' '}
                                            {formatDateLabel(license.period_start)} to{' '}
                                            {formatDateLabel(license.period_end)} · {status.label}
                                        </p>
                                        <p className="text-xs text-text-secondary font-sans">
                                            Categories:{' '}
                                            {categoriesText(license.categories) || 'not recorded'}
                                        </p>
                                        {String(license.license_type).toLowerCase() ===
                                            'apprentice' && (
                                            <p className="text-xs text-text-secondary font-sans">
                                                Supervising professional:{' '}
                                                {supervisor || 'not recorded'}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-start gap-4">
                                        <button
                                            type="button"
                                            onClick={() => openEditLicense(license)}
                                            className={buttonQuiet}
                                        >
                                            <Pencil className="w-3.5 h-3.5" />
                                            Edit
                                        </button>
                                        {renderPhotoCell(
                                            'card',
                                            license.id,
                                            license.id,
                                            license.card_photo,
                                            'Card photo'
                                        )}
                                    </div>
                                </div>

                                <div className="p-4 space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <div className="flex items-center gap-3">
                                            <FileText className="w-4 h-4 text-text-muted" />
                                            <span className="text-xs font-heading font-black uppercase tracking-[0.15em] text-text-primary">
                                                Credits
                                            </span>
                                            <span className="text-sm font-sans text-text-primary">
                                                {formatCredits(earned)} /{' '}
                                                {formatCredits(pace.required)}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            className={buttonQuiet}
                                            onClick={() => {
                                                setCreditFormError(null);
                                                setCreditForm(emptyCreditForm(license.id));
                                            }}
                                        >
                                            <Plus className="w-3.5 h-3.5" />
                                            Add credit
                                        </button>
                                    </div>

                                    {pace.warningMessage ? (
                                        <p className="text-xs font-sans px-3 py-2 border border-amber-300 bg-amber-50 text-amber-900 flex items-start gap-2">
                                            <AlertTriangle className="w-4 h-4 shrink-0" />
                                            {pace.warningMessage}
                                        </p>
                                    ) : (
                                        <p className="text-xs font-sans text-text-secondary">
                                            {pace.summary}
                                        </p>
                                    )}

                                    {creditForm &&
                                        String(creditForm.license_id) === String(license.id) && (
                                            <div className="border border-border-color p-3 space-y-3 bg-dashboard-bg">
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                    <label className="flex flex-col gap-1">
                                                        <span className={labelClasses}>
                                                            Seminar date
                                                        </span>
                                                        <input
                                                            type="date"
                                                            className={inputClasses}
                                                            value={creditForm.seminar_date}
                                                            onChange={(event) =>
                                                                setCreditForm((current) =>
                                                                    current
                                                                        ? {
                                                                              ...current,
                                                                              seminar_date:
                                                                                  event.target.value,
                                                                          }
                                                                        : current
                                                                )
                                                            }
                                                        />
                                                    </label>
                                                    <label className="flex flex-col gap-1">
                                                        <span className={labelClasses}>Title</span>
                                                        <input
                                                            className={inputClasses}
                                                            value={creditForm.title}
                                                            onChange={(event) =>
                                                                setCreditForm((current) =>
                                                                    current
                                                                        ? {
                                                                              ...current,
                                                                              title: event.target
                                                                                  .value,
                                                                          }
                                                                        : current
                                                                )
                                                            }
                                                            placeholder="Turfgrass conference"
                                                        />
                                                    </label>
                                                    <label className="flex flex-col gap-1">
                                                        <span className={labelClasses}>Sponsor</span>
                                                        <input
                                                            className={inputClasses}
                                                            value={creditForm.sponsor}
                                                            onChange={(event) =>
                                                                setCreditForm((current) =>
                                                                    current
                                                                        ? {
                                                                              ...current,
                                                                              sponsor:
                                                                                  event.target.value,
                                                                          }
                                                                        : current
                                                                )
                                                            }
                                                            placeholder="ISDA"
                                                        />
                                                    </label>
                                                    <label className="flex flex-col gap-1">
                                                        <span className={labelClasses}>Credits</span>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            step="0.25"
                                                            className={inputClasses}
                                                            value={creditForm.credits}
                                                            onChange={(event) =>
                                                                setCreditForm((current) =>
                                                                    current
                                                                        ? {
                                                                              ...current,
                                                                              credits:
                                                                                  event.target.value,
                                                                          }
                                                                        : current
                                                                )
                                                            }
                                                        />
                                                    </label>
                                                </div>
                                                {creditFormError && (
                                                    <p className="text-xs text-red-600 font-sans">
                                                        {creditFormError}
                                                    </p>
                                                )}
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={saveCredit}
                                                        className={buttonPrimary}
                                                    >
                                                        <Check className="w-4 h-4" />
                                                        Save credit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() => {
                                                            setCreditForm(null);
                                                            setCreditFormError(null);
                                                        }}
                                                        className={buttonQuiet}
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                    {credits.length === 0 ? (
                                        <p className="text-xs text-text-muted font-sans">
                                            No credits recorded on this license.
                                        </p>
                                    ) : (
                                        <div className="divide-y divide-border-color border border-border-color">
                                            {credits.map((credit) => (
                                                <div
                                                    key={String(credit.id)}
                                                    className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 px-3 py-2"
                                                >
                                                    <div className="space-y-0.5">
                                                        <p className="text-xs font-sans text-text-primary">
                                                            {credit.title}
                                                        </p>
                                                        <p className="text-[0.65rem] text-text-secondary font-sans">
                                                            {formatDateLabel(
                                                                credit.seminar_date
                                                            )}{' '}
                                                            · {credit.sponsor || 'no sponsor'} ·{' '}
                                                            {formatCredits(
                                                                Number(credit.credits ?? 0)
                                                            )}{' '}
                                                            credits
                                                        </p>
                                                    </div>
                                                    {renderPhotoCell(
                                                        'certificate',
                                                        license.id,
                                                        credit.id,
                                                        credit.certificate_photo,
                                                        'Certificate'
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {drafts.length > 0 && (
                <div className="space-y-2">
                    <h4 className="text-[0.65rem] font-heading font-black uppercase tracking-[0.15em] text-text-secondary">
                        Photos that have arrived
                    </h4>
                    <div className="border border-border-color divide-y divide-border-color">
                        {drafts.map((draft) => (
                            <div
                                key={String(draft.id)}
                                className="flex items-center justify-between gap-3 px-3 py-2"
                            >
                                <span className="text-[0.65rem] font-sans text-text-secondary break-all">
                                    {draft.kind} · {draft.photo_path}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => openPhoto(draft.photo_path)}
                                    className="text-[0.6rem] font-heading font-black uppercase tracking-[0.15em] text-turf-green"
                                >
                                    open
                                </button>
                            </div>
                        ))}
                    </div>
                    <p className="text-[0.6rem] text-text-muted font-sans">
                        A draft is kept as the record of what arrived. Confirm copies its path onto
                        the license or the credit.
                    </p>
                </div>
            )}
        </div>
    );
}
