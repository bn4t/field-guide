import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { StoredBackup } from '../platform/bridge';
import { Game } from '../game/game';
import { Icon, FocusOnRender } from '../ui/ui';
import { bytes, fullDate, since, tildify } from '../power/format';

/** Backups: snapshots on disk (desktop), export/import, and bringing over the old browser app's saves. */
@Component({
  selector: 'fg-backups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, FocusOnRender],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid wide bk" role="dialog" aria-modal="true" aria-labelledby="bk-title">
      <div class="dlg-h">
        <div>
          <h3 id="bk-title">Backups</h3>
          <p>{{ game.native ? 'Snapshots are written to disk automatically. Restore one, or move everything to another computer with a file.' : 'Your data lives in this browser. Export a file now and then to keep a copy.' }}</p>
        </div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>

      <div class="row-btns">
        <button class="btn" type="button" (click)="exportFile()"><fg-icon name="upload" s />Export to a file…</button>
        <button class="btn" type="button" (click)="importFile()"><fg-icon name="folder" s />Import a file…</button>
        @if (game.native; as n) {
          <button class="btn" type="button" [disabled]="busy()" (click)="snapshot()"><fg-icon name="clock" s />Snapshot now</button>
          <button class="btn ghost bk-reveal" type="button" [title]="n.store.location" (click)="n.store.reveal()"><fg-icon name="folder" s />{{ tildify(n.store.location) }}</button>
        }
      </div>

      @if (game.native) {
        <section class="bk-snaps" aria-label="Snapshots">
          <div class="sl">Snapshots<span>{{ list() === null ? 'Loading…' : list()!.length + ' kept, newest first' }}</span></div>
          @if (list(); as l) {
            @if (l.length) {
              <div class="rows bk-list">
                @for (b of l; track b.name) {
                  <div class="row">
                    <span class="t"><b>{{ when(b) }}</b><small>{{ b.name }} · {{ size(b.size) }} · {{ ago(b.createdAt) }}</small></span>
                    <span class="r">
                      @if (confirm() === b.name) {
                        <span class="hint warn">Replace everything with this snapshot?</span>
                        <button class="btn danger" type="button" [disabled]="busy()" (click)="restore(b)">Restore</button>
                        <button class="btn ghost" type="button" fgFocus (click)="confirm.set(null); back.set(b.name)">Cancel</button>
                      } @else {
                        <button class="btn" type="button" [fgFocus]="back() === b.name" [disabled]="busy()" (click)="back.set(null); confirm.set(b.name)">Restore…</button>
                      }
                    </span>
                  </div>
                }
              </div>
              <p class="hint">Restoring writes a snapshot of the current data first, so you can always go back.</p>
            } @else {
              <div class="empty">No snapshots yet. Press Snapshot now, or keep playing: the app writes them as you go.</div>
            }
          }
        </section>
      }

      <section class="bk-old" aria-labelledby="bk-old-h">
        <div class="sl" id="bk-old-h">Bring over the old browser app<span>its saves stayed in that browser</span></div>
        <p class="hint">The previous app kept its saves inside the browser, at the address you opened it from; the desktop app can’t read them directly. Open the old app in that browser and use its Export button, then import the file here. No export button? Open DevTools there (⌥⌘I or F12), go to Console, run this line, and paste the result below:</p>
        <code class="bk-cmd">copy(JSON.stringify(Object.fromEntries(Object.entries(localStorage))))</code>
        <label class="fld">Paste an export or a localStorage dump
          <textarea class="ta bk-paste" rows="5" spellcheck="false" placeholder='{"field-guide-v1": "…", "sheets-v1": "…"}' [value]="pasted()" (input)="pasted.set(value($event))"></textarea>
        </label>
        <div class="foot">
          <span class="l">A Field Guide backup replaces everything here; an old-app export adds its characters. A snapshot is taken first on desktop.</span>
          <button class="btn pri" type="button" [disabled]="busy() || !pasted().trim()" (click)="importPasted()">Import pasted data</button>
        </div>
        @if (result(); as r) { <div class="notice" [class.bad]="!r.ok"><fg-icon [name]="r.ok ? 'check' : 'warn'" s /><span>{{ r.message }}</span></div> }
      </section>
    </div>
  `,
})
export class BackupsDialog {
  protected readonly game = inject(Game);
  protected readonly list = signal<StoredBackup[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly confirm = signal<string | null>(null);
  protected readonly back = signal<string | null>(null);
  protected readonly pasted = signal('');
  protected readonly result = signal<{ ok: boolean; message: string } | null>(null);
  protected readonly tildify = tildify;
  protected readonly size = bytes;
  protected readonly ago = since;

  constructor() { void this.refresh(); }

  protected when(b: StoredBackup): string { return fullDate(b.createdAt) || b.name; }
  protected value(e: Event): string { return (e.target as HTMLTextAreaElement).value; }

  private async refresh(): Promise<void> {
    const n = this.game.native;
    if (!n) return;
    try { this.list.set(await n.backups.list()); } catch { this.list.set([]); }
  }

  protected async snapshot(): Promise<void> {
    const n = this.game.native;
    if (!n) return;
    this.busy.set(true);
    try {
      const name = await n.backups.snapshotNow();
      this.game.toast(`Snapshot saved: ${name}`, 'good', false, 3000);
      await this.refresh();
    } catch {
      this.game.toast('Couldn’t write a snapshot.', 'bad', false);
    } finally { this.busy.set(false); }
  }

  protected async restore(b: StoredBackup): Promise<void> {
    const n = this.game.native;
    if (!n) return;
    this.busy.set(true);
    try {
      await n.backups.restore(b.name);
      this.game.reloadAll();
      this.game.toast(`Restored the snapshot from ${fullDate(b.createdAt) || b.name}.`, 'good', false, 6000);
      this.game.close();
    } catch {
      this.game.toast('That snapshot couldn’t be restored. Nothing was changed.', 'bad', false, 6000);
      this.busy.set(false);
      this.confirm.set(null);
    }
  }

  protected async exportFile(): Promise<void> { await this.game.exportToFile(); }
  protected async importFile(): Promise<void> { await this.game.importFromFile(); await this.refresh(); }

  protected async importPasted(): Promise<void> {
    this.busy.set(true);
    const r = await this.game.importText(this.pasted());
    this.busy.set(false);
    this.result.set(r);
    this.game.toast(r.message, r.ok ? 'good' : 'bad', false, 7000);
    if (r.ok) { this.pasted.set(''); void this.refresh(); }
  }
}
