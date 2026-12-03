import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-tools-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-body cd-card">
			<dl class="cd-pairs">
				@for (tool of dashboard.detail()?.tools ?? []; track tool.name) {
					<dt class="cd-mono">{{ tool.name }}</dt>
					<dd>{{ tool.count }}</dd>
				}
			</dl>
		</div>
	`,
})
export class ToolsPanel {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
}
