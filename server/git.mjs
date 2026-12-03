import { execFile } from 'node:child_process';

const MAX_UNTRACKED_FILES = 200;
const BASE_BRANCHES = ['origin/master', 'master', 'origin/main', 'main'];

// git diff exits 1 when it finds differences, so stdout is returned whatever the exit code.
function git(cwd, args) {
	return new Promise((resolve) => {
		execFile('git', args, { cwd, maxBuffer: 128 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
			resolve({ ok: !error, stdout: String(stdout ?? '') });
		});
	});
}

export async function repoRoot(cwd) {
	const result = await git(cwd, ['rev-parse', '--show-toplevel']);
	return result.ok ? result.stdout.trim() : null;
}

export async function headSha(root) {
	const result = await git(root, ['rev-parse', 'HEAD']);
	return result.ok ? result.stdout.trim() : null;
}

/** True for a linked worktree, whose git dir differs from the shared one of the primary checkout. */
export async function isLinkedWorktree(root) {
	const result = await git(root, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']);
	if (!result.ok) return false;
	const [gitDir, commonDir] = result.stdout.trim().split('\n');
	return Boolean(gitDir && commonDir && gitDir.trim() !== commonDir.trim());
}

async function branchBase(root) {
	for (const branch of BASE_BRANCHES) {
		const result = await git(root, ['merge-base', 'HEAD', branch]);
		if (result.ok) return result.stdout.trim();
	}
	return null;
}

/**
 * Everything that differs from the base: commits made since, uncommitted edits, and untracked files.
 * mode: 'session' (HEAD when the session was first seen), 'branch' (merge-base with master), 'uncommitted'.
 */
export async function diffRepo(root, mode, sessionBaseline) {
	let base = 'HEAD';
	let label = 'uncommitted changes';
	if (mode === 'session' && sessionBaseline) {
		base = sessionBaseline;
		label = `since session start (${sessionBaseline.slice(0, 9)})`;
	} else if (mode !== 'uncommitted') {
		const mergeBase = await branchBase(root);
		if (mergeBase) {
			base = mergeBase;
			label = `since branching from master (${mergeBase.slice(0, 9)})`;
		}
	}

	const tracked = await git(root, ['diff', '--no-color', '--find-renames', base]);
	const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
	const files = untracked.stdout.split('\0').filter(Boolean);
	const parts = [tracked.stdout];
	for (const file of files.slice(0, MAX_UNTRACKED_FILES)) {
		const added = await git(root, ['diff', '--no-color', '--no-index', '--', '/dev/null', file]);
		parts.push(added.stdout);
	}

	return { root, label, diff: parts.join('\n'), untrackedOmitted: Math.max(0, files.length - MAX_UNTRACKED_FILES) };
}
