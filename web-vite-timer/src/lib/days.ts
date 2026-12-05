// El firmware guarda los días de un horario con el índice 0 = domingo (como el
// DayOfWeek del reloj). En pantalla van de lunes a domingo.
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export function describeDays(days: boolean[]): string {
  const on = (i: number) => days[i] === true;
  if (WEEK_ORDER.every(on)) return 'Todos los días';
  if ([1, 2, 3, 4, 5].every(on) && !on(0) && !on(6)) return 'Lunes a viernes';
  if (on(0) && on(6) && ![1, 2, 3, 4, 5].some(on)) return 'Fines de semana';
  const list = WEEK_ORDER.filter(on).map((i) => DAY_LABELS[i]);
  return list.length ? list.join(', ') : 'Ningún día';
}
