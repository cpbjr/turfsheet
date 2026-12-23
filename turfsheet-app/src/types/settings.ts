/**
 * Per-user preferences, kept in localStorage.
 *
 * Course identity and location (name, address, coordinates, timezone, retention)
 * are course data and live in turfsheet.course_settings now, so they are not
 * here: one browser must not be the source of truth for what the printed log
 * says. What remains is per user: the dashboard view, the work hours they see,
 * and their notification switches.
 */
export interface AppSettings {
  // Dashboard preferences
  defaultDashboardView: 'classic' | 'whiteboard';

  // Work hours
  workdayStartTime: string; // Format: "HH:MM" (24-hour)
  workdayEndTime: string;   // Format: "HH:MM" (24-hour)

  // User Preferences
  enableNotifications: boolean;
  enableEmailAlerts: boolean;
  enableSoundAlerts: boolean;
  showWeatherAlerts: boolean;
  autoSaveDrafts: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  defaultDashboardView: 'whiteboard',
  workdayStartTime: '07:30',
  workdayEndTime: '14:30',

  // User preference defaults
  enableNotifications: true,
  enableEmailAlerts: false,
  enableSoundAlerts: true,
  showWeatherAlerts: true,
  autoSaveDrafts: true,
};
