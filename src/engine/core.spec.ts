import { CLOCK_START, DAY, HOUR, MINUTE, clockParts, formatClock, formatDuration, formatRemaining, mod, parseDuration, proficiency, signed } from './core';

describe('core: numbers', () => {
  it('computes ability modifiers', () => {
    expect([1, 3, 8, 9, 10, 11, 12, 15, 19, 20, 30].map(mod)).toEqual([-5, -4, -1, -1, 0, 0, 1, 2, 4, 5, 10]);
  });
  it('computes proficiency by level (PHB p. 15)', () => {
    expect([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(proficiency)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });
  it('formats signed numbers with a real minus', () => {
    expect(signed(3)).toBe('+3');
    expect(signed(0)).toBe('+0');
    expect(signed(-1)).toBe('−1');
  });
});

describe('core: clock', () => {
  it('starts on day 1 at 08:00', () => {
    expect(formatClock(CLOCK_START)).toBe('Day 1 · 08:00');
  });
  it('rolls over days', () => {
    expect(clockParts(DAY + 2 * HOUR + 5 * MINUTE)).toEqual({ day: 2, hour: 2, minute: 5, second: 0 });
    expect(formatClock(3 * DAY - 1)).toBe('Day 3 · 23:59');
  });
  it('formats durations in table language', () => {
    expect(formatDuration(6)).toBe('1 round');
    expect(formatDuration(18)).toBe('3 rounds');
    expect(formatDuration(7)).toBe('7 s');
    expect(formatDuration(60)).toBe('1 min');
    expect(formatDuration(570)).toBe('9 min 30 s');
    expect(formatDuration(HOUR)).toBe('1 h');
    expect(formatDuration(HOUR + 20 * MINUTE)).toBe('1 h 20 min');
    expect(formatDuration(2 * DAY)).toBe('2 days');
    expect(formatDuration(0)).toBe('0 s');
  });
  it('shows short remaining times in rounds', () => {
    expect(formatRemaining(60)).toBe('10 rounds');
    expect(formatRemaining(7)).toBe('2 rounds');
    expect(formatRemaining(61)).toBe('1 min 1 s');
  });
  it('parses typed durations', () => {
    expect(parseDuration('1 round')).toBe(6);
    expect(parseDuration('10 rounds')).toBe(60);
    expect(parseDuration('10m')).toBe(600);
    expect(parseDuration('1 h 30 min')).toBe(5400);
    expect(parseDuration('8 hours')).toBe(8 * HOUR);
    expect(parseDuration('2d')).toBe(2 * DAY);
    expect(parseDuration('soon')).toBeNull();
  });
});
