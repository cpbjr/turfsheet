import { useEffect, useState } from 'react';
import { useSettings } from '../contexts/useSettings';
import { Check, RotateCcw } from 'lucide-react';
import {
  fetchCourseSettings,
  fetchHoles,
  fetchStateRetentionMinimum,
  insertHoleRows,
  saveCourseSettings,
} from '../lib/pesticideData';
import {
  courseSettingsErrorMessage,
  courseSettingsToForm,
  formToCourseSettingsUpdate,
  validateCourseSettings,
} from '../lib/courseSettings';
import type { CourseSettingsForm } from '../lib/courseSettings';
import { HOLE_COUNT_OPTIONS, holeCountChange } from '../lib/holeSurfaces';
import HoleParEditor from '../components/HoleParEditor';
import type { CourseHole } from '../types';

/**
 * Settings.
 *
 * Course fields are course data: they are read from turfsheet.course_settings
 * and saved back to it, so what the printed log says does not depend on which
 * browser typed it. Work hours, the dashboard view and the notification
 * switches stay per user in localStorage.
 */

const TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Boise',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
];

const TIMEZONE_LABELS: Record<string, string> = {
  'America/New_York': 'Eastern Time',
  'America/Chicago': 'Central Time',
  'America/Denver': 'Mountain Time',
  'America/Boise': 'Mountain Time (Boise)',
  'America/Phoenix': 'Arizona Time',
  'America/Los_Angeles': 'Pacific Time',
  'America/Anchorage': 'Alaska Time',
  'Pacific/Honolulu': 'Hawaii Time',
};

const inputClasses =
  'w-full px-4 py-2 border border-border-color rounded font-sans focus:outline-none focus:border-turf-green';
