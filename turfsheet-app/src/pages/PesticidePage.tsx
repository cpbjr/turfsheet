import { useState, useEffect, useRef, useMemo } from 'react';
import { Search, Plus, Printer, Download, FileSpreadsheet, Archive, ClipboardList, Package, Calculator, Edit2, Trash2, AlertTriangle, Warehouse, FlaskConical } from 'lucide-react';
import Modal from '../components/ui/Modal';
import PesticideForm from '../components/pesticide/PesticideForm';
import PesticideEventRow from '../components/pesticide/PesticideEventRow';
import ProductLibrary from '../components/pesticide/ProductLibrary';
import SprayCalculator from '../components/pesticide/SprayCalculator';
import InventoryTab from '../components/pesticide/InventoryTab';
import MixesTab from '../components/pesticide/MixesTab';
import { supabase } from '../lib/supabase';
import { sameId } from '../lib/utils';
import { formatMethod } from '../lib/pesticideOptions';
import { measureWithUnit } from '../lib/measure';
import {
    buildPesticideLogPrintHtml,
    downloadPesticideArchive,
    downloadPesticideLogCsv,
    downloadPesticideLogPdf,
    formatCourseLocation,
} from '../lib/pesticideLogExport';
import { buildReiNoticeHtml } from '../lib/reiNoticePrint';
import { buildHistory, formatAuditValue, labelField } from '../lib/auditDiff';
import type { AuditEntry } from '../lib/auditDiff';
import { confirmationLine, entrySourceLabel, isTomSource } from '../lib/entrySource';
import { licenseOnRecord } from '../lib/licenseOnRecord';
import {
    deletePesticideApplication,
    fetchApplicationHistory,
    fetchCourseSettings,
    fetchKeptMix,
    fetchKeptMixesForApplication,
    fetchOpenKeptMixes,
    fetchPesticideApplications,
    insertKeptMix,
    insertPesticideApplication,
    addToKeptMix,
    closeKeptMix,
    reduceKeptMix,
    updatePesticideApplication,
} from '../lib/pesticideData';
import {
    flattenEventsToLogLines,
    isExplicitKeepDestination,
    isWithinRetention,
    maxReiHours,
    resolveMethod,
    buildLeftoverDraft,
} from '../lib/pesticideApplication';
import { keptConsumeDecision, keptEditDecision, keptKeepDecision } from '../lib/keptMix';
import { planApplication, round2 } from '../lib/mixMath';
import { inventorySettings } from '../lib/courseSettings';
import { courseTimeZone, todayInCourseTimeZone } from '../lib/courseDate';
import {
    formatTimeLeft,
    reiClearAt,
    reiStatus,
    restrictedAreas,
} from '../lib/reiClock';
import type {
    CalculatorRecordPayload,
    ChemicalProduct,
    CourseSettings,
    LeftoverAnswer,
    PesticideApplicationDraft,
    PesticideApplicationWithProducts,
    Staff,
} from '../types';

type TabId = 'applications' | 'products' | 'calculator' | 'mixes' | 'inventory';

const TABS: { id: TabId; label: string; icon: typeof ClipboardList }[] = [
    { id: 'applications', label: 'Application Log', icon: ClipboardList },
    { id: 'inventory', label: 'Inventory', icon: Warehouse },
    { id: 'calculator', label: 'Spray Calculator', icon: Calculator },
    { id: 'mixes', label: 'Mixes', icon: FlaskConical },
    { id: 'products', label: 'Product Library', icon: Package },
];

