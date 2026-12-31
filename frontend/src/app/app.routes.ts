import { Routes } from '@angular/router';

/**
 * Each page of the tracker is a bundle of its own, loaded when it is first opened. What several
 * pages use (`core/`, `shared/`) lands in bundles that they share.
 */
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'map' },
  { path: 'map', loadChildren: () => import('./features/map/map.routes') },
  { path: 'code', loadChildren: () => import('./features/code/code.routes') },
  { path: 'findings', loadChildren: () => import('./features/findings/findings.routes') },
  { path: 'leads', loadChildren: () => import('./features/leads/leads.routes') },
  { path: 'attention', loadChildren: () => import('./features/attention/attention.routes') },
  { path: 'pulls', loadChildren: () => import('./features/pulls/pulls.routes') },
  { path: 'overlaps', loadChildren: () => import('./features/overlaps/overlaps.routes') },
  { path: 'bundles', loadChildren: () => import('./features/bundles/bundles.routes') },
  { path: 'relations', loadChildren: () => import('./features/relations/relations.routes') },
  {
    path: '**',
    title: 'No such page',
    loadComponent: () => import('./shared/not-found').then((m) => m.NotFound),
  },
];
