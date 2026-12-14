import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, inject, input, signal } from '@angular/core';
import type { DiffBase, RepoDiff } from '../api-types';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';
import { type DiffFile, parseDiff } from '../parse-diff';

const AUTO_OPEN_MAX_LINES = 400;

@Component({
	selector: 'app-diff-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-head">
			<span class="cd-muted">{{ totals().files }} files</span>
			<span class="cd-add">+{{ totals().added }}</span>
			<span class="cd-del">-{{ totals().removed }}</span>
			<div class="cd-segmented">
				@for (option of bases; track option.value) {
					<button type="button" [attr.aria-pressed]="option.value === base()" (click)="setBase(option.value)">
						{{ option.label }}
					</button>
				}
			</div>
		</div>
		<div class="cd-pane-body">
			@for (repo of parsedRepos(); track repo.root) {
				<div class="cd-repo">
					<span class="cd-mono">{{ repo.root }}</span> <span class="cd-muted">{{ repo.label }}</span>
					@if (repo.untrackedOmitted > 0) {
						<span class="cd-error">{{ repo.untrackedOmitted }} untracked files not shown</span>
					}
				</div>
				@for (file of repo.files; track file.path) {
					<details class="cd-file" [open]="isOpen(file)" (toggle)="onToggle(file, $event)">
						<summary>
							<span class="cd-file-status" [attr.data-status]="file.status">{{ file.status }}</span>
							<span class="cd-mono">{{ file.path }}</span>
							@if (file.renamedFrom) {
								<span class="cd-muted">from {{ file.renamedFrom }}</span>
							}
							<span class="cd-add">+{{ file.added }}</span>
							<span class="cd-del">-{{ file.removed }}</span>
						</summary>
						@if (file.binary) {
							<p class="cd-muted cd-empty">Binary file.</p>
						}
						@if (isOpen(file)) {
						<table class="cd-diff">
							@for (hunk of file.hunks; track $index) {
								<tr data-line="hunk">
									<td colspan="3">{{ hunk.header }}</td>
								</tr>
								@for (line of hunk.lines; track $index) {
									<tr [attr.data-line]="line.type">
										<td class="cd-ln">{{ line.oldNo }}</td>
										<td class="cd-ln">{{ line.newNo }}</td>
										<td class="cd-code">{{ line.text }}</td>
									</tr>
								}
							}
						</table>
						}
					</details>
				} @empty {
					<p class="cd-muted cd-empty">No changes against this base.</p>
				}
			} @empty {
				<p class="cd-muted cd-empty">No git repository found for this session.</p>
			}
		</div>
	`,
})
export class DiffPanel implements OnInit {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);

	// Each pane keeps its own base and diff, so several can compare different bases side by side.
	readonly base = signal<DiffBase>('session');
	readonly repos = signal<RepoDiff[]>([]);
	readonly parsedRepos = computed(() => this.repos().map((repo) => ({ ...repo, files: parseDiff(repo.diff) })));
	#loadedFor: string | null = null;

	constructor() {
		const stop = this.dashboard.onRefresh(() => void this.#load());
		inject(DestroyRef).onDestroy(stop);
	}

	ngOnInit(): void {
		const saved = this.context().params['base'];
		if (saved === 'session' || saved === 'branch' || saved === 'uncommitted') this.base.set(saved);
		void this.#load();
	}

	setBase(base: DiffBase): void {
		this.base.set(base);
		this.context().api.updateParameters({ base });
		void this.#load();
	}

	async #load(): Promise<void> {
		const session = this.dashboard.selectedId();
		const base = this.base();
		if (!session) return;
		if (this.#loadedFor !== session) {
			this.#loadedFor = session;
			this.repos.set([]);
		}
		const repos = await this.dashboard.fetchDiff(session, base);
		if (!repos || this.dashboard.selectedId() !== session || this.base() !== base) return;
		// Re-parsing and re-binding a large diff every second freezes the page, so unchanged text is skipped.
		const current = this.repos();
		const unchanged = repos.length === current.length && repos.every((repo, index) => repo.root === current[index].root && repo.label === current[index].label && repo.diff === current[index].diff);
		if (!unchanged) this.repos.set(repos);
	}

	readonly bases: { value: DiffBase; label: string }[] = [
		{ value: 'session', label: 'Since session start' },
		{ value: 'branch', label: 'Vs master' },
		{ value: 'uncommitted', label: 'Uncommitted' },
	];

	// The user's own open/closed choice per file; untouched files fall back to their size.
	readonly #toggled = signal(new Map<string, boolean>());

	isOpen(file: DiffFile): boolean {
		return this.#toggled().get(file.path) ?? file.added + file.removed <= AUTO_OPEN_MAX_LINES;
	}

	onToggle(file: DiffFile, event: Event): void {
		if (!(event.target instanceof HTMLDetailsElement)) return;
		const open = event.target.open;
		if (open === this.isOpen(file)) return;
		this.#toggled.update((current) => new Map(current).set(file.path, open));
	}

	readonly totals = computed(() => {
		const totals = { files: 0, added: 0, removed: 0 };
		for (const repo of this.parsedRepos()) {
			for (const file of repo.files) {
				totals.files += 1;
				totals.added += file.added;
				totals.removed += file.removed;
			}
		}
		return totals;
	});
}
