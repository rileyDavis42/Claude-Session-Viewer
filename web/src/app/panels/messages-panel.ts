import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, inject, input, signal } from '@angular/core';
import type { Message, MessageCosts, ResponseCost } from '../api-types';
import { DashboardService } from '../dashboard.service';
import type { PanelContext } from '../dock/panel-context';
import { MarkdownView } from '../markdown-view';

@Component({
	selector: 'app-messages-panel',
	imports: [MarkdownView],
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
			<label class="cd-field" title="Estimated from transcript token usage and current model prices">
				<input type="checkbox" [checked]="showCost()" (change)="onShowCostChange($event)" />
				<span class="cd-muted">Cost</span>
			</label>
		</div>
		<!-- column-reverse keeps the view pinned to the newest message without any scroll scripting -->
		<div class="cd-pane-body cd-stick-bottom">
			<div>
				@for (message of messages(); track message.uuid) {
					@for (block of message.blocks; track $index) {
						@switch (block.kind) {
							@case ('text') {
								<div class="cd-msg" [attr.data-role]="message.role" [attr.data-injected]="message.injected ? '' : null">
									<div class="cd-msg-role">{{ message.injected ? 'injected context' : message.role }} <span class="cd-muted">{{ time(message.timestamp) }}</span></div>
									@if (message.role === 'user' && !message.injected) {
										<div class="cd-msg-text" [attr.data-clamped]="isClamped(message.uuid, $index, block.text) ? '' : null">{{ block.text }}</div>
									} @else {
										<div class="cd-msg-body" [attr.data-clamped]="isClamped(message.uuid, $index, block.text) ? '' : null">
											<app-markdown [text]="block.text" />
										</div>
									}
									@if (block.text.length > longText) {
										<button type="button" class="cd-msg-toggle" (click)="toggle(message.uuid + ':' + $index)">{{ expanded().has(message.uuid + ':' + $index) ? 'Show less' : 'Show more (' + block.text.length + ' chars)' }}</button>
									}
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
									<summary>
										{{ block.isError ? 'tool error' : 'tool result' }}
										@if (showCost() && costs()?.results?.[message.uuid + ':' + $index]; as resultUsd) {
											@if (resultUsd >= 0.0001) {
												<span class="cd-cost" data-cost="result" title="Estimated cost of adding this result to the context">+{{ usd(resultUsd) }}</span>
											}
										}
									</summary>
									<pre>{{ block.text }}</pre>
								</details>
							}
						}
					}
					@if (showCost() && costs()?.responses?.[message.uuid]; as cost) {
						<div class="cd-cost" data-cost="response" [title]="breakdown(cost)">{{ usd(cost.usd) }}<span class="cd-muted"> / {{ usd(runningTotals().get(message.uuid) ?? cost.usd) }}</span></div>
					}
				} @empty {
					<p class="cd-muted cd-empty">No messages yet.</p>
				}
			</div>
		</div>
		@if (agentId() === 'main') {
			<form class="cd-compose" (submit)="$event.preventDefault(); send()">
				@if (dashboard.detail()?.canSend) {
					<textarea
						rows="2"
						placeholder="Message the main agent (Enter to send, Shift+Enter for a new line)"
						[value]="draft()"
						[disabled]="sending()"
						(input)="onDraftInput($event)"
						(keydown)="onDraftKeydown($event)"
					></textarea>
					<button type="submit" [disabled]="sending() || draft().trim() === ''">{{ sending() ? 'Sending…' : 'Send' }}</button>
				} @else {
					<span class="cd-muted">Sending is off: this session has no registered WezTerm pane. See "Sending messages" in the README.</span>
				}
				@if (sendError(); as problem) {
					<span class="cd-compose-error" role="alert">{{ problem }}</span>
				}
			</form>
		}
	`,
})
export class MessagesPanel implements OnInit {
	readonly context = input.required<PanelContext>();
	readonly dashboard = inject(DashboardService);
	readonly agentId = signal('main');
	readonly messages = signal<Message[]>([]);
	readonly showCost = signal(false);
	readonly costs = signal<MessageCosts | null>(null);
	// Past this many characters a message is clamped behind a Show more button, so a pasted skill body can't bury the log.
	readonly longText = 1200;
	readonly expanded = signal<ReadonlySet<string>>(new Set());
	// Cost so far in this agent's log, keyed by the message that carries each response's cost badge.
	readonly runningTotals = computed(() => {
		const responses = this.costs()?.responses ?? {};
		const totals = new Map<string, number>();
		let sum = 0;
		for (const message of this.messages()) {
			const cost = responses[message.uuid];
			if (!cost) continue;
			sum += cost.usd;
			totals.set(message.uuid, sum);
		}
		return totals;
	});

	#loadedFor: string | null = null;

	constructor() {
		const stop = this.dashboard.onRefresh(() => void this.#load());
		inject(DestroyRef).onDestroy(stop);
	}

	ngOnInit(): void {
		const saved = this.context().params['agentId'];
		if (typeof saved === 'string') this.agentId.set(saved);
		this.showCost.set(this.context().params['showCost'] === true);
		void this.#load();
	}

	readonly draft = signal('');
	readonly sending = signal(false);
	readonly sendError = signal<string | null>(null);

	onDraftInput(event: Event): void {
		if (!(event.target instanceof HTMLTextAreaElement)) return;
		this.draft.set(event.target.value);
		this.sendError.set(null);
	}

	onDraftKeydown(event: KeyboardEvent): void {
		// isComposing: Enter confirms an IME candidate and must not send.
		if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		void this.send();
	}

	async send(): Promise<void> {
		const session = this.dashboard.selectedId();
		const text = this.draft().trim();
		if (!session || !text || this.sending()) return;
		this.sending.set(true);
		this.sendError.set(null);
		const problem = await this.dashboard.sendMessage(session, text);
		this.sending.set(false);
		// The draft is kept on failure so a refused send can be retried without retyping.
		if (problem) this.sendError.set(problem);
		else this.draft.set('');
	}

	isClamped(uuid: string, index: number, text: string): boolean {
		return text.length > this.longText && !this.expanded().has(`${uuid}:${index}`);
	}

	toggle(key: string): void {
		this.expanded.update((current) => {
			const next = new Set(current);
			if (!next.delete(key)) next.add(key);
			return next;
		});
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

	onShowCostChange(event: Event): void {
		if (!(event.target instanceof HTMLInputElement)) return;
		this.showCost.set(event.target.checked);
		this.context().api.updateParameters({ showCost: event.target.checked });
		void this.#loadCosts();
	}

	usd(value: number): string {
		return `$${value < 0.01 ? value.toFixed(4) : value.toFixed(3)}`;
	}

	breakdown(cost: ResponseCost): string {
		const { input, output, cacheWrite, cacheRead } = cost.tokens;
		return `${cost.model}\ninput ${input} · output ${output}\ncache write ${cacheWrite} · cache read ${cacheRead}`;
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
			this.costs.set(null);
		}
		const since = this.messages().length;
		const page = await this.dashboard.fetchMessages(session, agent, since);
		if (!page || this.#loadedFor !== key || this.messages().length !== since) return;
		if (page.messages.length > 0) this.messages.update((current) => [...current, ...page.messages]);
		await this.#loadCosts();
	}

	// Refetched whole each time: a result's cost depends on the response after it, and prices can change.
	async #loadCosts(): Promise<void> {
		const session = this.dashboard.selectedId();
		const key = this.#loadedFor;
		if (!session || !this.showCost()) return;
		const costs = await this.dashboard.fetchCosts(session, this.agentId());
		if (costs && this.#loadedFor === key) this.costs.set(costs);
	}
}
