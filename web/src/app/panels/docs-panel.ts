import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, inject, input, signal } from '@angular/core';
import type { DocFile } from '../api-types';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';
import { MarkdownView } from '../markdown-view';

@Component({
	selector: 'app-docs-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-head">
			<label class="cd-field">
				<span class="cd-muted">File</span>
				<select (change)="onPick($event)">
					@for (doc of docs(); track doc.path) {
						<option [value]="doc.path" [selected]="doc.path === path()">{{ doc.name }} · {{ doc.agent }}</option>
					}
				</select>
			</label>
			<span class="cd-muted cd-mono cd-ellipsis">{{ path() }}</span>
		</div>
		<div class="cd-pane-body cd-doc">
			@if (text(); as body) {
				<app-markdown [text]="body" />
			} @else if (docs().length === 0) {
				<p class="cd-muted cd-empty">No markdown files written by this session yet.</p>
			}
		</div>
	`,
	imports: [MarkdownView],
})
export class DocsPanel implements OnInit {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);

	readonly docs = signal<DocFile[]>([]);
	readonly path = signal<string | null>(null);
	readonly text = signal<string | null>(null);
	#loadedFor: string | null = null;

	constructor() {
		const stop = this.dashboard.onRefresh(() => void this.#load());
		inject(DestroyRef).onDestroy(stop);
	}

	ngOnInit(): void {
		const saved = this.context().params['path'];
		if (typeof saved === 'string') this.path.set(saved);
		void this.#load();
	}

	onPick(event: Event): void {
		if (!(event.target instanceof HTMLSelectElement)) return;
		this.path.set(event.target.value);
		this.text.set(null);
		this.context().api.updateParameters({ path: event.target.value });
		void this.#load();
	}

	async #load(): Promise<void> {
		const session = this.dashboard.selectedId();
		if (!session) return;
		if (this.#loadedFor !== session) {
			this.#loadedFor = session;
			this.docs.set([]);
			this.text.set(null);
		}
		const files = await this.dashboard.fetchFiles(session);
		if (!files || this.dashboard.selectedId() !== session) return;
		this.docs.set(files.docs);
		// A path saved for another session isn't in this one's list, so the newest file is shown instead.
		const path = files.docs.find((doc) => doc.path === this.path())?.path ?? files.docs[0]?.path ?? null;
		this.path.set(path);
		if (!path) {
			this.text.set(null);
			return;
		}
		const doc = await this.dashboard.fetchDoc(session, path);
		if (!doc || this.dashboard.selectedId() !== session || this.path() !== path) return;
		this.text.set(doc.text);
	}
}
