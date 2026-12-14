import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, inject, input, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { VisualFile } from '../api-types';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-canvas-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-head">
			<label class="cd-field">
				<span class="cd-muted">Visual</span>
				<select (change)="onPick($event)">
					@for (visual of visuals(); track visual.name) {
						<option [value]="visual.name" [selected]="visual.name === name()">{{ visual.name }}</option>
					}
				</select>
			</label>
		</div>
		@if (frameUrl(); as src) {
			<!-- No allow-same-origin: an agent-written page must not reach the dashboard's API. -->
			<iframe class="cd-canvas" sandbox="allow-scripts" referrerpolicy="no-referrer" title="Session visual" [src]="src"></iframe>
		} @else {
			<p class="cd-muted cd-empty">
				No visuals yet. An agent adds one by writing a self-contained .html or .svg file to
				<span class="cd-mono">{{ canvasDir() }}</span>
			</p>
		}
	`,
})
export class CanvasPanel implements OnInit {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
	readonly #sanitizer = inject(DomSanitizer);

	readonly visuals = signal<VisualFile[]>([]);
	readonly name = signal<string | null>(null);
	readonly canvasDir = signal<string | null>(null);
	#loadedFor: string | null = null;

	// The file's modified time is part of the URL, so the frame reloads when the agent rewrites it and not on every refresh.
	readonly frameUrl = computed(() => {
		const session = this.dashboard.selectedId();
		const visual = this.visuals().find((candidate) => candidate.name === this.name());
		if (!session || !visual) return null;
		const url = `/api/sessions/${encodeURIComponent(session)}/canvas/${encodeURIComponent(visual.name)}?v=${visual.updatedAt}`;
		// The URL is built here from a session id and a file name the server listed, never from page content.
		return this.#sanitizer.bypassSecurityTrustResourceUrl(url);
	});

	constructor() {
		const stop = this.dashboard.onRefresh(() => void this.#load());
		inject(DestroyRef).onDestroy(stop);
	}

	ngOnInit(): void {
		const saved = this.context().params['name'];
		if (typeof saved === 'string') this.name.set(saved);
		void this.#load();
	}

	onPick(event: Event): void {
		if (!(event.target instanceof HTMLSelectElement)) return;
		this.name.set(event.target.value);
		this.context().api.updateParameters({ name: event.target.value });
	}

	async #load(): Promise<void> {
		const session = this.dashboard.selectedId();
		if (!session) return;
		if (this.#loadedFor !== session) {
			this.#loadedFor = session;
			this.visuals.set([]);
		}
		const files = await this.dashboard.fetchFiles(session);
		if (!files || this.dashboard.selectedId() !== session) return;
		this.canvasDir.set(files.canvasDir);
		const current = this.visuals();
		const unchanged = files.visuals.length === current.length && files.visuals.every((visual, index) => visual.name === current[index]?.name && visual.updatedAt === current[index]?.updatedAt);
		if (!unchanged) this.visuals.set(files.visuals);
		this.name.set(files.visuals.find((visual) => visual.name === this.name())?.name ?? files.visuals[0]?.name ?? null);
	}
}