export default function PesticidePage() {
    const [activeTab, setActiveTab] = useState<TabId>('applications');
    const [applications, setApplications] = useState<PesticideApplicationWithProducts[]>([]);
    const [staffMembers, setStaffMembers] = useState<Staff[]>([]);
    const [products, setProducts] = useState<ChemicalProduct[]>([]);
    const [courseSettings, setCourseSettings] = useState<CourseSettings | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isAddModalOpen, setIsAddModalOpen] = useState(false);
    const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
    // Scoped to the detail modal. The page-level `error` hides the whole
    // application list, which is the wrong response to one rejected delete.
    const [detailError, setDetailError] = useState<string | null>(null);
    // The modal body scrolls and Delete sits at its bottom, so a banner rendered
    // at the top is off-screen when it appears. Scroll it into view.
    const detailErrorRef = useRef<HTMLDivElement | null>(null);
    const [selectedApplication, setSelectedApplication] =
        useState<PesticideApplicationWithProducts | null>(null);
    // Read-only audit history for the record in the detail modal.
    const [historyEntries, setHistoryEntries] = useState<AuditEntry[]>([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState<string | null>(null);
    // The signed URL for a Tom record's source photo can expire or the object
    // can be gone. That is a fact about one file, not a page error.
    const [sourceMediaError, setSourceMediaError] = useState<string | null>(null);
    const [editingApplication, setEditingApplication] =
        useState<PesticideApplicationWithProducts | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [calculatorPrefill, setCalculatorPrefill] = useState<CalculatorRecordPayload | null>(
        null
    );
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    /**
     * True when the saved record carried an expired or absent license, so the
     * banner says so in amber rather than reading like ordinary success.
     */
    const [statusFlag, setStatusFlag] = useState(false);
    /**
     * Bumped whenever a kept-mix row changed here. The calculator watches it and
     * refetches what is still open, so a kept gallon can never be offered twice.
     */
    const [keptVersion, setKeptVersion] = useState(0);
    const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
    // The REI clock is minute-granular; a 60 s tick keeps the banner and the
    // detail panel honest without re-rendering the log every second.
    const [now, setNow] = useState(() => Date.now());

    /**
     * Where leftover mix can go, read off the course row with its defaults
     * filled in. Course data, never a constant here: the record form offers
     * exactly what this course listed.
     */
    const leftoverDestinations = inventorySettings(courseSettings).leftoverDestinations;

    /** The course's day, not the browser's: a kept mix with no date gets it. */
    const courseToday = todayInCourseTimeZone(courseTimeZone(courseSettings?.timezone));

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setLoading(true);
            setError(null);

            const [apps, staffResult, productsResult, course] = await Promise.all([
                fetchPesticideApplications(),
                // applicator_license is needed to autofill IDAPA 02.03.03.101.01(m).
                supabase.from('staff').select('id, name, role, applicator_license').order('name'),
                supabase
                    .from('chemical_products')
                    .select('*')
                    .eq('is_active', true)
                    .order('name'),
                fetchCourseSettings(),
            ]);

            if (staffResult.error) throw staffResult.error;
            if (productsResult.error) {
                console.warn('chemical_products not found:', productsResult.error.message);
            }

            setApplications(apps);
            setStaffMembers((staffResult.data as Staff[]) || []);
            setProducts((productsResult.data as ChemicalProduct[]) || []);
            setCourseSettings(course);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to fetch data';
            setError(message);
            console.error('Error fetching data:', err);
        } finally {
            setLoading(false);
        }
    };

    const getOperatorName = (id?: string | number) =>
        staffMembers.find((s) => sameId(s.id, id))?.name || 'Unknown';

    const refreshApplications = async () => {
        const apps = await fetchPesticideApplications();
        setApplications(apps);
        return apps;
    };

    const handleSave = async (draft: PesticideApplicationDraft, leftover?: LeftoverAnswer) => {
        try {
            setError(null);
            setStatusMessage(null);
            setStatusFlag(false);
            const saved = await insertPesticideApplication(draft);
            // The record is saved at this point. A refresh that fails is a
            // display problem, never a lost spray, so it cannot report one.
            try {
                await refreshApplications();
            } catch (err) {
                console.warn('The application list did not refresh:', err);
            }
            setIsAddModalOpen(false);
            setCalculatorPrefill(null);
            const n = draft.lines.length;
            const base =
                n > 1
                    ? `Recorded application with ${n} products.`
                    : 'Recorded application.';
            // Every kept-mix line below is added to this list. Nothing in this
            // function can throw its way back to the caller: a kept row that
            // will not write is a sentence on the status line, and the spray
            // record stays saved.
            const lines: string[] = [base];
            const mix = calculatorPrefill?.mix ?? null;

            // 1. Spend the kept row this record was planned from, worked out
            //    from the draft's own gallons, so editing them in the form
            //    changes what is consumed.
            if (mix?.keptMixId) {
                try {
                    const fresh = await fetchKeptMix(mix.keptMixId);
                    if (fresh && (fresh.used_on === null || fresh.used_on === '')) {
                        const replay = planApplication({
                            recipe: {
                                tankGallons: mix.tankGallons,
                                gallonsPerAcre: mix.gallonsPerAcre,
                                products: mix.products,
                            },
                            gallonsMixed: Number(draft.event.gallons_mixed) || 0,
                            gallonsSprayed: Number(draft.event.gallons_sprayed) || 0,
                            loadTankGallons: mix.loadTankGallons ?? undefined,
                            keptGallons: fresh.gallons,
                        });
                        const credited = replay.ok ? replay.keptCredited : 0;
                        const decision = keptConsumeDecision({
                            keptRow: fresh,
                            credited,
                            applicationDate: draft.event.application_date || courseToday,
                            applicationId: saved.id,
                        });
                        if (decision.kind === 'reduce') {
                            const changed = await reduceKeptMix(
                                decision.id,
                                decision.expectedGallons,
                                decision.remaining
                            );
                            setKeptVersion((v) => v + 1);
                            lines.push(
                                changed
                                    ? `Used ${credited} gal kept mix.`
                                    : 'Kept mix changed on another screen; the kept amount was not changed.'
                            );
                        } else if (decision.kind === 'close') {
                            const changed = await closeKeptMix(
                                decision.id,
                                decision.expectedGallons,
                                decision.used_on,
                                decision.used_application_id
                            );
                            setKeptVersion((v) => v + 1);
                            lines.push(
                                changed
                                    ? `Used ${credited} gal kept mix.`
                                    : 'Kept mix was already used on another screen; the kept amount was not changed.'
                            );
                        }
                    }
                } catch (err) {
                    const message = err instanceof Error ? err.message : 'kept mix update failed';
                    lines.push(`Kept mix not updated: ${message}`);
                }
            }

            // 2. Write the kept row for what is still in the tank. Only an
            //    explicit keep writes one, and only a record with a mix recipe
            //    can, because the credit is keyed on the mix.
            if (leftover && isExplicitKeepDestination(leftover.destination) && leftover.gallons > 0) {
                try {
                    if (mix?.mixKey) {
                        const open = await fetchOpenKeptMixes();
                        const openRow = open.find((row) => row.mix_key === mix.mixKey) ?? null;
                        const decision = keptKeepDecision({
                            keepPhrase: true,
                            gallons: leftover.gallons,
                            mixKey: mix.mixKey,
                            mixName: mix.templateName || '',
                            applicationDate: draft.event.application_date || courseToday,
                            applicationId: saved.id,
                            openRow,
                        });
                        if (decision.kind === 'insert') {
                            await insertKeptMix(decision.row);
                            setKeptVersion((v) => v + 1);
                            lines.push(
                                `Kept ${round2(leftover.gallons)} gal for the next spray of ${
                                    mix.templateName || 'this mix'
                                }.`
                            );
                        } else if (decision.kind === 'add') {
                            const changed = await addToKeptMix(
                                decision.id,
                                decision.expectedGallons,
                                decision.gallons
                            );
                            setKeptVersion((v) => v + 1);
                            lines.push(
                                changed
                                    ? `Kept ${round2(leftover.gallons)} gal for the next spray of ${
                                          mix.templateName || 'this mix'
                                      }.`
                                    : 'Kept mix changed on another screen; the gallons were not added.'
                            );
                        }
                    } else {
                        lines.push(
                            `Leftover ${round2(leftover.gallons)} gal noted; no kept credit because this record has no mix recipe.`
                        );
                    }
                } catch (err) {
                    const message = err instanceof Error ? err.message : 'kept mix insert failed';
                    // The record is already saved, and the first line of the
                    // status says so. This only names the half that did not land.
                    lines.push(`Kept mix not saved: ${message}`);
                }
            }

            // 3. The leftover record is written after the application it
            // belongs to is already saved. If it fails, the spray is still on
            // the log and the message says which half did not land. A second
            // row is never worth losing the first, and the first is never
            // written twice to make up for it.
            let leftoverLine: string | null = null;
            let leftoverFailure: string | null = null;
            if (leftover) {
                try {
                    const leftoverDraft = buildLeftoverDraft(
                        draft,
                        leftover.destination,
                        leftover.gallons
                    );
                    if (leftoverDraft) {
                        await insertPesticideApplication(leftoverDraft);
                        await refreshApplications();
                        leftoverLine = `Leftover: ${leftover.gallons} gal recorded on ${leftover.destination}.`;
                    }
                } catch (err) {
                    leftoverFailure = err instanceof Error ? err.message : 'insert failed';
                }
            }

            if (leftoverFailure !== null) {
                lines.push(`Leftover record not saved: ${leftoverFailure}`);
                setStatusMessage(lines.join(' '));
                return;
            }

            // Card 1d: what the database kept on the record, said in the same
            // breath as the save. An expired or absent license never blocks the
            // save (rule 1), so this line is where the flag is read.
            const kept = licenseOnRecord(saved);
            if (kept.copied) {
                lines.push(kept.flag ?? `License on record: ${kept.label}.`);
            }
            if (leftoverLine !== null) {
                lines.push(leftoverLine);
            }
            setStatusMessage(lines.join(' '));
            setStatusFlag(kept.copied && kept.flag !== null);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to record application';
            setError(message);
        }
    };

    const handleEditApplication = async (draft: PesticideApplicationDraft) => {
        if (!editingApplication) return;
        // Captured before the modal closes: the kept rows this record wrote are
        // found by the application id they were saved under.
        const editingId = editingApplication.id;
        try {
            setError(null);
            setStatusMessage(null);
            await updatePesticideApplication(
                editingId,
                draft,
                editingApplication.products ?? []
            );
            await refreshApplications();
            setEditingApplication(null);
            setStatusMessage('Application updated.');

            // The kept row this record wrote follows the edit. A row that was
            // already spent is left alone: its gallons went into a later load,
            // and rewriting the amount would make that load's arithmetic wrong.
            // Every branch only reports.
            try {
                const rows = await fetchKeptMixesForApplication(editingId);
                const leftover = round2(
                    (Number(draft.event.gallons_mixed) || 0) -
                        (Number(draft.event.gallons_sprayed) || 0)
                );
                const decision = keptEditDecision({
                    rows,
                    leftover,
                    applicationDate: draft.event.application_date || courseToday,
                });
                if (decision.kind === 'update') {
                    const changed = await reduceKeptMix(
                        decision.id,
                        decision.expectedGallons,
                        decision.gallons
                    );
                    setKeptVersion((v) => v + 1);
                    if (!changed) {
                        setStatusMessage(
                            'Application updated. Kept mix changed on another screen; the kept amount was not changed.'
                        );
                    }
                } else if (decision.kind === 'close') {
                    const changed = await closeKeptMix(
                        decision.id,
                        decision.expectedGallons,
                        decision.used_on,
                        null
                    );
                    setKeptVersion((v) => v + 1);
                    if (!changed) {
                        setStatusMessage(
                            'Application updated. Kept mix changed on another screen; the kept amount was not changed.'
                        );
                    }
                } else if (decision.kind === 'already_used') {
                    setStatusMessage(
                        "This record's kept mix was already used; the kept amount was not changed."
                    );
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : 'kept mix update failed';
                setStatusMessage(`Application updated. Kept mix not updated: ${message}`);
            }
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to update application';
            setError(message);
        }
    };

    const handleDeleteApplication = async (event: PesticideApplicationWithProducts) => {
        const n = event.products?.length ?? 0;
        // Idaho requires these records be kept 2 years (IDAPA 02.03.03.101.01); a
        // database trigger refuses the delete. Say so here rather than letting the
        // user confirm an action that cannot succeed.
        if (isWithinRetention(event.application_date)) {
            setDetailError(
                `This record is dated ${event.application_date} and is within Idaho's 2-year ` +
                    `retention period (IDAPA 02.03.03.101.01). It cannot be deleted. ` +
                    `Edit the record instead if it needs correcting.`
            );
            return;
        }
        const msg =
            n > 1
                ? `Delete this application and its ${n} product lines? This cannot be undone.`
                : 'Delete this application record? This cannot be undone.';
        if (!window.confirm(msg)) return;
        try {
            setDetailError(null);
            await deletePesticideApplication(event.id);
            setApplications((prev) => prev.filter((app) => app.id !== event.id));
            setIsDetailModalOpen(false);
            setSelectedApplication(null);
        } catch (err) {
            // Includes the retention trigger rejecting a delete the UI guard missed.
            const message = err instanceof Error ? err.message : 'Failed to delete application';
            setDetailError(message);
        }
    };

    useEffect(() => {
        if (detailError) {
            detailErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [detailError]);

    // History loads when the modal opens for a record. Keyed on the id, not the
    // object: refreshing the log replaces the object and must not refetch. A
    // stale flag drops a response whose selection has already moved on, so one
    // record can never display another record's history.
    useEffect(() => {
        const applicationId = selectedApplication?.id;
        if (!isDetailModalOpen || !applicationId) return;

        let stale = false;
        setHistoryEntries([]);
        setHistoryError(null);
        setHistoryLoading(true);

        fetchApplicationHistory(applicationId)
            .then((rows) => {
                if (stale) return;
                setHistoryEntries(buildHistory(rows));
            })
            .catch((err: unknown) => {
                if (stale) return;
                const message =
                    err instanceof Error ? err.message : 'Failed to load change history';
                setHistoryError(message);
                setHistoryEntries([]);
            })
            .finally(() => {
                if (stale) return;
                setHistoryLoading(false);
            });

        return () => {
            stale = true;
        };
    }, [isDetailModalOpen, selectedApplication?.id]);

    const handleViewApplication = (app: PesticideApplicationWithProducts) => {
        setSelectedApplication(app);
        // Clear any prior rejection so it cannot surface against a different record.
        setDetailError(null);
        setSourceMediaError(null);
        setIsDetailModalOpen(true);
    };

    /**
     * The bucket is private, so the file is opened through a signed URL that
     * lives five minutes. Nothing is stored on the record but the object path.
     */
    const handleOpenSourceMedia = async (path: string) => {
        setSourceMediaError(null);
        const { data, error: signError } = await supabase.storage
            .from('spray-sources')
            .createSignedUrl(path, 300);
        if (signError || !data?.signedUrl) {
            setSourceMediaError(
                signError?.message || 'The original could not be opened. It may have been removed.'
            );
            return;
        }
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    };

    const handleRecordFromCalculator = (payload: CalculatorRecordPayload) => {
        setCalculatorPrefill(payload);
        setActiveTab('applications');
        setIsAddModalOpen(true);
    };

    const toggleExpand = (id: string) => {
        setExpandedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const filteredApplications = applications.filter((app) => {
        const query = searchQuery.toLowerCase().trim();
        const area = (app.area_applied ?? '').toLowerCase();
        const productMatch =
            !query ||
            (app.products ?? []).some((p) =>
                (p.product_name ?? '').toLowerCase().includes(query)
            ) ||
            area.includes(query);
        const matchesDateFrom = !dateFrom || app.application_date >= dateFrom;
        const matchesDateTo = !dateTo || app.application_date <= dateTo;
        return productMatch && matchesDateFrom && matchesDateTo;
    });

    const assertExportReady = (action: 'print' | 'download'): boolean => {
        if (loading) {
            setStatusMessage(
                action === 'print'
                    ? 'Still loading application records — try Print again in a moment.'
                    : 'Still loading application records — try Download again in a moment.'
            );
            return false;
        }
        if (error) {
            setStatusMessage(`Cannot ${action === 'print' ? 'print' : 'download'}: ${error}`);
            return false;
        }
        if (filteredApplications.length === 0) {
            setStatusMessage(
                applications.length === 0
                    ? 'No application records loaded from the database.'
                    : 'No records match the current search/date filters.'
            );
            return false;
        }
        return true;
    };

    const handlePrint = () => {
        if (!assertExportReady('print')) return;

        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            setStatusMessage(
                `Pop-up blocked — allow pop-ups for ${window.location.host} to print the log.`
            );
            return;
        }

        printWindow.document.write(
            buildPesticideLogPrintHtml(filteredApplications, staffMembers, {
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                course: courseSettings,
            })
        );
        printWindow.document.close();
    };

    /** Staff name only when it is real; the sign leaves a blank line otherwise. */
    const staffNameOrEmpty = (id?: string | number) =>
        staffMembers.find((s) => sameId(s.id, id))?.name ?? '';

    /**
     * "Dec 5, 2026 at 08:00" from the recorded date and time. A missing time is
     * omitted entirely: the sign never converts a missing spray time into one.
     */
    const formatSprayedLabel = (event: PesticideApplicationWithProducts) => {
        const rawDate = (event.application_date ?? '').trim();
        const date = new Date(`${rawDate}T00:00:00`);
        const dateLabel = Number.isNaN(date.getTime())
            ? rawDate
            : date.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
              });
        const time = (event.application_time ?? '').trim();
        return time ? `${dateLabel} at ${time}` : dateLabel;
    };

    /**
     * One-page notice for the sprayed area. Refuses to print when there is no
     * real REI and when the restriction has already cleared, so a stale sign
     * can never be posted.
     */
    const handlePrintReiNotice = (event: PesticideApplicationWithProducts) => {
        setStatusMessage(null);

        const clock = reiClearAt(event);
        if (!clock) {
            setStatusMessage('No REI recorded for this mix, so there is nothing to post.');
            return;
        }
        if (!reiStatus(clock, Date.now()).restricted) {
            setStatusMessage(
                `This area is already open (cleared ${clock.clearLabel}). No notice printed.`
            );
            return;
        }

        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            setStatusMessage(
                `Pop-up blocked — allow pop-ups for ${window.location.host} to print the REI notice.`
            );
            return;
        }

        printWindow.document.write(
            buildReiNoticeHtml({
                courseName: courseSettings?.course_name ?? '',
                courseLocation: formatCourseLocation(courseSettings),
                area: event.area_applied ?? '',
                sprayedLabel: formatSprayedLabel(event),
                clearLabel: clock.clearLabel,
                hours: clock.hours,
                timeEstimated: clock.timeEstimated,
                products: [...(event.products ?? [])]
                    .sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0))
                    .map((product) => ({
                        name: product.product_name,
                        epaReg: product.epa_registration_number,
                        reiHours: product.rei_hours,
                    })),
                appliedBy: staffNameOrEmpty(event.operator_id),
                printedLabel: new Date().toLocaleString('en-US', {
                    timeZone: 'America/Boise',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                }),
            })
        );
        printWindow.document.close();
    };

    const handleDownloadPdf = () => {
        if (!assertExportReady('download')) return;
        try {
            downloadPesticideLogPdf(filteredApplications, staffMembers, {
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                course: courseSettings,
            });
            const lines = flattenEventsToLogLines(filteredApplications).length;
            setStatusMessage(
                `Downloaded PDF (${filteredApplications.length} application${filteredApplications.length !== 1 ? 's' : ''}, ${lines} product line${lines !== 1 ? 's' : ''}).`
            );
        } catch (e) {
            const msg = e instanceof Error ? e.message : 'Unknown error';
            setStatusMessage(`PDF download failed: ${msg}`);
        }
    };

    const handleExportCsv = () => {
        if (!assertExportReady('download')) return;
        try {
            downloadPesticideLogCsv(filteredApplications, staffMembers, {
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                course: courseSettings,
            });
            const lines = flattenEventsToLogLines(filteredApplications).length;
            setStatusMessage(
                `Exported CSV (${filteredApplications.length} application${filteredApplications.length !== 1 ? 's' : ''}, ${lines} product line${lines !== 1 ? 's' : ''}).`
            );
        } catch (e) {
            const msg = e instanceof Error ? e.message : 'Unknown error';
            setStatusMessage(`CSV export failed: ${msg}`);
        }
    };

    const handleExportArchive = () => {
        if (!assertExportReady('download')) return;
        try {
            downloadPesticideArchive(filteredApplications, staffMembers, {
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                course: courseSettings,
                // Record exactly what narrowed the export so the archive explains itself.
                filter: {
                    date_from: dateFrom || null,
                    date_to: dateTo || null,
                    search: searchQuery.trim() || null,
                },
            });
            const lines = flattenEventsToLogLines(filteredApplications).length;
            setStatusMessage(
                `Exported archive (${filteredApplications.length} application${filteredApplications.length !== 1 ? 's' : ''}, ${lines} product line${lines !== 1 ? 's' : ''}).`
            );
        } catch (e) {
            const msg = e instanceof Error ? e.message : 'Unknown error';
            setStatusMessage(`Archive export failed: ${msg}`);
        }
    };

    const inputClasses =
        'bg-panel-white border border-border-color px-4 py-2 text-sm focus:border-turf-green outline-none transition-colors font-sans';
    const detailLabelClasses =
        'text-xs font-heading font-black uppercase tracking-wider text-text-secondary block mb-2';

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr + 'T00:00:00');
        return date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    };

    /** Audit timestamps are instants: show them on the course's own clock. */
    const formatAuditWhen = (value: string | null) => {
        if (!value) return 'Time not recorded';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return value;
        return date.toLocaleString('en-US', { timeZone: 'America/Boise' });
    };

    /**
     * Confirmation lines name a staff member. Staff.id arrives as a string while
     * the column is an integer, so the map carries both keys.
     */
    const staffById = useMemo(() => {
        const map = new Map<number | string, { name?: string }>();
        for (const member of staffMembers) {
            map.set(member.id, { name: member.name });
            map.set(Number(member.id), { name: member.name });
        }
        return map;
    }, [staffMembers]);

    const selectedConfirmation = selectedApplication
        ? confirmationLine(selectedApplication, staffById)
        : null;

    const selectedProducts = selectedApplication?.products ?? [];
    const longestRei = selectedApplication
        ? maxReiHours(selectedProducts)
        : undefined;
    const selectedClock = selectedApplication ? reiClearAt(selectedApplication) : null;
    const selectedStatus = selectedClock ? reiStatus(selectedClock, now) : null;
    /** The license the database kept on this record, if it kept one. */
    const selectedLicenseKept = selectedApplication ? licenseOnRecord(selectedApplication) : null;

    // Deliberately the FULL list, not `filteredApplications`: a date filter
    // must not hide an area that is still closed. Memoised on the list and the
    // minute tick so typing in the search box does not redo the clock math.
    const restrictedNow = useMemo(() => restrictedAreas(applications, now), [applications, now]);

    return (
        <div className="space-y-8 pb-12">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-border-color">
                <div>
                    <h2 className="text-2xl font-heading font-black uppercase tracking-tight text-text-primary">
                        Chemical Management
                    </h2>
                    <p className="text-text-secondary text-sm font-sans">
                        Product library, spray calculations, and application records for Idaho
                        regulatory compliance.
                    </p>
                </div>
                {activeTab === 'applications' && (
                    <div className="flex flex-wrap gap-3">
                        <button
                            type="button"
                            onClick={handlePrint}
                            className="bg-panel-white border border-border-color text-text-primary px-6 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                        >
                            <Printer className="w-4 h-4" />
                            Print Log
                        </button>
                        <button
                            type="button"
                            onClick={handleDownloadPdf}
                            className="bg-panel-white border border-border-color text-text-primary px-6 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                        >
                            <Download className="w-4 h-4" />
                            Download PDF
                        </button>
                        <button
                            type="button"
                            onClick={handleExportCsv}
                            className="bg-panel-white border border-border-color text-text-primary px-6 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                        >
                            <FileSpreadsheet className="w-4 h-4" />
                            Export CSV
                        </button>
                        <button
                            type="button"
                            onClick={handleExportArchive}
                            className="bg-panel-white border border-border-color text-text-primary px-6 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                        >
                            <Archive className="w-4 h-4" />
                            Export archive
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsAddModalOpen(true)}
                            className="bg-turf-green text-white px-6 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-turf-green-dark hover:-translate-y-0.5 transition-all duration-300 text-[0.7rem] uppercase tracking-[0.15em]"
                        >
                            <Plus className="w-4 h-4" />
                            Record Application
                        </button>
                    </div>
                )}
            </div>

            <div className="flex overflow-x-auto custom-scrollbar border-b border-border-color">
                {TABS.map((tab) => (
                    <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`flex items-center whitespace-nowrap gap-2 px-4 md:px-6 py-3 font-heading font-black text-[0.65rem] md:text-[0.7rem] uppercase tracking-[0.15em] border-b-2 transition-colors ${
                            activeTab === tab.id
                                ? 'border-turf-green text-turf-green'
                                : 'border-transparent text-text-secondary hover:text-text-primary hover:border-border-color'
                        }`}
                    >
                        <tab.icon className="w-4 h-4" />
                        {tab.label}
                    </button>
                ))}
            </div>

            {activeTab === 'applications' && (
                <div className="space-y-6">
                    {restrictedNow.length > 0 && (
                        <div className="border border-amber-300 bg-amber-50 shadow-sm">
                            <div className="flex items-center gap-2 px-4 py-3 border-b border-amber-200">
                                <AlertTriangle className="w-4 h-4 text-amber-700" />
                                <h3 className="font-heading font-black uppercase tracking-[0.15em] text-[0.7rem] text-amber-800">
                                    Areas under restricted entry
                                </h3>
                            </div>
                            <ul className="divide-y divide-amber-200">
                                {restrictedNow.map(({ event, clock }) => (
                                    <li key={event.id} className="flex items-stretch">
                                        <button
                                            type="button"
                                            onClick={() => handleViewApplication(event)}
                                            className="flex-1 text-left px-4 py-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 hover:bg-amber-100 transition-colors"
                                        >
                                            <span className="font-heading font-black text-sm text-amber-900">
                                                {event.area_applied || 'Area not recorded'}
                                            </span>
                                            <span className="text-xs font-sans text-amber-800">
                                                {clock.hours} h REI
                                            </span>
                                            <span className="text-xs font-sans text-amber-800">
                                                Open again {clock.clearLabel}
                                            </span>
                                            <span className="text-xs font-heading font-black uppercase tracking-wider text-amber-900">
                                                {formatTimeLeft(clock.clearMs - now)}
                                            </span>
                                            {clock.timeEstimated && (
                                                <span className="text-[0.65rem] font-sans italic text-amber-700">
                                                    (spray time not recorded, estimated)
                                                </span>
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handlePrintReiNotice(event)}
                                            className="shrink-0 border-l border-amber-200 px-3 py-3 flex items-center gap-2 font-heading font-black text-[0.6rem] uppercase tracking-[0.15em] text-amber-900 hover:bg-amber-100 transition-colors"
                                            aria-label={`Print REI notice for ${event.area_applied || 'this area'}`}
                                        >
                                            <Printer className="w-3.5 h-3.5" />
                                            Print notice
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    <div className="flex flex-col lg:flex-row gap-4 justify-between items-center bg-panel-white p-4 border border-border-color shadow-sm">
                        <div className="relative flex-1 w-full max-w-2xl">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
                            <input
                                type="text"
                                placeholder="Search by product or area..."
                                className={`${inputClasses} pl-10 w-full`}
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                        </div>
                        <div className="flex items-center gap-4 flex-wrap">
                            <div className="flex items-center gap-2">
                                <label className="text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest whitespace-nowrap">
                                    From
                                </label>
                                <input
                                    type="date"
                                    value={dateFrom}
                                    onChange={(e) => setDateFrom(e.target.value)}
                                    className="bg-dashboard-bg border border-border-color px-3 py-2 text-sm focus:border-turf-green outline-none transition-colors font-sans"
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <label className="text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest whitespace-nowrap">
                                    To
                                </label>
                                <input
                                    type="date"
                                    value={dateTo}
                                    onChange={(e) => setDateTo(e.target.value)}
                                    className="bg-dashboard-bg border border-border-color px-3 py-2 text-sm focus:border-turf-green outline-none transition-colors font-sans"
                                />
                            </div>
                            <span className="text-xs text-text-secondary font-sans">
                                {filteredApplications.length} application
                                {filteredApplications.length !== 1 ? 's' : ''}
                            </span>
                        </div>
                    </div>

                    <div className="grid grid-cols-[28px_1.2fr_2fr_1.5fr_1fr_1fr] gap-4 px-6 py-3 bg-turf-green text-white text-[0.65rem] font-heading font-black uppercase tracking-widest">
                        <span />
                        <span>Date</span>
                        <span>Products</span>
                        <span>Area</span>
                        <span>Operator</span>
                        <span>Method</span>
                    </div>

                    <div className="-mt-2">
                        {statusMessage && (
                            <div
                                className={
                                    statusFlag
                                        ? 'mx-0 mb-3 px-4 py-3 bg-amber-50 border border-amber-300 text-amber-900 text-sm font-sans'
                                        : 'mx-0 mb-3 px-4 py-3 bg-green-50 border border-green-200 text-green-900 text-sm font-sans'
                                }
                            >
                                {statusFlag && (
                                    <AlertTriangle
                                        size={16}
                                        className="inline-block mr-1 -mt-0.5"
                                        aria-hidden="true"
                                    />
                                )}
                                {statusMessage}
                                <button
                                    type="button"
                                    className="ml-3 underline text-green-800"
                                    onClick={() => {
                                        setStatusMessage(null);
                                        setStatusFlag(false);
                                    }}
                                >
                                    Dismiss
                                </button>
                            </div>
                        )}
                        {loading && (
                            <div className="flex items-center justify-center p-12">
                                <p className="text-text-secondary">Loading applications...</p>
                            </div>
                        )}
                        {error && (
                            <div className="flex items-center justify-center h-64">
                                <p className="text-red-500">Error: {error}</p>
                            </div>
                        )}
                        {!loading && !error && filteredApplications.length === 0 && (
                            <div className="h-64 flex flex-col items-center justify-center bg-panel-white border border-border-color border-dashed rounded-sm">
                                <p className="text-text-secondary font-sans text-sm">
                                    {searchQuery
                                        ? 'No applications found matching your search.'
                                        : 'No pesticide applications recorded yet.'}
                                </p>
                            </div>
                        )}
                        {!loading && !error && filteredApplications.length > 0 && (
                            <div className="bg-panel-white border border-border-color border-t-0">
                                {filteredApplications.map((app) => (
                                    <PesticideEventRow
                                        key={app.id}
                                        event={app}
                                        operatorName={getOperatorName(app.operator_id)}
                                        expanded={expandedIds.has(app.id)}
                                        onToggleExpand={() => toggleExpand(app.id)}
                                        onClick={() => handleViewApplication(app)}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {activeTab === 'products' && (
                <div className="pb-8">
                    <ProductLibrary />
                </div>
            )}
            {activeTab === 'calculator' && (
                <div className="pb-8">
                    <SprayCalculator
                        onRecordApplication={handleRecordFromCalculator}
                        keptRefreshKey={keptVersion}
                    />
                </div>
            )}
            {activeTab === 'mixes' && (
                <div className="pb-8">
                    <MixesTab products={products} courseSettings={courseSettings} />
                </div>
            )}
            {activeTab === 'inventory' && (
                <div className="pb-8">
                    <InventoryTab
                        products={products}
                        courseSettings={courseSettings}
                        staff={staffMembers}
                        onProductsChanged={fetchData}
                    />
                </div>
            )}

            <Modal
                isOpen={isAddModalOpen}
                onClose={() => {
                    setIsAddModalOpen(false);
                    setCalculatorPrefill(null);
                }}
                title={
                    calculatorPrefill && calculatorPrefill.lines.length > 1
                        ? `Record Application (${calculatorPrefill.lines.length} products in mix)`
                        : 'Record Application'
                }
                size="xl"
            >
                <PesticideForm
                    onSubmit={handleSave}
                    onCancel={() => {
                        setIsAddModalOpen(false);
                        setCalculatorPrefill(null);
                    }}
                    staffMembers={staffMembers}
                    products={products}
                    calculatorPrefill={calculatorPrefill}
                    leftoverDestinations={leftoverDestinations}
                />
            </Modal>

            <Modal
                isOpen={!!editingApplication}
                onClose={() => setEditingApplication(null)}
                title="Edit Application"
                size="xl"
            >
                {editingApplication && (
                    <PesticideForm
                        onSubmit={handleEditApplication}
                        onCancel={() => setEditingApplication(null)}
                        staffMembers={staffMembers}
                        products={products}
                        initialData={editingApplication}
                    />
                )}
            </Modal>

            <Modal
                isOpen={isDetailModalOpen}
                onClose={() => {
                    setIsDetailModalOpen(false);
                    setDetailError(null);
                }}
                title="Application Details"
                size="lg"
            >
                {selectedApplication && (
                    <div className="space-y-6 font-sans">
                        {detailError && (
                            <div
                                ref={detailErrorRef}
                                role="alert"
                                className="border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700"
                            >
                                {detailError}
                            </div>
                        )}
                        <div className="pb-4 border-b border-border-color">
                            <h3 className="text-2xl font-heading font-black text-text-primary uppercase tracking-tight">
                                {selectedApplication.area_applied}
                            </h3>
                            <p className="text-text-secondary text-sm mt-1">
                                Applied on {formatDate(selectedApplication.application_date)}
                                {selectedApplication.application_time &&
                                    ` at ${selectedApplication.application_time}`}
                            </p>
                        </div>

                        {/* Products table */}
                        <div>
                            <h4 className="text-xs font-heading font-black uppercase tracking-wider text-text-secondary mb-3">
                                Products ({selectedProducts.length})
                            </h4>
                            <div className="border border-border-color overflow-hidden">
                                <div className="grid grid-cols-[1.5fr_1fr_1fr_0.8fr_1fr_0.8fr] gap-2 px-3 py-2 bg-dashboard-bg text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                    <span>Product</span>
                                    <span>Rate</span>
                                    <span>Total / Tank</span>
                                    <span>REI</span>
                                    <span>Target</span>
                                    <span>Method</span>
                                </div>
                                {[...selectedProducts]
                                    .sort(
                                        (a, b) => (a.line_number ?? 0) - (b.line_number ?? 0)
                                    )
                                    .map((p) => (
                                        <div
                                            key={p.id}
                                            className="grid grid-cols-[1.5fr_1fr_1fr_0.8fr_1fr_0.8fr] gap-2 px-3 py-2 border-t border-border-color text-sm"
                                        >
                                            <div>
                                                <p className="font-medium text-text-primary">
                                                    {p.product_name}
                                                </p>
                                                {(p.manufacturer || p.epa_registration_number) && (
                                                    <p className="text-xs text-text-secondary mt-0.5">
                                                        {[p.manufacturer, p.epa_registration_number]
                                                            .filter(Boolean)
                                                            .join(' · ')}
                                                    </p>
                                                )}
                                                {p.epa_lot_number && (
                                                    <p className="text-xs text-text-secondary">
                                                        Lot {p.epa_lot_number}
                                                    </p>
                                                )}
                                                {p.active_ingredient && (
                                                    <p className="text-xs text-text-secondary">
                                                        {p.active_ingredient}
                                                    </p>
                                                )}
                                            </div>
                                            <span className="text-text-primary">
                                                {p.application_rate}
                                            </span>
                                            <span className="text-text-secondary text-xs">
                                                {[p.total_amount_used, p.amount_per_tank]
                                                    .filter(Boolean)
                                                    .join(' / ') || '—'}
                                            </span>
                                            <span className="text-text-secondary">
                                                {p.rei_hours != null ? `${p.rei_hours}h` : '—'}
                                            </span>
                                            <span className="text-text-secondary">
                                                {p.target_pest || '—'}
                                            </span>
                                            <span className="text-text-secondary">
                                                {formatMethod(
                                                    resolveMethod(selectedApplication, p)
                                                )}
                                            </span>
                                        </div>
                                    ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className={detailLabelClasses}>Operator</label>
                                <p className="text-sm text-text-primary">
                                    {getOperatorName(selectedApplication.operator_id)}
                                </p>
                            </div>
                            <div>
                                <label className={detailLabelClasses}>Event method</label>
                                <p className="text-sm text-text-primary">
                                    {formatMethod(selectedApplication.method)}
                                </p>
                            </div>
                            {selectedApplication.area_size && (
                                <div>
                                    <label className={detailLabelClasses}>Area Size</label>
                                    <p className="text-sm text-text-primary">
                                        {selectedApplication.area_size}
                                    </p>
                                </div>
                            )}
                            {selectedApplication.applicator_license && (
                                <div>
                                    <label className={detailLabelClasses}>
                                        Applicator License #
                                    </label>
                                    <p className="text-sm text-text-primary">
                                        {selectedApplication.applicator_license}
                                    </p>
                                </div>
                            )}
                            {selectedLicenseKept && selectedLicenseKept.copied && (
                                <div>
                                    <label className={detailLabelClasses}>
                                        License on record
                                    </label>
                                    <p className="text-sm text-text-primary">
                                        {selectedLicenseKept.label}
                                    </p>
                                    {selectedLicenseKept.flag && (
                                        <p className="mt-1 text-xs font-sans text-amber-800 flex items-start gap-1">
                                            <AlertTriangle
                                                size={13}
                                                className="mt-0.5 shrink-0"
                                                aria-hidden="true"
                                            />
                                            <span>{selectedLicenseKept.flag}</span>
                                        </p>
                                    )}
                                </div>
                            )}
                            <div>
                                <label className={detailLabelClasses}>
                                    REI (longest in mix)
                                </label>
                                {longestRei == null && (
                                    <p className="text-sm text-text-secondary">
                                        No REI recorded for this mix
                                    </p>
                                )}
                                {longestRei === 0 && (
                                    <>
                                        <p className="text-sm text-text-primary">0 hours</p>
                                        <p className="text-sm text-text-secondary">
                                            No restricted-entry interval for this mix.
                                        </p>
                                    </>
                                )}
                                {longestRei != null && longestRei > 0 && (
                                    <>
                                        <p className="text-sm text-text-primary">
                                            {longestRei} hours
                                        </p>
                                        {selectedClock ? (
                                            <p className="text-sm text-text-primary">
                                                Open again {selectedClock.clearLabel}
                                            </p>
                                        ) : (
                                            <p className="text-xs text-text-secondary italic">
                                                Clear time unavailable: the application date
                                                is not usable.
                                            </p>
                                        )}
                                        {selectedStatus?.restricted && (
                                            <p className="text-sm font-heading font-black uppercase tracking-wider text-amber-800">
                                                {formatTimeLeft(selectedStatus.msLeft)}
                                            </p>
                                        )}
                                        {selectedClock?.timeEstimated && (
                                            <p className="text-xs text-text-secondary italic">
                                                (spray time not recorded, estimated)
                                            </p>
                                        )}
                                        {selectedClock && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    handlePrintReiNotice(selectedApplication)
                                                }
                                                className="mt-3 bg-panel-white border border-border-color text-text-primary px-3 py-2 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.6rem] uppercase tracking-[0.15em]"
                                            >
                                                <Printer className="w-3.5 h-3.5" />
                                                Print REI notice
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Read-only change history. The audit table is written by
                            triggers only; nothing here can edit it. */}
                        <div className="border-t border-border-color pt-4">
                            <h4 className="text-xs font-heading font-black uppercase tracking-wider text-text-secondary mb-3">
                                History
                            </h4>
                            <p className="text-xs text-text-secondary mb-3">
                                Shared logins: this identifies the account, not a person.
                            </p>
                            {historyLoading && (
                                <p className="text-sm text-text-secondary">Loading history...</p>
                            )}
                            {!historyLoading && historyError && (
                                <p role="alert" className="text-sm text-red-700">
                                    History could not be loaded: {historyError}
                                </p>
                            )}
                            {!historyLoading &&
                                !historyError &&
                                historyEntries.length === 0 && (
                                    <p className="text-sm text-text-secondary">
                                        No changes recorded since this entry was created.
                                    </p>
                                )}
                            {!historyLoading && !historyError && historyEntries.length > 0 && (
                                <ul className="space-y-2">
                                    {historyEntries.map((entry) => (
                                        <li
                                            key={entry.id}
                                            className="border border-border-color px-3 py-2"
                                        >
                                            <p className="text-xs text-text-secondary">
                                                {formatAuditWhen(entry.changedAt)}
                                                {' · '}
                                                {entry.changedBy || 'unknown'}
                                            </p>
                                            <p className="text-sm text-text-primary mt-0.5">
                                                {entry.lineLabel}
                                                {entry.action === 'DELETE' && (
                                                    <span className="ml-2 font-heading font-black uppercase tracking-wider text-[0.6rem] text-red-700">
                                                        Deleted
                                                    </span>
                                                )}
                                            </p>
                                            {entry.changes.length > 0 && (
                                                <ul className="mt-1 space-y-0.5">
                                                    {entry.changes.map((change) => (
                                                        <li
                                                            key={change.field}
                                                            className="text-xs text-text-secondary"
                                                        >
                                                            {labelField(change.field)}:{' '}
                                                            {formatAuditValue(change.from)}
                                                            {' -> '}
                                                            {formatAuditValue(change.to)}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        {(selectedApplication.weather_conditions ||
                            selectedApplication.temperature ||
                            selectedApplication.wind_speed) && (
                            <div className="border-t border-border-color pt-4">
                                <h4 className="text-xs font-heading font-black uppercase tracking-wider text-text-secondary mb-3">
                                    Weather Conditions
                                </h4>
                                <div className="grid grid-cols-3 gap-4">
                                    {selectedApplication.temperature && (
                                        <div>
                                            <label className={detailLabelClasses}>Temperature</label>
                                            <p className="text-sm text-text-primary">
                                                {measureWithUnit(selectedApplication.temperature, '°F')}
                                            </p>
                                        </div>
                                    )}
                                    {selectedApplication.wind_speed && (
                                        <div>
                                            <label className={detailLabelClasses}>Wind Speed</label>
                                            <p className="text-sm text-text-primary">
                                                {measureWithUnit(selectedApplication.wind_speed, ' mph')}
                                            </p>
                                        </div>
                                    )}
                                    {selectedApplication.wind_direction && (
                                        <div>
                                            <label className={detailLabelClasses}>
                                                Wind Direction
                                            </label>
                                            <p className="text-sm text-text-primary">
                                                {selectedApplication.wind_direction}
                                            </p>
                                        </div>
                                    )}
                                    {selectedApplication.humidity && (
                                        <div>
                                            <label className={detailLabelClasses}>Humidity</label>
                                            <p className="text-sm text-text-primary">
                                                {measureWithUnit(selectedApplication.humidity, '%')}
                                            </p>
                                        </div>
                                    )}
                                    {selectedApplication.weather_conditions && (
                                        <div>
                                            <label className={detailLabelClasses}>Conditions</label>
                                            <p className="text-sm text-text-primary">
                                                {selectedApplication.weather_conditions}
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="border-t border-border-color pt-4">
                            <h4 className="text-xs font-heading font-black uppercase tracking-wider text-text-secondary mb-3">
                                Compliance Details
                            </h4>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className={detailLabelClasses}>Info Exchange</label>
                                    <p className="text-sm text-text-primary">
                                        {/* "Not completed" read as a failure; on a course that
                                            applies only to its own property the element simply
                                            does not apply. */}
                                        {selectedApplication.worker_protection_exchange
                                            ? 'Completed'
                                            : 'Not applicable'}
                                    </p>
                                </div>
                                {selectedApplication.recommended_by && (
                                    <div>
                                        <label className={detailLabelClasses}>Recommended By</label>
                                        <p className="text-sm text-text-primary">
                                            {staffMembers.find((s) =>
                                                sameId(s.id, selectedApplication.recommended_by)
                                            )?.name || '--'}
                                        </p>
                                    </div>
                                )}
                                {selectedApplication.equipment_used && (
                                    <div>
                                        <label className={detailLabelClasses}>Equipment Used</label>
                                        <p className="text-sm text-text-primary">
                                            {selectedApplication.equipment_used}
                                        </p>
                                    </div>
                                )}
                            </div>
                            {selectedApplication.worker_protection_requirements && (
                                <div className="mt-3">
                                    <label className={detailLabelClasses}>
                                        Worker Protection Requirements
                                    </label>
                                    <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap">
                                        {selectedApplication.worker_protection_requirements}
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Every record says where it came from: "Typed" for the form,
                            "Old Tom, from a photo" and friends for Tom, and
                            "Before source tracking." for anything older. */}
                        <div className="border-t border-border-color pt-4">
                            <h4 className="text-xs font-heading font-black uppercase tracking-wider text-text-secondary mb-3">
                                Where this record came from
                            </h4>
                            <p className="text-sm text-text-primary">
                                {entrySourceLabel(selectedApplication.entry_source)}
                            </p>
                            {selectedConfirmation && (
                                <p className="text-xs text-text-secondary mt-1">
                                    {selectedConfirmation}
                                </p>
                            )}
                            {isTomSource(selectedApplication.entry_source) &&
                                selectedApplication.source_media_path && (
                                    <button
                                        onClick={() =>
                                            handleOpenSourceMedia(
                                                selectedApplication.source_media_path as string
                                            )
                                        }
                                        className="mt-3 bg-panel-white border border-border-color text-text-primary px-4 py-2 shadow-sm font-heading font-black hover:bg-dashboard-bg transition-all text-[0.65rem] uppercase tracking-[0.15em]"
                                    >
                                        View original
                                    </button>
                                )}
                            {sourceMediaError && (
                                <p className="text-xs text-red-700 mt-2">{sourceMediaError}</p>
                            )}
                            {selectedApplication.source_transcript && (
                                <div className="mt-3">
                                    <label className={detailLabelClasses}>Transcript</label>
                                    <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap">
                                        {selectedApplication.source_transcript}
                                    </p>
                                </div>
                            )}
                        </div>

                        {selectedApplication.notes && (
                            <div className="border-t border-border-color pt-4">
                                <label className={detailLabelClasses}>Notes</label>
                                <p className="text-sm text-text-primary whitespace-pre-wrap">
                                    {selectedApplication.notes}
                                </p>
                            </div>
                        )}

                        <div className="flex gap-3 pt-4 border-t border-border-color">
                            <button
                                onClick={() => setIsDetailModalOpen(false)}
                                className="flex-1 bg-panel-white border border-border-color px-6 py-3 font-heading font-black text-xs uppercase tracking-wider text-text-primary hover:bg-dashboard-bg transition-colors"
                            >
                                Close
                            </button>
                            <button
                                onClick={() => {
                                    setIsDetailModalOpen(false);
                                    setEditingApplication(selectedApplication);
                                }}
                                className="bg-panel-white border border-border-color text-text-primary px-4 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-dashboard-bg transition-all text-[0.65rem] uppercase tracking-[0.15em]"
                            >
                                <Edit2 className="w-3.5 h-3.5" />
                                Edit
                            </button>
                            <button
                                onClick={() => handleDeleteApplication(selectedApplication)}
                                className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-red-100 transition-all text-[0.65rem] uppercase tracking-[0.15em]"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                            </button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
}
