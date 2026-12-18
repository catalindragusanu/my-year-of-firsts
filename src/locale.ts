/*
  Language and region for dates and numbers (P7). '' follows the device. Every date the app
  writes goes through here, so switching the setting changes them all at once; goal IDs,
  order and stored dates ("YYYY-MM-DD") never depend on it.
*/
let current = ''

export function setLocale(locale: string): void { current = locale }
/** The locale to format with, or undefined for the device's own. */
export const appLocale = (): string | undefined => current || undefined

export function formatDate(date: Date | number, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }): string {
  return new Date(date).toLocaleDateString(appLocale(), options)
}
export function formatDateTime(date: Date | number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
  return new Date(date).toLocaleString(appLocale(), options)
}
/** A local calendar date, "YYYY-MM-DD", read at midday so time zones never move it. */
export const formatDay = (day: string, options?: Intl.DateTimeFormatOptions) => formatDate(new Date(day + 'T12:00'), options)
export const formatNumber = (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(appLocale(), options).format(value)
/** The language part of the locale, for choosing a title in that language. */
export const appLanguage = () => (current || (typeof navigator === 'undefined' ? 'en' : navigator.language)).split('-')[0]
