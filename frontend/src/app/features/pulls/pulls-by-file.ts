import { httpResource } from '@angular/common/http';
import { Component, computed, input, output } from '@angular/core';
import { Pull } from '../../core/models';
import { LoadState } from '../../shared/load-state';
import { SearchField } from '../../shared/search-field';
import { PullTable } from './pull-table';
import { clashRequest, pathsFrom, rowOf, withFindings } from './pulls-model';

/** Open pull requests of anybody that change a file: to look at before work on it starts. */
@Component({
  selector: 'app-pulls-by-file',
  imports: [LoadState, PullTable, SearchField],
  template: `
    <app-search-field
      class="field"
      label="File or folder"
      hint="From the root of the repository, such as crates/scx-num/src/. Several with spaces."
      [value]="text()"
      (changed)="asked.emit($event)"
    />
    <app-load-state
      what="the pull requests of these files"
      [loading]="found.isLoading()"
      [error]="found.error()"
      (again)="found.reload()"
    />
    <p class="count-line" role="status">{{ count() }}</p>
    @if (rows().length) {
      <app-pull-table
        label="Open pull requests that change these files"
        [files]="true"
        [rows]="rows()"
        [narrow]="narrow()"
      />
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    .field {
      margin-block: 0.75rem;
      max-width: 44rem;
    }
    .count-line {
      @include tokens.count-line;
    }
  `,
})
export class PullsByFile {
  /** What the address names: a text, or several. */
  readonly path = input<string | string[]>();
  /** Every pull request that a finding is linked to. */
  readonly linked = input<readonly Pull[]>([]);
  readonly narrow = input(false);
  readonly asked = output<string>();

  protected readonly text = computed(() => [this.path() ?? []].flat().join(' '));
  private readonly paths = computed(() => pathsFrom(this.path()));

  protected readonly found = httpResource<Pull[]>(() =>
    this.paths().length ? clashRequest(this.paths()) : undefined,
  );
  protected readonly rows = computed(() =>
    this.found.hasValue() ? withFindings(this.found.value(), this.linked()).map(rowOf) : [],
  );
  protected readonly count = computed(() => {
    if (!this.found.hasValue()) return '';
    const n = this.rows().length;
    if (!n) return 'No open pull request changed these files at the last sync.';
    return n === 1 ? '1 open pull request' : `${n} open pull requests`;
  });
}
