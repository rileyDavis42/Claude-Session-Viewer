// The UMD bundle is the only build that injects dockview's stylesheet; its API is the package's.
declare module 'dockview-core/dist/dockview-core.js' {
	export * from 'dockview-core';
}
