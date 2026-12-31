import { httpResource } from '@angular/common/http';
import { Component, computed, input } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { injectAddress } from '../../core/address';
import { FindingLine } from '../../shared/finding-line';
import { LoadState } from '../../shared/load-state';
import { MapLink } from '../../shared/map-link';
import { PullLink } from '../../shared/pull-link';
import { SearchField } from '../../shared/search-field';
import { OverlapGroup, choose, cratesOf, overlapsRequest, toFile } from './overlaps-model';

/** The files that two or more findings touch, and whether they touch the same lines. */
@Component({
  selector: 'app-overlaps-page',
  imports: [
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatSelectModule,
    FindingLine,
    LoadState,
    MapLink,
    PullLink,
    SearchField,
  ],
  templateUrl: './overlaps-page.html',
  styleUrl: './overlaps-page.scss',
})
export class OverlapsPage {
  // The address says what is shown.
  /** `all` takes in finished findings too. */
  readonly status = input<string>();
  readonly crate = input<string>();
  readonly file = input<string>();
  /** `1` for only the files where lines meet. */
  readonly meeting = input<string>();

  protected readonly go = injectAddress();
  protected readonly everything = computed(() => this.status() === 'all');
  protected readonly onlyMeeting = computed(() => this.meeting() === '1');

  protected readonly groups = httpResource<OverlapGroup[]>(() =>
    overlapsRequest(this.everything()),
  );
  private readonly files = computed(() =>
    this.groups.hasValue() ? this.groups.value().map(toFile) : [],
  );
  protected readonly crates = computed(() => cratesOf(this.files(), this.crate()));
  protected readonly shown = computed(() =>
    choose(this.files(), {
      crate: this.crate(),
      file: this.file(),
      meeting: this.onlyMeeting(),
    }),
  );
  protected readonly narrowed = computed(
    () => !!(this.crate() || this.file()?.trim() || this.onlyMeeting()),
  );
  /** Empty until the files are there: the line keeps its place. */
  protected readonly count = computed(() => {
    if (!this.groups.hasValue()) return '';
    const files = this.shown();
    const meeting = files.filter((file) => file.meets).length;
    return `${files.length} ${files.length === 1 ? 'file' : 'files'}, lines meet in ${meeting}`;
  });
}
