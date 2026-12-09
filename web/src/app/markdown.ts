// A tiny markdown subset (headings, fences, lists, paragraphs, `code`, **bold**, *em*) parsed to plain data.
// Templates render it with @for, so no HTML string is ever built and nothing needs sanitising.

export interface Inline {
	kind: 'text' | 'code' | 'bold' | 'em';
	text: string;
}

export type MdBlock =
	| { kind: 'heading'; level: number; inline: Inline[] }
	| { kind: 'paragraph'; inline: Inline[] }
	| { kind: 'code'; text: string }
	| { kind: 'list'; ordered: boolean; items: Inline[][] };

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])/g;

export function parseInline(source: string): Inline[] {
	const out: Inline[] = [];
	let last = 0;
	for (const match of source.matchAll(INLINE)) {
		if (match.index > last) out.push({ kind: 'text', text: source.slice(last, match.index) });
		if (match[1] !== undefined) out.push({ kind: 'code', text: match[1] });
		else if (match[2] !== undefined) out.push({ kind: 'bold', text: match[2] });
		else out.push({ kind: 'em', text: match[3] ?? '' });
		last = match.index + match[0].length;
	}
	if (last < source.length) out.push({ kind: 'text', text: source.slice(last) });
	return out;
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;

export function parseMarkdown(source: string): MdBlock[] {
	const blocks: MdBlock[] = [];
	const lines = source.replace(/\r\n?/g, '\n').split('\n');
	let paragraph: string[] = [];
	const flush = (): void => {
		if (paragraph.length > 0) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) });
		paragraph = [];
	};

	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] ?? '';
		if (/^\s*```/.test(line)) {
			flush();
			const body: string[] = [];
			index++;
			while (index < lines.length && !/^\s*```/.test(lines[index] ?? '')) body.push(lines[index++] ?? '');
			blocks.push({ kind: 'code', text: body.join('\n') });
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(line);
		if (heading) {
			flush();
			blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, inline: parseInline(heading[2] ?? '') });
			continue;
		}
		if (BULLET.test(line)) {
			flush();
			const ordered = /^\s*\d/.test(line);
			const items: Inline[][] = [];
			while (index < lines.length && BULLET.test(lines[index] ?? '')) {
				items.push(parseInline((lines[index] ?? '').replace(BULLET, '')));
				index++;
			}
			index--;
			blocks.push({ kind: 'list', ordered, items });
			continue;
		}
		if (line.trim() === '') flush();
		else paragraph.push(line.trim());
	}
	flush();
	return blocks;
}
