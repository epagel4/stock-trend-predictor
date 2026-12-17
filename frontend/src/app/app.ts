import { Component, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { Dashboard } from './dashboard/dashboard';
import { Login } from './login/login';

@Component({
  selector: 'app-root',
  imports: [Dashboard, Login],
  templateUrl: './app.html',
})
export class App {
  auth = inject(AuthService);
}
