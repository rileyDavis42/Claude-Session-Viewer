import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-cost-panel',
	imports: [DecimalPipe],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-body cd-card">
			@if (dashboard.detail()?.status; as status) {
				<div class="cd-stat">\${{ status.costUsd ?? 0 | number: '1.2-2' }}</div>
				<p class="cd-muted">
					{{ status.model }}
					@if (status.contextPercent !== null) {
						· context {{ status.contextPercent | number: '1.0-0' }}%
					}
				</p>
			} @else {
				<div class="cd-stat cd-muted">n/a</div>
				<p class="cd-muted">Reported by the status line script; not connected for this session.</p>
			}
			@if (dashboard.detail()?.estimatedCost; as estimate) {
				<p class="cd-muted" [title]="'Prices from ' + estimate.pricing.source + ', updated ' + (estimate.pricing.updatedAt ?? 'never')">
					Transcript estimate \${{ estimate.usd | number: '1.2-2' }}
					@if (estimate.unpriced > 0) {
						· {{ estimate.unpriced }} unpriced
					}
				</p>
			}
		</div>
	`,
})
export class CostPanel {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
}
