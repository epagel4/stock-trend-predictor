import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

export interface StockPrice {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Trend {
  ticker: string;
  direction: 'UP' | 'DOWN' | 'STABLE';
  confidence: number;
  horizonDays: number;
  projectedClose: number;
  shortTermAverage: number;
  longTermAverage: number;
}

export interface DirectionAccuracy {
  direction: 'UP' | 'DOWN' | 'STABLE';
  predicted: number;
  correct: number;
  accuracy: number;
}

export interface Backtest {
  horizonDays: number;
  evaluated: number;
  accuracy: number;
  /** What always guessing the most common outcome would have scored. The number to beat. */
  baselineAccuracy: number;
  meanAbsoluteErrorPct: number;
  byDirection: DirectionAccuracy[];
}

export interface StockSnapshot {
  ticker: string;
  prices: StockPrice[];
  trend: Trend;
  backtest: Backtest;
}

@Injectable({ providedIn: 'root' })
export class StockService {
  private http = inject(HttpClient);

  getSnapshot(ticker: string, horizonDays: number): Observable<StockSnapshot> {
    return this.http.get<StockSnapshot>(`/api/stocks/${ticker}`, {
      params: { days: horizonDays },
    });
  }
}
