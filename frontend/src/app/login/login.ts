import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../auth.service';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  templateUrl: './login.html',
})
export class Login {
  private auth = inject(AuthService);

  username = signal('demo');
  password = signal('demo');
  loading = signal(false);
  error = signal<string | null>(null);

  submit(): void {
    this.loading.set(true);
    this.error.set(null);
    // On success the stored credential flips AuthService.isLoggedIn and the shell swaps the view.
    this.auth.login(this.username(), this.password()).subscribe({
      error: () => {
        this.error.set('Usuario ou senha invalidos.');
        this.loading.set(false);
      },
    });
  }
}
