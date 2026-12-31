import { httpResource } from '@angular/common/http';
import { Component, computed, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { injectAddress } from '../../core/address';
import { CommandLine } from '../../shared/command-line';
import { LoadState } from '../../shared/load-state';
import { BundleNode, bundlesRequest, sortOut } from './bundles-model';
import { MemberLine } from './member-line';

/** Findings that were put under another one, to be fixed with it in one pull request. */
@Component({
  selector: 'app-bundles-page',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatProgressBarModule,
    RouterLink,
    CommandLine,
    LoadState,
    MemberLine,
  ],
  templateUrl: './bundles-page.html',
  styleUrl: './bundles-page.scss',
})
export class BundlesPage {
  // The address says what is shown.
  /** `all` shows bundles that are finished too. */
  readonly status = input<string>();
  /** `1` lists the findings that are in no bundle as well. */
  readonly alone = input<string>();

  protected readonly go = injectAddress();
  protected readonly everything = computed(() => this.status() === 'all');
  protected readonly withAlone = computed(() => this.alone() === '1');

  protected readonly roots = httpResource<BundleNode[]>(() => bundlesRequest(this.withAlone()));
  protected readonly view = computed(() =>
    sortOut(this.roots.hasValue() ? this.roots.value() : [], this.everything()),
  );
  /** Empty until the bundles are there: the line keeps its place. */
  protected readonly count = computed(() => {
    if (!this.roots.hasValue()) return '';
    const { bundles, alone } = this.view();
    const text = `${bundles.length} ${bundles.length === 1 ? 'bundle' : 'bundles'}`;
    if (!this.withAlone()) return text;
    return `${text}, ${alone.length} ${alone.length === 1 ? 'finding' : 'findings'} in no bundle`;
  });
}
