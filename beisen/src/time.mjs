/**
 * 本地日期工具：历史/核对默认按北京时间（可通过 BEISEN_TZ 覆盖）。
 * 避免使用 UTC 的 YYYY-MM-DD 造成东八区凌晨跨天。
 */
export const DEFAULT_TIME_ZONE = process.env.BEISEN_TZ || 'Asia/Shanghai';

export function dateKey(date = new Date(), timeZone = DEFAULT_TIME_ZONE) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const pick = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

export function isoDateKey(iso, timeZone = DEFAULT_TIME_ZONE) {
  if (!iso) return '';
  return dateKey(new Date(iso), timeZone);
}
