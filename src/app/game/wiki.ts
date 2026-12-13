import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export interface Hit {
  id: number;
  topic: number;
  context: string;
  year: string;
  edition: number;
  editions?: number[];
  name: string;
  kind: string;
  source: string;
  page?: number;
  preview?: string;
  titleMatch?: boolean;
}
export interface Block {
  heading?: string;
  depth?: number;
  text?: string;
  quote?: string;
  facts?: [string, string][];
  scores?: string[];
  table?: string[][];
  columns?: string[];
  list?: string[];
  links?: [string, number][];
  label?: string;
}
export interface Article extends Hit {
  book: string;
  blocks: Block[];
  variants: Hit[];
  parent?: number;
  previous?: number;
  next?: number;
}
export interface Results { hits: Hit[]; count: number; article: Article | null }
interface Request {
  query?: string;
  edition?: number | null;
  palette?: boolean;
  category?: string;
  source?: string;
  offset?: number;
  selected?: number | null;
  article?: number;
}

export function sourceLabel(hit: Hit): string {
  return (hit.edition ? hit.edition + ' rules' : 'General') + ' · ' + hit.source;
}

export function resultLabel(hit: Hit, edition: number | null): string {
  const versions = hit.editions ?? [];
  return edition === null && versions.length > 1
    ? versions.map(e => e || 'General').join(' / ')
    : sourceLabel(hit);
}

/** Both search surfaces share one lazily loaded index. Each can cancel its own replies. */
@Injectable({ providedIn: 'root' })
export class Wiki {
  readonly categories = signal<string[]>([]);
  readonly books = signal<[string,string][]>([]);
  readonly error = signal(false);
  readonly revision = signal(0);
  readonly query = signal('');
  readonly source = signal('');
  readonly edition = signal<number | null>(null);
  readonly category = signal('');
  readonly offset = signal(0);
  readonly selected = signal<number | null>(null);
  private worker?: Worker;
  private serial = 0;
  private readonly pending = new Map<number, (results: Results) => void>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.worker?.terminate());
  }

  open(query: string, selected: number | null = null, edition: number | null = null): void {
    this.edition.set(edition);
    this.revision.update(n => n + 1);
    this.query.set(query);
    this.category.set('');
    this.source.set('');
    this.offset.set(0);
    this.selected.set(selected);
  }

  request(request: Request, receive: (results: Results) => void): () => void {
    if (this.error()) return () => {};
    if (!this.worker) {
      const fail = () => { this.error.set(true); this.pending.clear(); };
      try {
        this.worker = new Worker('wiki-worker.js');
      } catch { fail(); return () => {}; }
      this.worker.onerror = fail;
      this.worker.onmessage = ({ data }) => {
        if (data.error) { fail(); return; }
        if (data.categories) {
          this.categories.set(data.categories);
          this.books.set(data.books);
          return;
        }
        this.pending.get(data.serial)?.(data);
        this.pending.delete(data.serial);
      };
    }
    const serial = ++this.serial;
    this.pending.set(serial, receive);
    this.worker.postMessage({ ...request, serial });
    return () => this.pending.delete(serial);
  }
}
