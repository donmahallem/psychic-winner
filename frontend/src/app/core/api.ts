import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Way } from './models';
import { Query, query } from './paging';

/** Query parameters for `HttpClient`, by the same rule as `query` of `core/paging`. */
function params(from: Query): HttpParams {
  return new HttpParams({ fromObject: query(from) });
}

/** The tracker's API, for what is asked or sent once. What a page shows is an `httpResource`. */
@Service()
export class Api {
  private readonly http = inject(HttpClient);

  get<T>(path: string, query: Query = {}): Observable<T> {
    return this.http.get<T>(`/api/${path}`, { params: params(query) });
  }

  send<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown) {
    return this.http.request<T>(method, `/api/${path}`, { body });
  }

  way(from: string, to: string): Observable<Way> {
    return this.get<Way>('graph/path', { from, to });
  }
}
