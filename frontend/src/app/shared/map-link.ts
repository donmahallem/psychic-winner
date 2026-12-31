import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';

/**
 * The way from a row to its node on the map: `<app-map-link id="F119" />`. A small icon, because
 * it stands in every row; its name says which node it leads to.
 */
@Component({
  selector: 'app-map-link',
  imports: [MatIconModule, MatTooltipModule, RouterLink],
  template: `
    <a
      routerLink="/map"
      [queryParams]="{ at: id() }"
      [attr.aria-label]="'Show ' + name() + ' on the map'"
      matTooltip="Show on the map"
    >
      <mat-icon svgIcon="centre" />
    </a>
  `,
  styles: `
    :host {
      display: inline-block;
      flex: none;
      vertical-align: middle;
    }
    a {
      align-items: center;
      border-radius: var(--radius-s);
      color: var(--ink-soft);
      display: flex;
      height: 1.75rem;
      justify-content: center;
      width: 1.75rem;
    }
    a:hover {
      background: var(--panel-sunk);
      color: var(--dye);
    }
    mat-icon {
      font-size: 1.125rem;
      height: 1.125rem;
      width: 1.125rem;
    }
  `,
})
export class MapLink {
  /** `F119`, `PR2407`, `L-5`, `file:…`, `crate:…` */
  readonly id = input.required<string>();

  protected readonly name = computed(() =>
    this.id()
      .replace(/^PR/, '#')
      .replace(/^(file|crate):/, ''),
  );
}
