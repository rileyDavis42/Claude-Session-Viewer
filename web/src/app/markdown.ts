// A markdown subset (headings, fences, nested lists, tables, quotes, rules, paragraphs, `code`, **bold**, *em*,
// links) parsed to plain data. Templates render it with @for, so no HTML string is ever built and nothing needs sanitising.

export interface Inline {
	kind: 'text' | 'code' | 'bold' | 'em' | 'link';
	text: string;
	/** Set on a link. Only http(s) targets become links; anything else stays text. */
	href?: string;
	/** Code that was wrapped in bold, as in **`slug`**. */
	strong?: boolean;
}

export interface ListItem {
	inline: Inline[];
	depth: number;
}

export type MdBlock =
	| { kind: 'heading'; level: number; inline: Inline[] }
	| { kind: 'paragraph'; inline: Inline[] }
	| { kind: 'quote'; inline: Inline[] }
	| { kind: 'code'; text: string }
	| { kind: 'rule' }
	| { kind: 'list'; ordered: boolean; items: ListItem[] }
	| { kind: 'table'; header: Inline[][]; rows: Inline[][][] };

const INLINE =
	/`([^`\n]+)`|!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?])|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])/g;
const WHOLLY_CODE = /^`([^`]+)`$/;

export function parseInline(source: string): Inline[] {
	const out: Inline[] = [];
	let last = 0;
	for (const match of source.matchAll(INLINE)) {
		if (match.index > last) out.push({ kind: 'text', text: source.slice(last, match.index) });
		const [, code, linkText, linkHref, bareUrl, bold, em] = match;
		if (code !== undefined) out.push({ kind: 'code', text: code });
		else if (linkText !== undefined && linkHref !== undefined) out.push({ kind: 'link', text: linkText, href: linkHref });
		else if (bareUrl !== undefined) out.push({ kind: 'link', text: bareUrl, href: bareUrl });
		else if (bold !== undefined) {
			const boldCode = WHOLLY_CODE.exec(bold)?.[1];
			out.push(boldCode === undefined ? { kind: 'bold', text: bold } : { kind: 'code', text: boldCode, strong: true });
		} else out.push({ kind: 'em', text: em ?? '' });
		last = match.index + match[0].length;
	}
	if (last < source.length) out.push({ kind: 'text', text: source.slice(last) });
	return out;
}

const FENCE = /^\s*```/;
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const MAX_LIST_DEPTH = 3;

function splitRow(line: string): string[] {
	const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
	return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function listDepth(indent: string): number {
	return Math.min(MAX_LIST_DEPTH, Math.floor(indent.replace(/\t/g, '  ').length / 2));
}

export function parseMarkdown(source: string): MdBlock[] {
	const blocks: MdBlock[] = [];
	const lines = source.replace(/\r\n?/g, '\n').split('\n');
	let paragraph: string[] = [];
	const flush = (): void => {
		if (paragraph.length > 0) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) });
		paragraph = [];
	};

	// YAML frontmatter (skill and agent files) reads as a rule and a run-on paragraph, so it is shown as code.
	const frontmatterEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
	if (frontmatterEnd > 0) blocks.push({ kind: 'code', text: lines.slice(1, frontmatterEnd).join('\n') });

	for (let index = frontmatterEnd + 1; index < lines.length; index++) {
		const line = lines[index] ?? '';
		if (FENCE.test(line)) {
			flush();
			const body: string[] = [];
			index++;
			while (index < lines.length && !FENCE.test(lines[index] ?? '')) body.push(lines[index++] ?? '');
			blocks.push({ kind: 'code', text: body.join('\n') });
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(line);
		if (heading) {
			flush();
			blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, inline: parseInline(heading[2] ?? '') });
			continue;
		}
		// A "Title: a | b" line above a bare --- rule is not a table, so the column counts must agree.
		const divider = lines[index + 1] ?? '';
		if (line.includes('|') && TABLE_DIVIDER.test(divider) && splitRow(line).length === splitRow(divider).length) {
			flush();
			const header = splitRow(line).map(parseInline);
			const rows: Inline[][][] = [];
			index += 2;
			while (index < lines.length && (lines[index] ?? '').includes('|')) {
				rows.push(splitRow(lines[index] ?? '').map(parseInline));
				index++;
			}
			index--;
			blocks.push({ kind: 'table', header, rows });
			continue;
		}
		if (RULE.test(line)) {
			flush();
			blocks.push({ kind: 'rule' });
			continue;
		}
		if (QUOTE.test(line)) {
			flush();
			const quoted: string[] = [];
			while (index < lines.length && QUOTE.test(lines[index] ?? '')) {
				quoted.push((lines[index] ?? '').replace(QUOTE, '').trim());
				index++;
			}
			index--;
			blocks.push({ kind: 'quote', inline: parseInline(quoted.join(' ')) });
			continue;
		}
		if (BULLET.test(line)) {
			flush();
			const ordered = /^\s*\d/.test(line);
			const raw: { text: string; depth: number }[] = [];
			while (index < lines.length) {
				const current = lines[index] ?? '';
				const bullet = BULLET.exec(current);
				const lastItem = raw.at(-1);
				if (bullet) raw.push({ text: current.replace(BULLET, ''), depth: listDepth(bullet[1] ?? '') });
				// An indented line under an item continues that item rather than ending the list.
				else if (lastItem && /^\s+\S/.test(current) && !FENCE.test(current)) lastItem.text += ` ${current.trim()}`;
				else break;
				index++;
			}
			index--;
			blocks.push({ kind: 'list', ordered, items: raw.map((item) => ({ inline: parseInline(item.text), depth: item.depth })) });
			continue;
		}
		if (line.trim() === '') flush();
		else paragraph.push(line.trim());
	}
	flush();
	return blocks;
}
