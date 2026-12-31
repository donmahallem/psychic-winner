import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { State } from '../core/look';
import { NodeKind } from '../core/models';
import { Glyph } from './glyph';

/** The kind of node that an id names: `F119`, `L-5`, `PR2560`, `file:…`, `crate:…`. */
function kindOfId(id: string): NodeKind {
  if (id.startsWith('file:')) return 'file';
  if (id.startsWith('crate:')) return 'crate';
  if (id.startsWith('PR')) return 'pr';
  if (id.startsWith('L')) return 'lead';
  return 'finding';
}

/**
 * A node by its id, as a link: a finding opens its page, everything else the map at that node.
 * `<app-ref id="F119" state="review" />`. With `map`, a finding opens on the map too.
 */
@Component({
  selector: 'app-ref',
  imports: [RouterLink, Glyph],
  template: `
    <a [routerLink]="link().path" [queryParams]="link().query">
      <app-glyph [kind]="kind()" [as]="state()" />
      <ng-content>{{ text() }}</ng-content>
    </a>
  `,
  styles: `
    a {
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
    }
    a:hover {
      text-decoration: underline;
    }
    app-glyph {
      margin-inline-end: 0.3em;
    }
  `,
})
export class Ref {
  readonly id = input.required<string>();
  readonly state = input<State>('plain');
  readonly map = input(false);

  protected readonly kind = computed(() => kindOfId(this.id()));
  protected readonly text = computed(() => {
    const id = this.id();
    const kind = this.kind();
    if (kind === 'file') return id.slice(5).split('/').at(-1) ?? id;
    if (kind === 'crate') return id.slice(6);
    return kind === 'pr' ? `#${id.slice(2)}` : id;
  });
  protected readonly link = computed<{ path: unknown[]; query: Record<string, string> | null }>(
    () => {
      const id = this.id();
      return this.kind() === 'finding' && !this.map()
        ? { path: ['/findings', id.slice(1)], query: null }
        : { path: ['/map'], query: { at: id } };
    },
  );
}