const labelClasses =
  'block text-sm font-sans font-medium text-text-primary mb-2';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export default function Settings() {
  const { settings, updateSettings, resetSettings } = useSettings();

  const [form, setForm] = useState<CourseSettingsForm>(courseSettingsToForm(null));
  const [holes, setHoles] = useState<CourseHole[]>([]);
  const [savedHoleCount, setSavedHoleCount] = useState(18);
  const [stateMinRetention, setStateMinRetention] = useState<number | null>(null);
  const [loadingCourse, setLoadingCourse] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [prefsSaved, setPrefsSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const [row, holeRows] = await Promise.all([fetchCourseSettings(), fetchHoles()]);
        if (cancelled) return;
        const next = courseSettingsToForm(row);
        setForm(next);
        setHoles(holeRows);
        setSavedHoleCount(Number(next.hole_count) || 18);
        const minimum = await fetchStateRetentionMinimum(next.state);
        if (!cancelled) setStateMinRetention(minimum);
      } catch (err) {
        if (!cancelled) setLoadError(courseSettingsErrorMessage(err));
      } finally {
        if (!cancelled) setLoadingCourse(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const setField = <K extends keyof CourseSettingsForm>(
    key: K,
    value: CourseSettingsForm[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSaveState('idle');
    setSaveError(null);
  };

  const equipmentValue = (key: string) => form.equipment_defaults?.[key] ?? '';

  const setEquipment = (key: string, value: string) => {
    const next = { ...(form.equipment_defaults ?? {}) };
    if (value.trim() === '') {
      delete next[key];
    } else {
      next[key] = value;
    }
    setField('equipment_defaults', next);
  };

  const handleSaveCourse = async () => {
    const found = validateCourseSettings(form, {
      stateMinRetention: stateMinRetention ?? undefined,
    });
    setProblems(found);
    if (found.length > 0) {
      setSaveState('error');
      setSaveError(null);
      return;
    }

    setSaveState('saving');
    setSaveError(null);
    try {
      const saved = await saveCourseSettings(formToCourseSettingsUpdate(form));
      // Growing the hole count adds the missing hole rows; shrinking only
      // hides the extra holes. holeCountChange never asks for a delete.
      const countChange = holeCountChange(
        saved.hole_count ?? 18,
        holes.map((row) => row.hole_number)
      );
      if (countChange.add.length > 0) {
        try {
          await insertHoleRows(countChange.add);
        } catch (holeErr) {
          setSaveError(
            courseSettingsErrorMessage(holeErr).replace(
              'Nothing was saved.',
              'The course saved, but the new hole rows were not added.'
            )
          );
          setSaveState('error');
          return;
        }
      }
      const nextHoles = await fetchHoles();
      setHoles(nextHoles);
      setSavedHoleCount(saved.hole_count ?? 18);
      setForm(courseSettingsToForm(saved));
      setSaveState('saved');
      window.setTimeout(
        () => setSaveState((current) => (current === 'saved' ? 'idle' : current)),
        2500
      );
    } catch (err) {
      setSaveError(courseSettingsErrorMessage(err));
      setSaveState('error');
    }
  };

  const handlePrefsSaved = () => {
    setPrefsSaved(true);
    window.setTimeout(() => setPrefsSaved(false), 2000);
  };

  const handleReset = () => {
    if (confirm('Reset your personal preferences to defaults?')) {
      resetSettings();
      handlePrefsSaved();
    }
  };

  const formatTimeForDisplay = (time: string) => {
    const [hours, minutes] = time.split(':');
    const hour = parseInt(hours);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    return `${displayHour}:${minutes} ${ampm}`;
  };

  const retentionFloor = Math.max(2, stateMinRetention ?? 2);

  return (
    <div className="min-h-screen bg-dashboard-bg p-8">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-heading font-bold text-text-primary mb-2">
            Settings
          </h1>
          <p className="text-text-secondary font-sans">
            Course details are saved to the database. Your own preferences stay in this browser.
          </p>
        </div>

        {/* Settings Form */}
        <div className="bg-panel-white border border-border-color rounded-lg shadow-sm">
          {/* Dashboard Preferences */}
          <div className="p-6 border-b border-border-color">
            <h2 className="text-lg font-heading font-bold text-text-primary mb-4">
              Dashboard
            </h2>

            <div className="space-y-4">
              <div>
                <label className={labelClasses}>Default Dashboard View</label>
                <div className="space-y-2">
                  <label className="flex items-center gap-3 p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                    <input
                      type="radio"
                      name="dashboardView"
                      value="whiteboard"
                      checked={settings.defaultDashboardView === 'whiteboard'}
                      onChange={(e) => {
                        updateSettings({ defaultDashboardView: e.target.value as 'whiteboard' });
                        handlePrefsSaved();
                      }}
                      className="w-4 h-4 text-turf-green"
                    />
                    <div className="flex-1">
                      <div className="font-sans font-medium text-text-primary">
                        Staff Whiteboard
                      </div>
                      <div className="text-sm text-text-secondary">
                        Staff-centric view with primary and second jobs (recommended)
                      </div>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                    <input
                      type="radio"
                      name="dashboardView"
                      value="classic"
                      checked={settings.defaultDashboardView === 'classic'}
                      onChange={(e) => {
                        updateSettings({ defaultDashboardView: e.target.value as 'classic' });
                        handlePrefsSaved();
                      }}
                      className="w-4 h-4 text-turf-green"
                    />
                    <div className="flex-1">
                      <div className="font-sans font-medium text-text-primary">
                        Classic Dashboard
                      </div>
                      <div className="text-sm text-text-secondary">
                        Job-centric view with sections and priorities
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Course Profile — database backed */}
          <div className="p-6 border-b border-border-color">
            <h2 className="text-lg font-heading font-bold text-text-primary mb-1">
              Course
            </h2>
            <p className="text-sm text-text-secondary mb-4">
              These values print on every application log and drive the weather request.
            </p>

            {loadingCourse && (
              <p className="text-sm font-sans text-text-secondary">Loading course settings...</p>
            )}

            {loadError && !loadingCourse && (
              <p className="text-sm font-sans text-red-600 mb-4">{loadError}</p>
            )}

            {!loadingCourse && !loadError && (
              <div className="space-y-4">
                <div>
                  <label className={labelClasses}>Course Name</label>
                  <input
                    type="text"
                    value={form.course_name}
                    onChange={(e) => setField('course_name', e.target.value)}
                    placeholder="e.g. Pinecrest Hills Golf Club"
                    className={inputClasses}
                  />
                </div>

                <div>
                  <label className={labelClasses}>Street Address</label>
                  <input
                    type="text"
                    value={form.street_address}
                    onChange={(e) => setField('street_address', e.target.value)}
                    placeholder="e.g. 4820 Pinecrest Ridge Road"
                    className={inputClasses}
                  />
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="col-span-1">
                    <label className={labelClasses}>City</label>
                    <input
                      type="text"
                      value={form.city}
                      onChange={(e) => setField('city', e.target.value)}
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className={labelClasses}>State</label>
                    <input
                      type="text"
                      value={form.state}
                      onChange={(e) => setField('state', e.target.value.toUpperCase())}
                      placeholder="ID"
                      maxLength={2}
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className={labelClasses}>Postal Code</label>
                    <input
                      type="text"
                      value={form.postal_code}
                      onChange={(e) => setField('postal_code', e.target.value)}
                      className={inputClasses}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelClasses}>Legal Description</label>
                  <input
                    type="text"
                    value={form.legal_description}
                    onChange={(e) => setField('legal_description', e.target.value)}
                    placeholder="Used when there is no street address"
                    className={inputClasses}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClasses}>Latitude</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.latitude}
                      onChange={(e) => setField('latitude', e.target.value)}
                      placeholder="42.5832"
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className={labelClasses}>Longitude</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.longitude}
                      onChange={(e) => setField('longitude', e.target.value)}
                      placeholder="-114.4701"
                      className={inputClasses}
                    />
                  </div>
                </div>
                <p className="text-xs text-text-secondary -mt-2">
                  Both or neither. With no coordinates the weather panels ask for them instead of
                  guessing a location.
                </p>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClasses}>Timezone</label>
                    <select
                      value={form.timezone}
                      onChange={(e) => setField('timezone', e.target.value)}
                      className={inputClasses}
                    >
                      {TIMEZONES.map((zone) => (
                        <option key={zone} value={zone}>
                          {TIMEZONE_LABELS[zone] ?? zone}
                        </option>
                      ))}
                      {!TIMEZONES.includes(form.timezone) && form.timezone !== '' && (
                        <option value={form.timezone}>{form.timezone}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className={labelClasses}>End-of-Day Nudge</label>
                    <input
                      type="time"
                      value={form.eod_nudge_time}
                      onChange={(e) => setField('eod_nudge_time', e.target.value)}
                      className={inputClasses}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelClasses}>Record Retention (years)</label>
                  <input
                    type="number"
                    min={retentionFloor}
                    step={1}
                    value={form.retention_years}
                    onChange={(e) => setField('retention_years', e.target.value)}
                    className={inputClasses}
                  />
                  <p className="mt-1 text-xs text-text-secondary">
                    Minimum {retentionFloor} years
                    {stateMinRetention != null
                      ? ` for ${form.state || 'this state'} (IDAPA 02.03.03.101.01).`
                      : ' (IDAPA 02.03.03.101.01).'}
                    {' '}Records newer than this cannot be deleted.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClasses} htmlFor="hole-count">
                      Holes
                    </label>
                    <select
                      id="hole-count"
                      value={form.hole_count}
                      onChange={(e) => setField('hole_count', e.target.value)}
                      className={inputClasses}
                    >
                      {HOLE_COUNT_OPTIONS.map((count) => (
                        <option key={count} value={count}>
                          {count} holes
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-text-secondary">
                      Growing the count adds the missing holes. Shrinking it hides the extra holes
                      and keeps their par and acreage.
                    </p>
                  </div>
                  <div>
                    <label className={labelClasses} htmlFor="water-rate">
                      Water Rate (gal per acre)
                    </label>
                    <input
                      id="water-rate"
                      type="number"
                      inputMode="decimal"
                      min={0.01}
                      max={9999.99}
                      step={0.01}
                      value={form.water_rate_gal_per_acre}
                      onChange={(e) => setField('water_rate_gal_per_acre', e.target.value)}
                      className={inputClasses}
                    />
                    <p className="mt-1 text-xs text-text-secondary">
                      Gallons of carrier the course uses per acre.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClasses}>Default Sprayer</label>
                    <input
                      type="text"
                      value={equipmentValue('default_sprayer')}
                      onChange={(e) => setEquipment('default_sprayer', e.target.value)}
                      placeholder="e.g. Toro Multi Pro 5800"
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className={labelClasses}>Default Nozzle</label>
                    <input
                      type="text"
                      value={equipmentValue('default_nozzle')}
                      onChange={(e) => setEquipment('default_nozzle', e.target.value)}
                      placeholder="e.g. XR TeeJet 8003"
                      className={inputClasses}
                    />
                  </div>
                </div>

                {problems.length > 0 && (
                  <div className="border border-red-300 bg-red-50 rounded p-3">
                    <p className="text-sm font-sans font-medium text-red-700 mb-1">
                      Nothing was saved. Fix these first:
                    </p>
                    <ul className="list-disc list-inside text-sm font-sans text-red-700">
                      {problems.map((problem) => (
                        <li key={problem}>{problem}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {saveError && (
                  <div className="border border-red-300 bg-red-50 rounded p-3">
                    <p className="text-sm font-sans text-red-700">{saveError}</p>
                  </div>
                )}

                <div className="flex items-center gap-4 pt-2">
                  <button
                    onClick={handleSaveCourse}
                    disabled={saveState === 'saving'}
                    className="bg-turf-green text-white px-6 py-2 rounded font-sans font-medium hover:bg-turf-green-dark disabled:opacity-60"
                  >
                    {saveState === 'saving' ? 'Saving...' : 'Save Course Settings'}
                  </button>
                  {saveState === 'saved' && (
                    <span className="flex items-center gap-2 text-turf-green font-sans text-sm">
                      <Check className="w-4 h-4" />
                      Saved
                    </span>
                  )}
                </div>
                {/* D10: the database refuses a write from anyone but an
                    Administrator or Superintendent. Saying so here means an
                    applicator reads the rule before typing, not after a failed
                    save. */}
                <p className="text-xs font-sans text-text-secondary">
                  Course settings can be changed by an Administrator or a Superintendent. Everyone
                  signed in can read them, so the printed log is the same for every crew member.
                </p>
              </div>
            )}
          </div>

          {/* Hole Par — database backed, turfsheet.holes */}
          {!loadingCourse && !loadError && (
            <div className="p-6 border-b border-border-color">
              <HoleParEditor
                holeCount={savedHoleCount}
                holes={holes}
                onSaved={async () => {
                  setHoles(await fetchHoles());
                }}
              />
            </div>
          )}

          {/* Work Hours */}
          <div className="p-6 border-b border-border-color">
            <h2 className="text-lg font-heading font-bold text-text-primary mb-4">
              Work Hours
            </h2>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={labelClasses}>Start Time</label>
                <input
                  type="time"
                  value={settings.workdayStartTime}
                  onChange={(e) => {
                    updateSettings({ workdayStartTime: e.target.value });
                    handlePrefsSaved();
                  }}
                  className={inputClasses}
                />
                <p className="mt-1 text-xs text-text-secondary">
                  Currently: {formatTimeForDisplay(settings.workdayStartTime)}
                </p>
              </div>

              <div>
                <label className={labelClasses}>End Time</label>
                <input
                  type="time"
                  value={settings.workdayEndTime}
                  onChange={(e) => {
                    updateSettings({ workdayEndTime: e.target.value });
                    handlePrefsSaved();
                  }}
                  className={inputClasses}
                />
                <p className="mt-1 text-xs text-text-secondary">
                  Currently: {formatTimeForDisplay(settings.workdayEndTime)}
                </p>
              </div>
            </div>
          </div>

          {/* User Preferences */}
          <div className="p-6 border-b border-border-color">
            <h2 className="text-lg font-heading font-bold text-text-primary mb-4">
              User Preferences
            </h2>

            <div className="space-y-4">
              <label className="flex items-center justify-between p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                <div>
                  <div className="font-sans font-medium text-text-primary">
                    Enable Notifications
                  </div>
                  <div className="text-sm text-text-secondary">
                    Receive in-app notifications for important events
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableNotifications}
                  onChange={(e) => {
                    updateSettings({ enableNotifications: e.target.checked });
                    handlePrefsSaved();
                  }}
                  className="w-5 h-5 text-turf-green rounded focus:ring-turf-green"
                />
              </label>

              <label className="flex items-center justify-between p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                <div>
                  <div className="font-sans font-medium text-text-primary">
                    Email Alerts
                  </div>
                  <div className="text-sm text-text-secondary">
                    Receive email notifications for task assignments
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableEmailAlerts}
                  onChange={(e) => {
                    updateSettings({ enableEmailAlerts: e.target.checked });
                    handlePrefsSaved();
                  }}
                  className="w-5 h-5 text-turf-green rounded focus:ring-turf-green"
                />
              </label>

              <label className="flex items-center justify-between p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                <div>
                  <div className="font-sans font-medium text-text-primary">
                    Sound Alerts
                  </div>
                  <div className="text-sm text-text-secondary">
                    Play sounds for notifications and alerts
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableSoundAlerts}
                  onChange={(e) => {
                    updateSettings({ enableSoundAlerts: e.target.checked });
                    handlePrefsSaved();
                  }}
                  className="w-5 h-5 text-turf-green rounded focus:ring-turf-green"
                />
              </label>

              <label className="flex items-center justify-between p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                <div>
                  <div className="font-sans font-medium text-text-primary">
                    Weather Alerts
                  </div>
                  <div className="text-sm text-text-secondary">
                    Show alerts for severe weather conditions
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showWeatherAlerts}
                  onChange={(e) => {
                    updateSettings({ showWeatherAlerts: e.target.checked });
                    handlePrefsSaved();
                  }}
                  className="w-5 h-5 text-turf-green rounded focus:ring-turf-green"
                />
              </label>

              <label className="flex items-center justify-between p-3 border border-border-color rounded hover:bg-dashboard-bg/30 cursor-pointer">
                <div>
                  <div className="font-sans font-medium text-text-primary">
                    Auto-save Drafts
                  </div>
                  <div className="text-sm text-text-secondary">
                    Automatically save form drafts as you type
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoSaveDrafts}
                  onChange={(e) => {
                    updateSettings({ autoSaveDrafts: e.target.checked });
                    handlePrefsSaved();
                  }}
                  className="w-5 h-5 text-turf-green rounded focus:ring-turf-green"
                />
              </label>
            </div>
          </div>

          {/* Actions */}
          <div className="p-6 flex items-center justify-between">
            <button
              onClick={handleReset}
              className="flex items-center gap-2 px-4 py-2 text-sm font-sans text-text-secondary hover:text-text-primary border border-border-color rounded hover:bg-dashboard-bg/30 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              Reset My Preferences
            </button>

            {prefsSaved && (
              <div className="flex items-center gap-2 text-turf-green font-sans text-sm">
                <Check className="w-4 h-4" />
                Preference saved
              </div>
            )}
          </div>
        </div>

        {/* Info Box */}
        <div className="mt-6 p-4 bg-turf-green-light border border-turf-green/20 rounded">
          <p className="text-sm font-sans text-text-primary">
            <strong>Note:</strong> Course details are saved to the database and print on the
            application log. Work hours and the other switches are personal and stay in this
            browser.
          </p>
        </div>
      </div>
    </div>
  );
}
