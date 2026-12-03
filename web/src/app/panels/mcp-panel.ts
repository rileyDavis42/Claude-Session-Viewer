import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-mcp-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-body cd-card">
			<p class="cd-muted">{{ dashboard.detail()?.mcpCalls?.length ?? 0 }} calls, newest first</p>
			@for (call of dashboard.detail()?.mcpCalls ?? []; track $index) {
				<details class="cd-msg" data-kind="tool" data-mcp [attr.data-error]="call.isError ? '' : null">
					<summary>
						<span class="cd-tool-name">{{ call.server }}</span> · {{ call.tool }}
						<span class="cd-muted">{{ call.agentType }}</span>
					</summary>
					<pre>{{ call.input }}</pre>
				</details>
			} @empty {
				<p class="cd-muted">None yet.</p>
			}
		</div>
	`,
})
export class McpPanel {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
}
