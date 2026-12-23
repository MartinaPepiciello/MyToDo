export const DEFAULTS = {
  tz: 'UTC', weekStart: 1, locale: 'auto', appearance: 'system' as 'light' | 'dark' | 'system',
  confirmDelete: true, newOnTop: true, starToTop: true, sound: true, contextMenus: true, autoDetails: true,
  dueInMyDay: true, overdue: 'review' as 'off' | 'review' | 'roll', autoHideEmpty: false,
  /** Days to keep completed tasks; 0 keeps them forever. */ keepDone: 0,
  dueNotify: false, dueTime: '09:00', planNotify: false, planTime: '08:00',
  silent: false, vibrate: true, badge: 'myday' as 'myday' | 'due' | 'off', swipeRight: 'myday', swipeLeft: 'delete',
};
export type Settings = typeof DEFAULTS & Record<string, any>;
export const withDefaults = (e?: Record<string, any>): Settings => {
  const o: any = { ...DEFAULTS };
  for (const k in e || {}) if (e![k] != null) o[k] = e![k];
  return o;
};
