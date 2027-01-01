const lastSavedForms = new Map<string, unknown>();

/** Keeps the most recently successful form values for the current app session. */
export function rememberLastSavedForm<T>(key: string, values: T): void {
  lastSavedForms.set(key, values);
}

export function getLastSavedForm<T>(key: string): T | undefined {
  return lastSavedForms.get(key) as T | undefined;
}
