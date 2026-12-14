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
				@case ('quote') {
					<blockquote class="cd-md-quote"><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: block.inline }" /></blockquote>
				}
				@case ('code') {
					<pre class="cd-md-code">{{ block.text }}</pre>
				}
				@case ('rule') {
					<hr class="cd-md-rule" />
				}
				@case ('list') {
					<ul class="cd-md-list" [attr.data-ordered]="block.ordered ? '' : null">
						@for (item of block.items; track $index) {
							<li [attr.data-depth]="item.depth || null"><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: item.inline }" /></li>
						}
					</ul>
				}
				@case ('table') {
					<div class="cd-md-table-wrap">
						<table class="cd-md-table">
							<thead>
								<tr>
									@for (cell of block.header; track $index) {
										<th><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: cell }" /></th>
									}
								</tr>
							</thead>
							<tbody>
								@for (row of block.rows; track $index) {
									<tr>
										@for (cell of row; track $index) {
											<td><ng-container [ngTemplateOutlet]="inline" [ngTemplateOutletContext]="{ $implicit: cell }" /></td>
										}
									</tr>
								}
							</tbody>
						</table>
					</div>
				}
			}
		}
		<ng-template #inline let-parts>
			@for (part of parts; track $index) {
				@switch (part.kind) {
					@case ('code') { <code class="cd-md-inline-code" [attr.data-strong]="part.strong ? '' : null">{{ part.text }}</code> }
					@case ('bold') { <strong>{{ part.text }}</strong> }
					@case ('em') { <em>{{ part.text }}</em> }
					@case ('link') { <a class="cd-md-link" [href]="part.href" target="_blank" rel="noopener noreferrer">{{ part.text }}</a> }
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
