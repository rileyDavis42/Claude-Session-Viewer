import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { PanelContext } from './panel-context';

// A saved layout can name a pane kind this build no longer has.
@Component({
	selector: 'app-unknown-panel',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `<p class="cd-muted cd-empty">This pane type no longer exists. Close it, or reset the layout.</p>`,
})
export class UnknownPanel {
	readonly context = input.required<PanelContext>();
}
