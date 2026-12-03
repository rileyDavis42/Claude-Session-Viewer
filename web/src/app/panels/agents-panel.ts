import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { AgentSummary } from '../api-types';
import { DashboardService } from '../dashboard.service';
import { LayoutService } from '../dock/layout.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-agents-panel',
	imports: [DecimalPipe],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-body cd-card">
			<p class="cd-muted">Select an agent to open its messages in a pane.</p>
			@for (agent of dashboard.detail()?.agents ?? []; track agent.id) {
				<button type="button" class="cd-row" [title]="agent.description" (click)="openMessages(agent)">
					<span>{{ agent.type }}</span>
					<span class="cd-muted cd-ellipsis">{{ agent.description }}</span>
					<span class="cd-num">{{ agent.tokens.input + agent.tokens.output + agent.tokens.cacheWrite + agent.tokens.cacheRead | number }}</span>
				</button>
			} @empty {
				<p class="cd-muted">No agents yet.</p>
			}
		</div>
	`,
})
export class AgentsPanel {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
	readonly #layout = inject(LayoutService);

	openMessages(agent: AgentSummary): void {
		this.#layout.open('messages', { agentId: agent.id, agentLabel: agent.type });
	}
}
