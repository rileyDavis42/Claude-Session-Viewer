import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, inject, input, signal } from '@angular/core';
import type { Message } from '../api-types';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';

@Component({
	selector: 'app-messages-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="cd-pane-head">
			<label class="cd-field">
				<span class="cd-muted">Agent</span>
				<select (change)="onAgentChange($event)">
					@for (agent of dashboard.detail()?.agents ?? []; track agent.id) {
						<option [value]="agent.id" [selected]="agent.id === agentId()">{{ agent.type }} ({{ agent.messages }}) {{ agent.description }}</option>
					}
				</select>
			</label>
		</div>
		<!-- column-reverse keeps the view pinned to the newest message without any scroll scripting -->
		<div class="cd-pane-body cd-stick-bottom">
			<div>
				@for (message of messages(); track message.uuid) {
					@for (block of message.blocks; track $index) {
						@switch (block.kind) {
							@case ('text') {
								<div class="cd-msg" [attr.data-role]="message.role">
									<div class="cd-msg-role">{{ message.role }} <span class="cd-muted">{{ time(message.timestamp) }}</span></div>
									<div class="cd-msg-text">{{ block.text }}</div>
								</div>
							}
							@case ('thinking') {
								<details class="cd-msg" data-kind="thinking">
									<summary>thinking</summary>
									<div class="cd-msg-text">{{ block.text }}</div>
								</details>
							}
							@case ('tool_use') {
								<details class="cd-msg" data-kind="tool" [attr.data-mcp]="block.name?.startsWith('mcp__') ? '' : null">
									<summary>
										<span class="cd-tool-name">{{ block.name }}</span> <span class="cd-muted">{{ time(message.timestamp) }}</span>
									</summary>
									<pre>{{ block.text }}</pre>
								</details>
							}
							@case ('tool_result') {
								<details class="cd-msg" data-kind="result" [attr.data-error]="block.isError ? '' : null">
									<summary>{{ block.isError ? 'tool error' : 'tool result' }}</summary>
									<pre>{{ block.text }}</pre>
								</details>
							}
						}
					}
				} @empty {
					<p class="cd-muted cd-empty">No messages yet.</p>
				}
			</div>
		</div>
	`,
})
export class MessagesPanel implements OnInit {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
	readonly agentId = signal('main');
	readonly messages = signal<Message[]>([]);

	#loadedFor: string | null = null;

	constructor() {
		const stop = this.dashboard.onRefresh(() => void this.#load());
		inject(DestroyRef).onDestroy(stop);
	}

	ngOnInit(): void {
		const saved = this.context().params['agentId'];
		if (typeof saved === 'string') this.agentId.set(saved);
		void this.#load();
	}

	onAgentChange(event: Event): void {
		if (!(event.target instanceof HTMLSelectElement)) return;
		const value = event.target.value;
		const agent = this.dashboard.detail()?.agents.find((candidate) => candidate.id === value);
		if (!agent) return;
		this.agentId.set(agent.id);
		const { api } = this.context();
		api.updateParameters({ agentId: agent.id, agentLabel: agent.type });
		api.setTitle(`Messages · ${agent.type}`);
		void this.#load();
	}

	time(timestamp: string | null): string {
		return timestamp ? new Date(timestamp).toLocaleTimeString() : '';
	}

	async #load(): Promise<void> {
		const session = this.dashboard.selectedId();
		const agent = this.agentId();
		if (!session) return;
		const key = `${session}|${agent}`;
		if (key !== this.#loadedFor) {
			this.#loadedFor = key;
			this.messages.set([]);
		}
		const since = this.messages().length;
		const page = await this.dashboard.fetchMessages(session, agent, since);
		if (!page || this.#loadedFor !== key || this.messages().length !== since) return;
		if (page.messages.length > 0) this.messages.update((current) => [...current, ...page.messages]);
	}
}
