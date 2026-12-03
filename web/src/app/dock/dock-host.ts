import {
	ApplicationRef,
	ChangeDetectionStrategy,
	Component,
	DestroyRef,
	ElementRef,
	EnvironmentInjector,
	afterNextRender,
	createComponent,
	inject,
} from '@angular/core';
import type { DockviewApi, GroupPanelPartInitParameters, IContentRenderer, PanelUpdateEvent } from 'dockview-core';
import { ThemeService } from '../theme/theme.service';
import { createDockview } from './dockview';
import { LayoutService } from './layout.service';
import { PANELS_BY_KIND } from './panel-registry';
import { UnknownPanel } from './unknown-panel';

@Component({
	selector: 'app-dock-host',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: '',
	host: { class: 'cd-dock' },
})
export class DockHost {
	readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
	readonly #appRef = inject(ApplicationRef);
	readonly #injector = inject(EnvironmentInjector);
	readonly #layout = inject(LayoutService);
	readonly #theme = inject(ThemeService);

	constructor() {
		let api: DockviewApi | null = null;
		afterNextRender(() => {
			const element = this.#host.nativeElement;
			api = createDockview(element, {
				theme: this.#theme.dockTheme(),
				createComponent: ({ name }) => this.#render(name),
			});
			this.#theme.bindDock(api);
			this.#layout.attach(api, element.clientWidth);
		});
		inject(DestroyRef).onDestroy(() => {
			this.#layout.detach();
			this.#theme.bindDock(null);
			api?.dispose();
		});
	}

	// Each pane is a real Angular component attached to the app, so signals drive it like any other view.
	#render(kind: string): IContentRenderer {
		const host = document.createElement('div');
		host.className = 'cd-panel';
		const ref = createComponent(PANELS_BY_KIND.get(kind)?.component ?? UnknownPanel, {
			environmentInjector: this.#injector,
			hostElement: host,
		});
		this.#appRef.attachView(ref.hostView);
		let panelApi: GroupPanelPartInitParameters['api'] | null = null;

		return {
			element: host,
			init: (parameters: GroupPanelPartInitParameters) => {
				panelApi = parameters.api;
				ref.setInput('context', { api: parameters.api, params: { ...parameters.params } });
			},
			update: (event: PanelUpdateEvent) => {
				if (panelApi) ref.setInput('context', { api: panelApi, params: { ...panelApi.getParameters(), ...event.params } });
			},
			dispose: () => {
				this.#appRef.detachView(ref.hostView);
				ref.destroy();
			},
		};
	}
}
