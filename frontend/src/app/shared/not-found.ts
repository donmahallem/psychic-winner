import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found',
  imports: [MatButtonModule, RouterLink],
  template: `
    <section>
      <h1>There is no page at this address</h1>
      <p>It may have been typed wrong, or the link is from an older version of the tracker.</p>
      <a matButton="filled" routerLink="/map">Go to the map</a>
    </section>
  `,
  styles: `
    @use 'styles/tokens';

    section {
      margin: 3rem auto;
      max-width: 34rem;
      padding: 0 1rem;
    }
    h1 {
      @include tokens.heading(var(--text-xxl));
    }
  `,
})
export class NotFound {}
