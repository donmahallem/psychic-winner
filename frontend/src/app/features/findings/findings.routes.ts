import { Routes } from '@angular/router';
import { leaveGuard } from './detail/leave-guard';

/** The list of findings, one finding, and the form for a new one: each loaded when opened. */
export default [
  {
    path: '',
    title: 'Findings',
    loadComponent: () => import('./list/findings-page').then((m) => m.FindingsPage),
  },
  {
    path: 'new',
    title: 'New finding',
    canDeactivate: [leaveGuard],
    loadComponent: () => import('./detail/new-finding-page').then((m) => m.NewFindingPage),
  },
  {
    path: ':id',
    title: 'Finding',
    canDeactivate: [leaveGuard],
    loadComponent: () => import('./detail/finding-page').then((m) => m.FindingPage),
  },
] satisfies Routes;
