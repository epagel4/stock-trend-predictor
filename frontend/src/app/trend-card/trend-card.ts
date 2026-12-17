import { Component, computed, input } from '@angular/core';
import { Backtest, Trend } from '../stock.service';

@Component({
  selector: 'app-trend-card',
  templateUrl: './trend-card.html',
})
export class TrendCard {
  trend = input.required<Trend>();
  backtest = input.required<Backtest>();

  /** A rule that scores at or below its own baseline is not adding information. */
  readonly beatsBaseline = computed(() => this.backtest().accuracy > this.backtest().baselineAccuracy);

  readonly label: Record<Trend['direction'], string> = {
    UP: 'Alta',
    DOWN: 'Baixa',
    STABLE: 'Estavel',
  };
}
