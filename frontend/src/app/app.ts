import { Location } from '@angular/common';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map, skip } from 'rxjs';
import { AttentionCount, thingsToDo } from './core/attention';
import { GraphNode } from './core/models';
import { routeOfFragment } from './core/old-address';
import { Theme } from './core/theme';
import { Jump } from './shared/jump';
import { StandIn } from './shared/stand-in';
import { ToolMenu } from './shared/tool-menu';

/** The frame of every page: the pages to go to, the search for a node, the menu. */
@Component({
  selector: 'app-root',
  // `Jump` and `ToolMenu` are loaded later: they may stand in a `@defer` of the template only
  imports: [
    MatButtonModule,
    MatIconModule,
    MatTabsModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    StandIn,
    Jump,
    ToolMenu,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly router = inject(Router);

  protected readonly pages = [
    { path: '/map', name: 'Map' },
    { path: '/code', name: 'Code' },
    { path: '/findings', name: 'Findings' },
    { path: '/leads', name: 'Leads' },
    { path: '/attention', name: 'Attention' },
    { path: '/pulls', name: 'Pull requests' },
    { path: '/overlaps', name: 'Overlaps' },
    { path: '/bundles', name: 'Bundles' },
    { path: '/relations', name: 'Relations' },
  ] as const;

  protected readonly searchName = 'Find on the map';
  protected readonly earlySearch = viewChild('earlySearch', { read: StandIn });
  protected readonly searchReady = signal(false);
  protected readonly menuName = 'More of the tracker';
  protected readonly earlyMenu = viewChild('earlyMenu', { read: StandIn });
  protected readonly menuReady = signal(false);

  private readonly attention = inject(AttentionCount);
  /** What stands beside the tab Attention: nothing when there is nothing, or it is not known. */
  protected readonly toDo = computed(() => {
    const count = this.attention.count();
    return count ? { short: count > 99 ? '99+' : `${count}`, words: thingsToDo(count) } : null;
  });

  constructor() {
    // Puts the colours on that were chosen in this browser
    inject(Theme);
    this.takeOldAddress(inject(Location));

    this.attention.watch();
    // Agents change the findings all the time: it is counted again on the way to another page,
    // but not for a change of the filters on the same one.
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        map((event) => event.urlAfterRedirects.split(/[?#]/)[0]),
        distinctUntilChanged(),
        skip(1),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.attention.reload());
  }

  /** A node that was found is shown on the map, where its connections are. */
  protected open(node: GraphNode): void {
    void this.router.navigate(['/map'], {
      queryParams: { at: node.id },
      queryParamsHandling: 'merge',
    });
  }

  /**
   * Old addresses look like `/#13` or `/#attention`, and the server sends them on to the start of
   * this app. The frame is made before the router reads the address for the first time, so the
   * new address is simply put in its place: no step in the history, no other page first.
   */
  private takeOldAddress(location: Location): void {
    const fragment = /^\/?#(.+)$/.exec(location.path(true))?.[1];
    const route = fragment ? routeOfFragment(fragment) : null;
    if (route) location.replaceState(route);
  }
}
