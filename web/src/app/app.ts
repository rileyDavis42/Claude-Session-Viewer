import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DashboardService } from './dashboard.service';
import { DockHost } from './dock/dock-host';
import { LayoutService } from './dock/layout.service';
import { PANELS } from './dock/panel-registry';
import { ThemeService } from './theme/theme.service';

@Component({
	selector: 'app-root',
	imports: [DockHost],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<header class="cd-top-bar">
			<strong class="cd-brand">Claude Dashboard</strong>
			<select aria-label="Session" (change)="onSession($event)">
				@for (session of dashboard.sessions(); track session.id) {
					<option [value]="session.id" [selected]="session.id === dashboard.selectedId()">
						{{ session.title }}{{ session.hooked ? '' : ' (no hooks)' }}
					</option>
				}
			</select>
			<button type="button" (click)="dashboard.loadSessions()">Reload sessions</button>
			<span class="cd-live" [attr.data-live]="dashboard.live()">{{ dashboard.live() ? 'live' : 'disconnected' }}</span>
			@if (dashboard.detail()?.cwd; as cwd) {
				<span class="cd-muted cd-mono cd-ellipsis">{{ cwd }}</span>
			}
			@for (error of [dashboard.error(), theme.error()]; track $index) {
				@if (error) {
					<span class="cd-error">{{ error }}</span>
				}
			}
			<span class="cd-spacer"></span>
			<select aria-label="Add pane" (change)="onAddPane($event)">
				<option value="" selected>Add pane…</option>
				@for (panel of panels; track panel.kind) {
					<option [value]="panel.kind">{{ panel.label }}</option>
				}
			</select>
			<button type="button" (click)="layout.reset()">Reset layout</button>
			<select aria-label="Theme" (change)="onTheme($event)">
				@for (file of theme.themes(); track file) {
					<option [value]="file" [selected]="file === theme.current()">{{ file }}</option>
				}
			</select>
		</header>
		<app-dock-host />
	`,
})
export class App {
	readonly dashboard = inject(DashboardService);
	readonly layout = inject(LayoutService);
	readonly theme = inject(ThemeService);
	readonly panels = PANELS;

	constructor() {
		void this.theme.init();
		void this.dashboard.init();
	}

	onSession(event: Event): void {
		if (event.target instanceof HTMLSelectElement) void this.dashboard.select(event.target.value);
	}

	onAddPane(event: Event): void {
		if (!(event.target instanceof HTMLSelectElement)) return;
		const kind = event.target.value;
		event.target.value = '';
		if (kind) this.layout.open(kind, kind === 'messages' ? { agentId: 'main', agentLabel: 'main' } : {});
	}

	onTheme(event: Event): void {
		if (event.target instanceof HTMLSelectElement) void this.theme.select(event.target.value);
	}
}
