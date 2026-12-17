import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Dashboard } from './dashboard';
import { StockSnapshot } from '../stock.service';

/**
 * Built without rendering the template on purpose: the chart child needs a real canvas, and what
 * matters here is how the dashboard merges several per-ticker requests.
 */
describe('Dashboard', () => {
  let dashboard: Dashboard;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    dashboard = TestBed.runInInjectionContext(() => new Dashboard());
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const snapshot = (ticker: string): StockSnapshot => ({
    ticker,
    prices: [{ date: '2025-01-02', open: 1, high: 1, low: 1, close: 1, volume: 1 }],
    trend: {
      ticker,
      direction: 'UP',
      confidence: 50,
      horizonDays: 5,
      projectedClose: 2,
      shortTermAverage: 1,
      longTermAverage: 1,
    },
    backtest: {
      horizonDays: 5,
      evaluated: 40,
      accuracy: 55,
      baselineAccuracy: 50,
      meanAbsoluteErrorPct: 2.5,
      byDirection: [{ direction: 'UP', predicted: 40, correct: 22, accuracy: 55 }],
    },
  });

  it('requests every selected ticker with the chosen horizon', () => {
    dashboard.tickers.set(['AAPL', 'MSFT']);
    dashboard.horizonDays.set(10);
    dashboard.load();

    ['AAPL', 'MSFT'].forEach((ticker) => {
      const request = http.expectOne(`/api/stocks/${ticker}?days=10`);
      request.flush(snapshot(ticker));
    });

    expect(dashboard.snapshots().map((s) => s.ticker)).toEqual(['AAPL', 'MSFT']);
    expect(dashboard.error()).toBeNull();
    expect(dashboard.loading()).toBe(false);
  });

  it('keeps the tickers that worked and names the ones that failed', () => {
    dashboard.tickers.set(['AAPL', 'NOPE']);
    dashboard.load();

    http.expectOne('/api/stocks/AAPL?days=5').flush(snapshot('AAPL'));
    http.expectOne('/api/stocks/NOPE?days=5').flush({}, { status: 502, statusText: 'Bad Gateway' });

    expect(dashboard.snapshots().map((s) => s.ticker)).toEqual(['AAPL']);
    expect(dashboard.error()).toContain('NOPE');
  });

  it('ignores duplicates and blank input', () => {
    dashboard.tickers.set(['AAPL']);

    dashboard.tickerInput.set('  aapl ');
    dashboard.add();
    dashboard.tickerInput.set('   ');
    dashboard.add();

    expect(dashboard.tickers()).toEqual(['AAPL']);
  });

  it('clears the chart when the last ticker is removed', () => {
    dashboard.tickers.set(['AAPL']);
    dashboard.snapshots.set([snapshot('AAPL')]);

    dashboard.remove('AAPL');

    expect(dashboard.tickers()).toEqual([]);
    expect(dashboard.snapshots()).toEqual([]);
  });
});
