import {
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  viewChild,
} from '@angular/core';
import { Chart } from 'chart.js/auto';
import { StockSnapshot } from '../stock.service';

const SERIES_COLORS = ['#2563eb', '#db2777', '#16a34a', '#d97706', '#7c3aed'];

@Component({
  selector: 'app-price-chart',
  template: '<canvas #canvas></canvas>',
})
export class PriceChart implements OnDestroy {
  snapshots = input.required<StockSnapshot[]>();

  private canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private chart: Chart | null = null;

  constructor() {
    effect(() => this.render(this.snapshots()));
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  private render(snapshots: StockSnapshot[]): void {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) {
      return;
    }
    this.chart?.destroy();

    // Tickers can have different trading calendars (holidays, listing dates), so the x axis is the
    // union of every date and each series leaves a gap where it has no close.
    const labels = [...new Set(snapshots.flatMap((s) => s.prices.map((p) => p.date)))].sort();

    this.chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: snapshots.map((snapshot, index) => {
          const closeByDate = new Map(snapshot.prices.map((p) => [p.date, p.close]));
          return {
            label: snapshot.ticker,
            data: labels.map((date) => closeByDate.get(date) ?? null),
            borderColor: SERIES_COLORS[index % SERIES_COLORS.length],
            backgroundColor: 'transparent',
            spanGaps: true,
            tension: 0.2,
            pointRadius: 0,
          };
        }),
      },
      options: {
        responsive: true,
        // Absolute prices differ wildly between tickers; a shared axis still reads fine for shape
        // comparison, and normalising would hide the actual price the user searched for.
        interaction: { mode: 'index', intersect: false },
        scales: { x: { ticks: { maxTicksLimit: 10 } } },
      },
    });
  }
}
