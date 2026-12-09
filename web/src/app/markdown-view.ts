import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { parseMarkdown } from './markdown';

@Component({
	selector: 'app-markdown',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		@for (block of blocks(); track $index) {
			@switch (block.kind) {
				@case ('heading') {
					<p class="cd-md-heading" [attr.data-level]="block.level"><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: block.inline }" /></p>
				}
				@case ('paragraph') {
					<p><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: block.inline }" /></p>
				}
				@case ('code') {
					<pre class="cd-md-code">{{ block.text }}</pre>
				}
				@case ('list') {
					<ul class="cd-md-list" [attr.data-ordered]="block.ordered ? '' : null">
						@for (item of block.items; track $index) {
							<li><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: item }" /></li>
						}
					</ul>
				}
			}
		}
		<ng-template #inline let-parts>
			@for (part of parts; track $index) {
				@switch (part.kind) {
					@case ('code') { <code class="cd-md-inline-code">{{ part.text }}</code> }
					@case ('bold') { <strong>{{ part.text }}</strong> }
					@case ('em') { <em>{{ part.text }}</em> }
					@default { {{ part.text }} }
				}
			}
		</ng-template>
	`,
	imports: [NgTemplateOutlet],
})
export class MarkdownView {
	readonly text = input.required<string>();
	readonly blocks = computed(() => parseMarkdown(this.text()));
}
