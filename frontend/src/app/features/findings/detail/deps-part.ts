import { Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { findingState } from '../../../core/look';
import { LoadState } from '../../../shared/load-state';
import { Ref } from '../../../shared/ref';
import { DepsTree } from './deps-tree';
import { EditState } from './edit-state';
import { readiness } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { PartOut } from './part-out';

/** What has to be done before this finding, what waits for it, and in which order to go. */
@Component({
  selector: 'app-deps-part',
  imports: [MatButtonModule, MatProgressBarModule, DepsTree, LoadState, PartOut, Ref],
  template: `
    @let tree = deps.hasValue() ? deps.value() : null;
    <section aria-labelledby="deps">
      <div class="bar">
        <h2 id="deps">Dependency tree</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="edit.start()">
            Part out a piece
          </button>
        }
      </div>
      @if (edit.open()) {
        <app-part-out [finding]="finding()" [edit]="edit" />
      }
      @if (tree) {
        @if (tree.progress.total_prereqs) {
          <p>
            {{ tree.progress.done_prereqs }} of {{ tree.progress.total_prereqs }} that it needs are
            finished.
            @if (tree.progress.ready_now_ids.length) {
              Can start now:
              @for (id of tree.progress.ready_now_ids; track id) {
                <app-ref [id]="'F' + id" />{{ $last ? '.' : ', ' }}
              }
            }
          </p>
          <mat-progress-bar
            mode="determinate"
            aria-label="Finished of what it needs"
            [value]="(100 * tree.progress.done_prereqs) / tree.progress.total_prereqs"
          />
        } @else {
          <p class="quiet">
            It needs no other finding. A piece that has to land first can be parted out: a finding
            of its own, which this one then depends on.
          </p>
        }
        @if (tree.prerequisites.length) {
          <h3>What it needs</h3>
          <app-deps-tree [nodes]="tree.prerequisites" />
        }
        @if (tree.dependents.length) {
          <h3>What needs it</h3>
          <app-deps-tree [nodes]="tree.dependents" />
        }
        @if (tree.execution_order.length > 1) {
          <h3>An order to do them in</h3>
          <ol class="order">
            @for (node of tree.execution_order; track node.id) {
              <li>
                <app-ref [id]="'F' + node.id" [state]="stateOf(node.status)" />
                {{ node.title }}
                <span class="quiet">{{
                  node.id === finding().id ? 'this finding' : ready(node)
                }}</span>
              </li>
            }
          </ol>
        }
      } @else {
        <app-load-state
          what="the dependency tree"
          [loading]="!deps.error()"
          [error]="deps.error()"
          (again)="deps.reload()"
        />
      }
    </section>
  `,
  styles: `
    .order {
      margin: 0;
      overflow-wrap: anywhere;
      padding-inline-start: 1.6rem;
    }
    p {
      margin: 0 0 0.5rem;
    }
  `,
  styleUrl: './part.scss',
})
export class DepsPart {
  readonly finding = input.required<FindingDetail>();

  protected readonly deps = inject(FindingStore).deps;
  protected readonly edit = new EditState();
  protected readonly stateOf = findingState;
  protected readonly ready = readiness;
}
