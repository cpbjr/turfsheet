// ============================================================
// Job Templates (primary jobs library)
// ============================================================

export type DayOfWeek = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export type MowDirection = '12-6' | '2-8' | '3-9' | '4-10';
export type MowPattern = 'Double Cut (Cross)' | 'Double Cut (Parallel)' | 'No Cleanup';
export type JobType = 'General' | 'Mowing';

export interface Job {
  id: string;
  title: string;
  description?: string;
  crew_needed: number;
  priority?: 'Low' | 'Normal' | 'High' | 'Urgent';
  section: 'First Jobs' | 'Second Jobs';
  is_scheduled: boolean;
  scheduled_days: DayOfWeek[];
  job_type: JobType;
  mow_direction?: MowDirection;
  hoc?: number;
  mow_pattern?: MowPattern;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Scheduled Job Queue (auto-populated daily inbox)
// ============================================================

export interface ScheduledJobQueue {
  id: string;
  job_id: string;
  queue_date: string; // ISO date YYYY-MM-DD
  dismissed: boolean;
  created_at: string;
  updated_at: string;
}

export interface ScheduledJobQueueWithJob extends ScheduledJobQueue {
  job: Job;
}

// ============================================================
// Staff
// ============================================================

export interface Staff {
  // TODO: the DB column is SERIAL, so this arrives as a number at runtime.
  // Correcting it cascades into DailyAssignment.staff_id and the whiteboard
  // components - a repo-wide id-type sweep is its own task. Compare with
  // sameId() from lib/utils until then.
  id: string;
  role: string;
  sort_order: number; // Hierarchical rank for display order (1=highest)
  name: string;
  telephone: string;
  telegram_id: string;
  /** Idaho applicator license; autofills the log per IDAPA 02.03.03.101.01(m). */
  applicator_license?: string;
  /**
   * The GoTrue login this staff row belongs to. Lower-cased on save.
   * turfsheet.current_staff_id() matches it against the JWT email.
   */
  login_email?: string | null;
  notes?: string;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Daily Board (metadata for the day)
// ============================================================

export interface DailyBoard {
  id: string;
  board_date: string; // ISO date YYYY-MM-DD
  sunrise_time?: string; // HH:MM format
  announcements?: string;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Daily Assignments (one primary job per staff per date)
// ============================================================

export interface DailyAssignment {
  id: string;
  staff_id: string;
  job_id: string;
  assignment_date: string; // ISO date YYYY-MM-DD
  notes?: string;
  completed_at?: string; // ISO timestamp, null = in progress
  created_at: string;
  updated_at: string;
}

export interface DailyAssignmentWithDetails extends DailyAssignment {
  job: Job;
}

// One row on the whiteboard: staff + their one primary job
export interface WhiteboardRow {
  staff: Staff;
  primaryJob?: DailyAssignmentWithDetails;
}

// ============================================================
// Second Job Board (free-text daily task list)
// ============================================================

export interface SecondJobBoardItem {
  id: string;
  board_date: string; // ISO date YYYY-MM-DD
  description: string; // Free text as the super writes it
  sort_order: number;
  priority?: string; // Single letter A-Z, null = not yet prioritized
  grabbed_by?: string; // staff_id who grabbed it, null = available
  grabbed_at?: string; // ISO timestamp, null = available
  carried_from?: string; // ISO date if carried over, null = new today
  created_at: string;
  updated_at: string;
}

// With joined staff details for display
export interface SecondJobBoardItemWithStaff extends SecondJobBoardItem {
  staff?: Staff; // The person who grabbed it (null if ungrabbed)
}

// ============================================================
// Staff Skills (capability tracking)
// ============================================================

export type SkillSource = 'hardcoded' | 'learned';

export interface StaffSkill {
  id: string;
  staff_id: string;
  skill_name: string;
  source: SkillSource;
  times_completed: number;
  last_completed_at?: string;
  created_at: string;
  updated_at: string;
}

// Schedules (default and staff-specific)
// ============================================================

export interface DaySchedule {
  isOn: boolean;
  startTime: string; // HH:MM format (e.g., "07:30")
  endTime: string;   // HH:MM format (e.g., "14:30")
}

export interface WeeklySchedule {
  monday: DaySchedule;
  tuesday: DaySchedule;
  wednesday: DaySchedule;
  thursday: DaySchedule;
  friday: DaySchedule;
  saturday: DaySchedule;
  sunday: DaySchedule;
}

// Global default schedule (single row in database)
export interface DefaultSchedule extends WeeklySchedule {
  id: string;
  created_at: string;
  updated_at: string;
}

// Staff-specific schedule (one per staff member)
export interface StaffSchedule extends WeeklySchedule {
  id: string;
  staff_id: string;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Project Board (superintendent's project backlog)
// ============================================================

export interface ProjectSection {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export type ProjectStatus = 'active' | 'completed' | 'on_hold';

export interface Project {
  id: string;
  section_id: string;
  title: string;
  priority?: string; // Single letter A-Z (matches whiteboard)
  description?: string;
  status: ProjectStatus;
  estimated_start_date?: string;
  estimated_end_date?: string;
  estimated_hours?: number;
  estimated_cost?: number;
  actual_cost?: number;
  estimated_crew_size?: number;
  required_roles?: string;
  notes?: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Equipment (inventory management)
// ============================================================

export interface Equipment {
  id: string;
  name: string;
  equipment_number?: string;
  category: 'Mowers' | 'Carts' | 'Tools' | 'Other';
  model?: string;
  manufacturer?: string;
  description?: string;
  status: 'Active' | 'Maintenance' | 'Retired';
  purchase_date?: string;
  purchase_cost?: number;
  maintenance_notes?: string;
  last_serviced_date?: string;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Chemical Products (product library for spray calculations)
// ============================================================

export type ChemicalProductType =
  | 'FERTILIZER'
  | 'HERBICIDE'
  | 'FUNGICIDE'
  | 'INSECTICIDE'
  | 'PGR'
  | 'ALGAECIDE'
  | 'IRON_SUPPLEMENT'
  | 'SURFACTANT'
  | 'OTHER';

export type RateUnit = 'oz/1000sqft' | 'lbs/1000sqft' | 'lbs/acre' | 'oz/acre' | 'ppm';

export type SignalWord = 'CAUTION' | 'WARNING' | 'DANGER';

/** The unit a product's stock is counted in. Anything else is refused. */
export type StockUnit = 'lbs' | 'oz' | 'gal' | 'qt' | 'pt' | 'fl oz';

/** The four ways a product's stock can change. */
export type StockMoveKind = 'received' | 'sprayed' | 'corrected' | 'reversal';

/** One row of turfsheet.stock_moves. A move is history: never edited, never deleted. */
export interface StockMove {
  id: number;
  product_id: number;
  occurred_on: string;
  kind: StockMoveKind;
  /** Signed, in the product's stock unit. sprayed is negative. */
  amount: number;
  staff_id?: number | null;
  note?: string | null;
  application_id?: string | null;
  /** The spray line a sprayed or reversal move came from. */
  line_id?: string | null;
  created_at: string;
}

/** One row of turfsheet.inventory_on_hand: the latest count plus later moves. */
export interface InventoryOnHand {
  product_id: number;
  product_name: string;
  stock_unit: StockUnit;
  package_size?: number | null;
  package_name?: string | null;
  /** Zero when nobody has counted this product yet. */
  move_count: number;
  on_hand: number;
  last_change_on?: string | null;
  last_change_at?: string | null;
  last_kind?: StockMoveKind | null;
  last_note?: string | null;
  last_staff_name?: string | null;
}

export interface ChemicalProduct {
  id: number;
  name: string;
  type: ChemicalProductType;
  manufacturer?: string;
  epa_registration?: string;
  active_ingredient?: string;
  concentration_pct?: number;
  analysis?: string;
  rei_hours: number;
  default_rate?: number;
  rate_unit: RateUnit;
  carrier_volume_gal: number;
  signal_word?: SignalWord;
  warnings?: string;
  max_wind_mph?: number;
  min_temp_f?: number;
  max_temp_f?: number;
  rain_delay_hours?: number;
  notes?: string;
  is_active: boolean;
  /** The unit the shed counts this product in. Defaults to lbs in the database. */
  stock_unit?: StockUnit;
  /** liquid or dry, so an ounce is never guessed. Null until somebody says. */
  liquid_or_dry?: 'liquid' | 'dry' | null;
  /** How much one package holds, in stock_unit. Null when packages are not counted. */
  package_size?: number | null;
  /** bag, jug, case, tote. */
  package_name?: string | null;
  /**
   * How long the mix may stand before it goes out, read off the label. Course
   * data: 'not_checked' means nobody read it, which is never the same as safe.
   */
  tank_hold_kind?: 'not_checked' | 'overnight' | 'same_day' | 'hours';
  /** Set only when tank_hold_kind is 'hours'. */
  tank_hold_hours?: number | null;
  /** The label's own words, quoted back to the applicator. */
  tank_hold_wording?: string | null;
  /** Where that wording came from, so it can be checked again. */
  tank_hold_source_url?: string | null;
  /** True when the label recommends same-day use rather than requiring it. */
  tank_hold_is_recommendation?: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Gallons of a mix kept in the tank for the next spray of that same mix.
 *
 * One open row per mix key (turfsheet.kept_mixes has a partial unique index on
 * mix_key where used_on is null), so a keep adds to the row that is already
 * open instead of growing a second one. used_on is the day the rest was spent
 * or dumped; used_application_id is the record that spent it.
 */
export interface KeptMix {
  id: number;
  mix_key: string;
  mix_name: string;
  gallons: number;
  kept_on: string;
  application_id: string | null;
  used_on: string | null;
  used_application_id: string | null;
  created_at?: string;
}

// ============================================================
// Pesticide Applications (regulatory compliance)
// ============================================================

export type KnownApplicationMethod =
  | 'spray'
  | 'granular'
  | 'broadcast_by_hand'
  | 'spot_treatment'
  | 'aquatic_treatment'
  | 'injection'
  | 'drench';

/** Free text is permitted via the form's "Other" escape hatch; known slugs still autocomplete. */
export type ApplicationMethod = KnownApplicationMethod | (string & {});

/**
 * One spray event. Shared ops/context fields live here exactly once — there is
 * no cascade to keep in sync, because there are no sibling rows to sync with.
 */
export interface PesticideApplicationEvent {
  id: string;
  application_date: string;
  application_time?: string;
  area_applied: string;
  area_size?: string;
  /** Event-level method; a product line may override it. */
  method?: ApplicationMethod;
  operator_id?: number;
  applicator_license?: string;
  recommended_by?: number;
  equipment_used?: string;
  temperature?: string;
  wind_speed?: string;
  wind_direction?: string;
  humidity?: string;
  weather_conditions?: string;
  worker_protection_exchange: boolean;
  worker_protection_requirements?: string;
  /** IDAPA 02.03.03.101.01(o): name of the grower or operator contacted. */
  wps_contact_name?: string;
  /** IDAPA 02.03.03.101.01(o): date of contact. */
  wps_contact_date?: string;
  /** IDAPA 02.03.03.101.01(o): time of contact. */
  wps_contact_time?: string;
  /** IDAPA 02.03.03.101.01(n): required only for Apprentice Category (CA) holders. */
  supervisor_name?: string;
  supervisor_license?: string;
  notes?: string;
  /**
   * Provenance, added 2026-12-19. All optional and absent on anything the form
   * writes, because the form's mapper (toEventRow) must never carry them: an
   * edit would otherwise overwrite a Tom record's source with 'form'.
   * Written once, by turfsheet.log_tom_application.
   */
  entry_source?: string | null;
  source_media_path?: string | null;
  source_transcript?: string | null;
  confirmed_by_staff_id?: number | null;
  confirmed_at?: string | null;
  confirmed_via?: string | null;
  /**
   * The license kept on the record, added 2026-12-19 (card 1d). Both are
   * written once by turfsheet.copy_license_on_record() from the operator's
   * license on the spray date, and never rewritten: a later renewal does not
   * change an old record. Read-only here, so the form never sends them back.
   * Null on records written before the card existed.
   */
  license_number_on_record?: string | null;
  license_status_on_record?: string | null;
  /**
   * What the mix covered and how much went out, added 2026-12-23. The record
   * keeps the printed text (area_applied, area_size) as well: the numeric
   * columns are the same facts a machine can add up.
   */
  holes?: number[] | null;
  surfaces?: string[] | null;
  acres?: number | null;
  gallons_mixed?: number | null;
  gallons_sprayed?: number | null;
  /**
   * True when this record was written without changing stock: the leftover mix
   * sprayed on the rough or the range. turfsheet.record_spray_stock_move()
   * skips every line of such a row, so the product is not subtracted twice.
   */
  stock_excluded?: boolean;
  tank_count?: number | null;
  created_at: string;
  updated_at: string;
}

/**
 * Single-row course identity and location.
 * `street_address` backs IDAPA 02.03.03.101.01(c) on the printed log; it is a
 * distinct requirement from the per-application `area_applied`, which is (b).
 */
export interface CourseSettings {
  id: number;
  course_name?: string;
  street_address?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  legal_description?: string;
  latitude?: number;
  longitude?: number;
  /** IANA zone, used for the weather request and the end-of-day nudge. */
  timezone?: string;
  /** Years a spray record is kept. Floored at 2, and at the state minimum. */
  retention_years?: number;
  /** Local time the end-of-day nudge fires, as HH:MM(:SS). */
  eod_nudge_time?: string;
  /** Default sprayer, nozzle and similar text, as a plain key/value object. */
  equipment_defaults?: Record<string, string>;
  /** Holes the course plays: 9, 18 or 27. Course data, never a constant. */
  hole_count?: number;
  /** The course's usual gallons of carrier per acre. Course data. */
  water_rate_gal_per_acre?: number;
  /** Staff roles that may record a received product. Course data, enforced in the database. */
  inventory_receive_roles?: string[];
  /** Staff roles that may record a shed count. Course data, enforced in the database. */
  inventory_correct_roles?: string[];
  /** Where mix left in the tank can go, in the order the screen offers them. */
  leftover_destinations?: string[];
  created_at: string;
  updated_at: string;
}

/** One product line within a spray event. */
export interface PesticideApplicationProduct {
  id: string;
  application_id: string;
  line_number: number;
  product_name: string;
  epa_registration_number?: string;
  active_ingredient?: string;
  manufacturer?: string;
  epa_lot_number?: string;
  application_rate: string;
  rate_unit?: string;
  total_amount_used?: string;
  amount_per_tank?: string;
  rei_hours?: number;
  /** Per-product: one tank mix can legitimately target several pests. */
  target_pest?: string;
  /** NULL inherits the event's method. */
  method?: ApplicationMethod;
  /** The library product this line came from, when it came from one. */
  product_id?: number | null;
  /** The numeric total actually used, in total_used_unit. */
  total_used?: number | null;
  total_used_unit?: string | null;
  legacy_source_id?: string;
  created_at: string;
  updated_at: string;
}

/** An event with its product lines embedded — the shape every read returns. */
export interface PesticideApplicationWithProducts extends PesticideApplicationEvent {
  products: PesticideApplicationProduct[];
}

/** Write-side draft for the event half of the form (all inputs are strings). */
export interface EventDraft {
  application_date: string;
  application_time: string;
  area_applied: string;
  area_size: string;
  method: string;
  operator_id: string;
  applicator_license: string;
  recommended_by: string;
  equipment_used: string;
  temperature: string;
  wind_speed: string;
  wind_direction: string;
  humidity: string;
  weather_conditions: string;
  worker_protection_exchange: boolean;
  worker_protection_requirements: string;
  wps_contact_name: string;
  wps_contact_date: string;
  wps_contact_time: string;
  supervisor_name: string;
  supervisor_license: string;
  notes: string;
  /** Holes the record covers. Empty means none were chosen, not zero holes. */
  holes: number[];
  /** Surfaces the record covers: fairway, approach, tee, green, collar. */
  surfaces: string[];
  acres: string;
  gallons_mixed: string;
  gallons_sprayed: string;
  tank_count: string;
  /** Leftover records set this true so the database writes no stock move. */
  stock_excluded?: boolean;
}

/** Write-side draft for one product line. */
export interface ProductLineDraft {
  /** Client-only React key, minted with crypto.randomUUID(). Never the array index. */
  key: string;
  /** Present only when editing a line that already exists in the database. */
  id?: string;
  product_name: string;
  epa_registration_number: string;
  active_ingredient: string;
  manufacturer: string;
  epa_lot_number: string;
  application_rate: string;
  rate_unit: string;
  total_amount_used: string;
  amount_per_tank: string;
  rei_hours: string;
  target_pest: string;
  /** Blank inherits the event's method. */
  method: string;
  /** The library product this line came from, when it came from one. */
  product_id: number | null;
  total_used: string;
  total_used_unit: string;
}

export interface PesticideApplicationDraft {
  event: EventDraft;
  lines: ProductLineDraft[];
}

/**
 * Where the mix left in the tank went, answered at record time.
 *
 * The form hands this back with the draft when the answer is a real
 * destination. It is not part of the record's own columns: it becomes a second
 * application row with stock_excluded set.
 */
export interface LeftoverAnswer {
  destination: string;
  gallons: number;
}

/**
 * The recipe the calculator was working from, handed to the form so an edit of
 * the gallons sprayed recomputes the totals with the same math.
 */
export interface CalculatorMix {
  tankGallons: number;
  gallonsPerAcre: number;
  products: { productId: number; amount: number; unit: string; basis: string }[];
  /** The concentration key that identifies this mix for kept-gallons credit. */
  mixKey?: string | null;
  /** The saved mix's name, for display only. Never part of the key. */
  templateName?: string | null;
  /** The sprayer's tank size the loads were split by. */
  loadTankGallons?: number | null;
  /** The kept row this record's first load was credited from. */
  keptMixId?: number | null;
  /** Gallons credited from that row when the record was handed over. */
  keptGallons?: number | null;
}

/** Spray calculator hand-off into the application form. */
export interface CalculatorRecordPayload {
  event: Partial<EventDraft>;
  lines: Omit<ProductLineDraft, 'key'>[];
  mix?: CalculatorMix;
}

/** One flattened row of the regulator log: event context + a single product line. */
export interface PesticideLogLine {
  event: PesticideApplicationWithProducts;
  product?: PesticideApplicationProduct;
}

// ============================================================
// Spray Mix Templates
// ============================================================

/** What a recipe amount is measured against. */
export type RecipeAmountUnit = 'lbs' | 'oz' | 'gal' | 'qt' | 'pt' | 'fl oz';
export type RecipeAmountBasis = 'per_tank' | 'per_acre' | 'per_1000sqft';

/**
 * One stored product row. The shape the calculator writes is
 * {productId, amount, unit, basis}. A row written before 2026-12-23 holds
 * {productId, rate, rateUnit} instead, and the math refuses it with a visible
 * error rather than reading it as zero.
 */
export interface SprayMixProductRow {
  productId: number;
  amount?: number;
  unit?: string;
  basis?: string;
  /** Old shape only. */
  rate?: string;
  rateUnit?: string;
}

export interface SprayMixTemplate {
  id: number;
  name: string;
  description?: string;
  area_sqft?: number;
  /** Gallons the recipe's amounts are written for. 0 means a dry mix. */
  tank_size_gal?: number;
  /** Gallons of carrier per acre. Null on a row written before 2026-12-23. */
  gallons_per_acre?: number | null;
  /** Kept for the old rows; the calculator reads gallons_per_acre. */
  carrier_rate?: number | null;
  products: SprayMixProductRow[];
  /** When the mix was retired. Null or absent means active. */
  retired_at?: string | null;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Sprayers, hole groups, acreage
// ============================================================

/** A sprayer the course runs. Course data, edited in the app. */
export interface Sprayer {
  id: number;
  name: string;
  tank_gallons: number;
  gallons_per_acre?: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** A saved set of holes and surfaces. Any set: not a nine, not a fixed split. */
export interface HoleGroup {
  id: number;
  name: string;
  holes: number[];
  surfaces: string[];
  created_at: string;
  updated_at: string;
}

/**
 * One hole, read from turfsheet.holes. Par is null until the superintendent
 * sets it. A row above course_settings.hole_count is hidden, not deleted.
 */
export interface CourseHole {
  hole_number: number;
  par: number | null;
}

/** Hole acreage, read from turfsheet.course_features. */
export interface CourseFeatureAcreage {
  id: string;
  hole_number: number | null;
  feature_type: string;
  area_sq_ft: number | null;
}

/** The five surfaces the calculator plans by. Maps to a course_features type. */
export type SpraySurface = 'fairway' | 'approach' | 'tee' | 'green' | 'collar';

// ============================================================
// Calendar Events
// ============================================================

export type CalendarEventType = 'tournament' | 'championship' | 'event' | 'maintenance' | 'holiday' | 'other';

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  event_date: string;
  end_date?: string;
  event_type: CalendarEventType;
  all_day: boolean;
  start_time?: string;
  end_time?: string;
  color?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Staff Time Off (DB table exists, UI deferred)
// ============================================================

export type TimeOffReason = 'vacation' | 'sick' | 'personal' | 'other';
export type TimeOffStatus = 'pending' | 'approved' | 'denied';

export interface StaffTimeOff {
  id: string;
  staff_id: string;
  start_date: string;
  end_date: string;
  reason?: TimeOffReason;
  notes?: string;
  status: TimeOffStatus;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Maintenance Issues (Maintenance integration via Old Tom)
// ============================================================

export type IssueStatus = 'Open' | 'In Progress' | 'Completed';
export type IssuePriority = 'Low' | 'Medium' | 'High';

export interface MaintenanceIssue {
  id: number;
  issue_number: number;
  description: string;
  location_area?: string;
  location_detail?: string;
  location_position?: string;
  status: IssueStatus;
  priority: IssuePriority;
  reporter_name?: string;
  reporter_telegram_id?: string;
  photo_url?: string;
  notes?: string;
  assigned_to?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

export interface MaintenanceReporter {
  telegram_id: string;
  name: string;
  role?: string;
  is_active: boolean;
  message_count: number;
  last_message_date?: string;
  created_at: string;
  updated_at: string;
}
