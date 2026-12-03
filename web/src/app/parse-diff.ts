export interface DiffLine {
	type: 'add' | 'del' | 'ctx';
	oldNo: number | null;
	newNo: number | null;
	text: string;
}

export interface DiffHunk {
	header: string;
	lines: DiffLine[];
}

export interface DiffFile {
	path: string;
	status: 'added' | 'deleted' | 'renamed' | 'modified';
	renamedFrom: string | null;
	binary: boolean;
	added: number;
	removed: number;
	hunks: DiffHunk[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function stripPrefix(path: string): string {
	return path.replace(/^"?[ab]\//, '').replace(/"$/, '');
}

/** Parses `git diff` unified output into files, hunks and numbered lines. */
export function parseDiff(text: string): DiffFile[] {
	const files: DiffFile[] = [];
	let file: DiffFile | null = null;
	let hunk: DiffHunk | null = null;
	let oldNo = 0;
	let newNo = 0;

	for (const line of text.split('\n')) {
		if (line.startsWith('diff --git ')) {
			const match = / b\/(.+)$/.exec(line);
			file = { path: match ? match[1] : line, status: 'modified', renamedFrom: null, binary: false, added: 0, removed: 0, hunks: [] };
			files.push(file);
			hunk = null;
			continue;
		}
		if (!file) continue;

		if (!hunk || line.startsWith('@@')) {
			const header = HUNK_HEADER.exec(line);
			if (header) {
				oldNo = Number(header[1]);
				newNo = Number(header[2]);
				hunk = { header: line, lines: [] };
				file.hunks.push(hunk);
				continue;
			}
		}

		if (!hunk) {
			if (line.startsWith('new file mode')) file.status = 'added';
			else if (line.startsWith('deleted file mode')) file.status = 'deleted';
			else if (line.startsWith('rename from ')) {
				file.status = 'renamed';
				file.renamedFrom = line.slice('rename from '.length);
			} else if (line.startsWith('Binary files ')) file.binary = true;
			else if (line.startsWith('+++ ') && !line.endsWith('/dev/null')) file.path = stripPrefix(line.slice(4));
			continue;
		}

		if (line.startsWith('+')) {
			hunk.lines.push({ type: 'add', oldNo: null, newNo, text: line.slice(1) });
			newNo += 1;
			file.added += 1;
		} else if (line.startsWith('-')) {
			hunk.lines.push({ type: 'del', oldNo, newNo: null, text: line.slice(1) });
			oldNo += 1;
			file.removed += 1;
		} else if (line.startsWith(' ')) {
			hunk.lines.push({ type: 'ctx', oldNo, newNo, text: line.slice(1) });
			oldNo += 1;
			newNo += 1;
		}
	}
	return files;
}
