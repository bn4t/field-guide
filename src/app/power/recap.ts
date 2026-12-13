import { signal } from '@angular/core';
import { formatDuration } from '../../engine/core';
import { Journal, recap, recapLine } from '../../engine/journal';
import { dayLabel, realLength } from './format';

/**
 * Session the journal should open on next (set by the library's Recap
 * button and the palette). The journal reads it once and clears it.
 */
export const journalFocus = signal<number | null>(null);

/** Plain-text recap of one session (or every session when `n` is null), for the clipboard. */
export function recapText(who: string, j: Journal, n: number | null): string {
  const r = recap(j, n);
  const s = r.session;
  const lines: string[] = [];
  lines.push(s ? `${who} · Session ${s.n}${s.title ? `: ${s.title}` : ''}` : `${who} · All sessions`);
  if (s) {
    const bits = [dayLabel(s.startedReal)];
    if (r.realDuration) bits.push(realLength(r.realDuration));
    if (r.gameDuration) bits.push(`${formatDuration(r.gameDuration)} in game`);
    lines.push(bits.join(' · '));
  }
  lines.push(recapLine(r));
  const stats = [`Damage taken ${r.damageTaken}`, `healed ${r.healed}`];
  if (r.combats) stats.push(`${r.combats} fight${r.combats === 1 ? '' : 's'}, ${r.rounds} round${r.rounds === 1 ? '' : 's'}`);
  if (r.shortRests || r.longRests) stats.push(`${r.shortRests} short and ${r.longRests} long rest${r.longRests === 1 ? '' : 's'}`);
  if (r.downs) stats.push(`dropped to 0 HP ${r.downs}×`);
  if (r.nat20s || r.nat1s) stats.push(`${r.nat20s} natural 20${r.nat20s === 1 ? '' : 's'}, ${r.nat1s} natural 1${r.nat1s === 1 ? '' : 's'}`);
  lines.push(stats.join(' · '));
  if (r.spells.length) lines.push(`Spells: ${r.spells.map(x => x.count > 1 ? `${x.name} ×${x.count}` : x.name).join(', ')}`);
  if (r.highlights.length) {
    lines.push('Highlights:');
    for (const h of r.highlights) lines.push(`- ${h}`);
  }
  return lines.join('\n');
}

/** Copy text to the clipboard; resolves false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
