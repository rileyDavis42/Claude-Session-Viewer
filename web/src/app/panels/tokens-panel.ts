import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-tokens-panel',
	imports: [DecimalPipe],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-body cd-card">
			@if (dashboard.detail(); as detail) {
				<div class="cd-stat">{{ total() | number }}</div>
				<p class="cd-muted">main + subagents</p>
				<dl class="cd-pairs">
					<dt>Input</dt>
					<dd>{{ detail.tokens.input | number }}</dd>
					<dt>Output</dt>
					<dd>{{ detail.tokens.output | number }}</dd>
					<dt>Cache write</dt>
					<dd>{{ detail.tokens.cacheWrite | number }}</dd>
					<dt>Cache read</dt>
					<dd>{{ detail.tokens.cacheRead | number }}</dd>
				</dl>
			} @else {
				<p class="cd-muted">Select a session.</p>
			}
		</div>
	`,
})
export class TokensPanel {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);

	readonly total = computed(() => {
		const tokens = this.dashboard.detail()?.tokens;
		return tokens ? tokens.input + tokens.output + tokens.cacheWrite + tokens.cacheRead : 0;
	});
}
