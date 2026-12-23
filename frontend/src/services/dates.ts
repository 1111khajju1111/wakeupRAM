/** The calendar day where the user is. `toISOString()` gives the UTC day,
 * which in India is still yesterday until 05:30. */
export function localIsoDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function deviceTimezone(): string | null {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
}
