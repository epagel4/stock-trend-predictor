import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, of } from 'rxjs';
import { PriceChart } from '../price-chart/price-chart';
import { StockService, StockSnapshot } from '../stock.service';
import { TrendCard } from '../trend-card/trend-card';

@Component({
  selector: 'app-dashboard',
  imports: [FormsModule, PriceChart, TrendCard],
  templateUrl: './dashboard.html',
})
export class Dashboard implements OnInit {
  private stock = inject(StockService);

  tickerInput = signal('');
  tickers = signal<string[]>(['DEMO']);
  horizonDays = signal(5);
  snapshots = signal<StockSnapshot[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  add(): void {
    const symbol = this.tickerInput().trim().toUpperCase();
    if (!symbol || this.tickers().includes(symbol)) {
      this.tickerInput.set('');
      return;
    }
    this.tickers.update((current) => [...current, symbol]);
    this.tickerInput.set('');
    this.load();
  }

  remove(ticker: string): void {
    this.tickers.update((current) => current.filter((t) => t !== ticker));
    this.load();
  }

  load(): void {
    const tickers = this.tickers();
    if (tickers.length === 0) {
      this.snapshots.set([]);
      this.error.set(null);
      return;
    }

    this.loading.set(true);
    // One failing ticker must not blank out the ones that worked, so each request swallows its own
    // error and the failures are reported by name afterwards.
    const requests = tickers.map((ticker) =>
      this.stock.getSnapshot(ticker, this.horizonDays()).pipe(catchError(() => of(null))),
    );

    forkJoin(requests).subscribe((results) => {
      this.snapshots.set(results.filter((r): r is StockSnapshot => r !== null));
      const failed = tickers.filter((_, index) => results[index] === null);
      this.error.set(
        failed.length
          ? `Sem dados para ${failed.join(', ')} — ticker invalido ou limite diario da API atingido.`
          : null,
      );
      this.loading.set(false);
    });
  }
}
