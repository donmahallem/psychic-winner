import { Component, input } from '@angular/core';
import { findingState, findingWords } from '../../../core/look';
import { PullLink } from '../../../shared/pull-link';
import { Ref } from '../../../shared/ref';
import { StateTag } from '../../../shared/state-tag';
import { readiness } from './finding-model';
import { DepTreeNode } from './finding-types';

/** One level of the dependency tree. Below a finding, the component stands in itself again. */
@Component({
  selector: 'app-deps-tree',
  imports: [PullLink, Ref, StateTag],
  template: `
    <ul>
      @for (node of nodes(); track $index) {
        <li>
          <app-ref [id]="'F' + node.id" [state]="stateOf(node.status)" />
          {{ node.title }}
          <app-state-tag [state]="stateOf(node.status)">{{
            stateWords(node.status)
          }}</app-state-tag>
          <span class="quiet">
            {{ ready(node) ? ready(node) + ', ' : '' }}heat {{ node.heat_score.toFixed(0) }}
            @for (pr of node.prs; track pr.number) {
              <span
                >, {{ pr.role === 'waits_for' ? 'waits for' : 'pull request' }}
                <app-pull-link [number]="pr.number" [pull]="pr"
              /></span>
            }
          </span>
          @if (node.reason) {
            <div class="quiet">{{ node.reason }}</div>
          }
          @if (node.already_shown) {
            <div class="quiet">What is below it stands further up already.</div>
          }
          @if (node.children.length) {
            <app-deps-tree class="below" [nodes]="node.children" />
          }
        </li>
      }
    </ul>
  `,
  styles: `
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      overflow-wrap: anywhere;
      padding: 0.25rem 0;
    }
    .below {
      border-inline-start: 1px solid var(--rule);
      margin-inline-start: 0.45rem;
      padding-inline-start: 0.9rem;
    }
  `,
  styleUrl: './part.scss',
})
export class DepsTree {
  readonly nodes = input.required<readonly DepTreeNode[]>();

  protected readonly stateOf = findingState;
  protected readonly stateWords = findingWords;
  protected readonly ready = readiness;
}
