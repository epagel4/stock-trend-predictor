import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';

const STORAGE_KEY = 'stp.credentials';

/**
 * HTTP Basic against the backend's single demo user.
 *
 * ponytail: the base64 credential lives in localStorage, which is fine for a local demo behind
 * one shared login. A public deployment wants short-lived tokens (JWT in memory + refresh cookie)
 * so a stored string cannot be replayed forever.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);

  readonly credentials = signal<string | null>(localStorage.getItem(STORAGE_KEY));
  readonly isLoggedIn = computed(() => this.credentials() !== null);

  /** Validates the credential against /api/me before storing it. */
  login(username: string, password: string): Observable<{ username: string }> {
    const token = btoa(`${username}:${password}`);
    return this.http
      .get<{ username: string }>('/api/me', { headers: { Authorization: `Basic ${token}` } })
      .pipe(
        tap(() => {
          localStorage.setItem(STORAGE_KEY, token);
          this.credentials.set(token);
        }),
      );
  }

  logout(): void {
    localStorage.removeItem(STORAGE_KEY);
    this.credentials.set(null);
  }
}
