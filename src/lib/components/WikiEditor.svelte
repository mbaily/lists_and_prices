<script lang="ts">
	import { tick, untrack } from 'svelte';
	import WikiBlocks from './WikiBlocks.svelte';
	import { auth } from '$lib/auth.svelte';
	import { draftOffset, textareaEdit } from '$lib/wiki/blocks';
	import type { SelectionRange } from '$lib/wiki/inline';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { renderDokuWiki, slugifyWikiPage, toggleWikiTask } from '$lib/wiki/dokuwiki';
	import { readWikiPage, readWikiPages } from '$lib/wiki/data';
	import { handleWikiEditorKeydown } from '$lib/wiki/editorKeyHandler';
	import {
		buildWikiLinkCandidates,
		buildItemLinkCandidates,
		buildListLinkCandidates,
		filterLinkCandidates,
		type WikiLinkCandidate,
		type ItemLinkCandidate,
		type ListLinkCandidate
	} from '$lib/wiki/linkSearch';
	import { readFolders, readLists, readListFolders, readAllItems } from '$lib/data';
	import { watchVisualViewport, resetViewportScroll } from '$lib/visualViewport';
	import { docState, getDoc } from '$lib/yjsStore.svelte';

	let {
		pageId,
		initialTitle = '',
		initialContent = '',
		sectionTitle = undefined,
		readOnly = false,
		onSave,
		onClose
	}: {
		pageId: string;
		initialTitle?: string;
		initialContent?: string;
		sectionTitle?: string;
		readOnly?: boolean;
		onSave: (data: { id: string; title: string; content: string; summary: string; isMinor: boolean }) => void;
		onClose: () => void;
	} = $props();

	// The parent props follow remote changes. Freeze the baseline for this draft.
	const baseline = untrack(() => ({
		id: pageId, title: initialTitle || pageId, content: initialContent,
		page: readWikiPage(getDoc(), pageId), doc: getDoc(), section: sectionTitle
	}));
	const modeKey = 'pnl_wiki_editor:' + auth.username;
	function rememberedMode() {
		try { return !readOnly && localStorage.getItem(modeKey) === 'blocks'; }
		catch { return false; }
	}
	let structured = $state(rememberedMode());
	let blockEditor = $state<WikiBlocks>();
	let title = $state(baseline.title);
	let content = $state(baseline.content);
	let editSummary = $state(baseline.section ? `Edit section: ${baseline.section}` : '');
	let conflict = $state(false);
	let latest = $state('');
	let cursor = $state<SelectionRange>({ start: 0, end: 0 });
	type Snapshot = { content: string; cursor: SelectionRange };
	let undo = $state.raw<Snapshot[]>([]);
	let redo = $state.raw<Snapshot[]>([]);
	let typingUntil = 0;
	let nextPosition = -1;
	let sourceScroll = 0;
	let previewScroll = 0;
	let previewEl = $state<HTMLDivElement>();
	let isMinor = $state(false);
	let isPreview = $state(false);
	let showConfirmCancel = $state(false);
	let showLinkModal = $state(false);
	let linkTab = $state<'wiki' | 'item' | 'list' | 'external'>('wiki');
	let linkSearch = $state('');
	let selectedLinkIndex = $state(0);
	let linkSearchInputEl = $state<HTMLInputElement | null>(null);
	let linkListEl = $state<HTMLDivElement | null>(null);

	let viewportHeight = $state('100%');
	let textareaEl = $state<HTMLTextAreaElement>();
	let isTextareaFocused = $state(false);

	const isDirty = $derived(content !== baseline.content || title !== baseline.title);

	// Responsive visual viewport for mobile keyboards (pinned at top: 0)
	$effect(() => watchVisualViewport((height) => (viewportHeight = height)));

	function releaseFocusAndScroll() {
		if (typeof document !== 'undefined') {
			const active = document.activeElement;
			if (active instanceof HTMLElement) active.blur();
		}
		resetViewportScroll();
	}

	function snapshot(): Snapshot {
		return { content, cursor: { ...cursor } };
	}

	function change(text: string, start: number, end = start, typing = false) {
		if (readOnly) return;
		const now = Date.now();
		if (text !== content) {
			if (!typing || now > typingUntil || cursor.start !== nextPosition || cursor.start !== cursor.end) {
				undo = [...undo.slice(-99), snapshot()];
			}
			redo = [];
			content = text;
		}
		typingUntil = typing ? now + 900 : 0;
		nextPosition = end;
		cursor = { start, end };
	}

	function plainChange(value: string, start: number, end = start, typing = false) {
		const raw = textareaEdit(content, value);
		change(raw, draftOffset(raw, start), draftOffset(raw, end), typing);
	}

	function rememberPlain() {
		if (!textareaEl) return;
		cursor = { start: draftOffset(content, textareaEl.selectionStart), end: draftOffset(content, textareaEl.selectionEnd) };
		sourceScroll = textareaEl.scrollTop;
	}

	async function restoreCursor() {
		await tick();
		if (isPreview) return;
		if (structured) return blockEditor?.restore();
		if (!textareaEl) return;
		textareaEl.focus({ preventScroll: true });
		const pos = (at: number) => content.slice(0, at).replace(/\r\n/g, '\n').length;
		textareaEl.setSelectionRange(pos(cursor.start), pos(cursor.end));
		textareaEl.scrollTop = sourceScroll;
	}

	function historyStep(forward: boolean) {
		const target = (forward ? redo : undo).at(-1);
		if (!target || readOnly) return;
		if (forward) { undo = [...undo, snapshot()]; redo = redo.slice(0, -1); }
		else { redo = [...redo, snapshot()]; undo = undo.slice(0, -1); }
		content = target.content;
		cursor = target.cursor;
		typingUntil = 0;
		void restoreCursor();
	}

	function keyboardHistory(e: KeyboardEvent) {
		if (showLinkModal || showConfirmCancel || conflict || !(e.ctrlKey || e.metaKey)) return;
		if (!(e.target instanceof HTMLElement) || (e.target !== textareaEl && !e.target.closest('[data-field]'))) return;
		const key = e.key.toLowerCase();
		if (key !== 'z' && key !== 'y') return;
		e.preventDefault();
		historyStep(key === 'y' || e.shiftKey);
	}

	function switchMode(blocks: boolean) {
		if (structured === blocks && !isPreview) return;
		isPreview = false;
		structured = blocks;
		typingUntil = 0;
		try { localStorage.setItem(modeKey, blocks ? 'blocks' : 'plain'); } catch { /* Optional preference. */ }
		void restoreCursor();
	}

	async function togglePreview() {
		if (previewEl) previewScroll = previewEl.scrollTop;
		isPreview = !isPreview;
		await tick();
		if (previewEl) previewEl.scrollTop = previewScroll;
		else void restoreCursor();
	}

	function wrapSelection(before: string, after: string, placeholder = 'text') {
		if (!textareaEl) return;
		const start = textareaEl.selectionStart;
		const end = textareaEl.selectionEnd;
		const selectedText = textareaEl.value.slice(start, end);
		const replacement = selectedText ? `${before}${selectedText}${after}` : `${before}${placeholder}${after}`;
		
		plainChange(textareaEl.value.slice(0, start) + replacement + textareaEl.value.slice(end), start + replacement.length);

		// Restore focus and selection
		requestAnimationFrame(() => {
			if (!textareaEl) return;
			textareaEl.focus({ preventScroll: true });
			const newCursorPos = selectedText ? start + replacement.length : start + before.length + placeholder.length;
			textareaEl.setSelectionRange(
				selectedText ? start + replacement.length : start + before.length,
				newCursorPos
			);
		});
	}

	function insertPrefix(prefix: string) {
		if (!textareaEl) return;
		const start = textareaEl.selectionStart;
		const end = textareaEl.selectionEnd;
		
		// Find start of line
		const lineStart = textareaEl.value.lastIndexOf('\n', start - 1) + 1;
		plainChange(textareaEl.value.slice(0, lineStart) + prefix + textareaEl.value.slice(lineStart), start + prefix.length, end + prefix.length);

		requestAnimationFrame(() => {
			if (!textareaEl) return;
			textareaEl.focus({ preventScroll: true });
			const newPos = start + prefix.length;
			textareaEl.setSelectionRange(newPos, end + prefix.length);
		});
	}

	function insertSnippet(snippet: string) {
		if (structured) { blockEditor?.insert(snippet); return; }
		if (!textareaEl) return;
		const start = textareaEl.selectionStart;
		const end = textareaEl.selectionEnd;
		plainChange(textareaEl.value.slice(0, start) + snippet + textareaEl.value.slice(end), start + snippet.length);
		
		requestAnimationFrame(() => {
			if (!textareaEl) return;
			textareaEl.focus({ preventScroll: true });
			const pos = start + snippet.length;
			textareaEl.setSelectionRange(pos, pos);
		});
	}

	function handleSave() {
		if (readOnly) return;
		const page = readWikiPage(getDoc(), baseline.id);
		if (getDoc() !== baseline.doc || baseline.id !== pageId || page?.updatedAt !== baseline.page?.updatedAt ||
			page?.content !== baseline.page?.content || page?.title !== baseline.page?.title) {
			latest = page ? page.title + '\n\n' + page.content : 'The page was removed.';
			conflict = true;
			return;
		}
		releaseFocusAndScroll();
		onSave({
			id: pageId,
			title: title.trim() || pageId,
			content,
			summary: editSummary.trim(),
			isMinor
		});
	}

	function handlePreviewClick(e: MouseEvent) {
		if (readOnly) return;
		const checkbox = (e.target as HTMLElement).closest<HTMLInputElement>('input.wiki-checkbox');
		if (!checkbox) return;
		e.preventDefault();

		const lineAttr = checkbox.getAttribute('data-line');
		if (!lineAttr) return;
		const lineIdx = parseInt(lineAttr, 10);
		if (isNaN(lineIdx)) return;

		const newContent = toggleWikiTask(content, lineIdx, e.shiftKey);
		if (newContent !== null) {
			change(newContent, cursor.start, cursor.end);
		}
	}

	function applyReplaceAction(
		start: number,
		end: number,
		replacement: string,
		selStart: number,
		selEnd: number
	) {
		if (!textareaEl) return;
		const el = textareaEl;
		const scroll = el.scrollHeight;
		const oldScrollTop = el.scrollTop;

		el.focus({ preventScroll: true });
		el.setSelectionRange(start, end);

		el.setRangeText(replacement, start, end, 'end');
		plainChange(el.value, selStart, selEnd);

		el.setSelectionRange(selStart, selEnd);
		const scrollDiff = el.scrollHeight - scroll;
		if (scrollDiff > 0) {
			el.scrollTop = oldScrollTop + scrollDiff;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (readOnly || !textareaEl) return;
		const action = handleWikiEditorKeydown(
			textareaEl.value,
			textareaEl.selectionStart,
			textareaEl.selectionEnd,
			e
		);
		if (!action) return;

		e.preventDefault();
		if (action.type === 'save') {
			handleSave();
		} else if (action.type === 'format') {
			if (action.format === 'bold') wrapSelection('**', '**', 'bold text');
			else if (action.format === 'italic') wrapSelection('//', '//', 'italic text');
			else if (action.format === 'underline') wrapSelection('__', '__', 'underlined text');
			else if (action.format === 'link') {
				openLinkModal();
			}
		} else if (action.type === 'replace') {
			applyReplaceAction(
				action.start,
				action.end,
				action.replacement,
				action.selectionStart,
				action.selectionEnd
			);
		}
	}

	function requestCancel() {
		if (!readOnly && isDirty) {
			showConfirmCancel = true;
			return;
		}
		releaseFocusAndScroll();
		onClose();
	}

	function openLinkModal() {
		showLinkModal = true;
		linkSearch = '';
		selectedLinkIndex = 0;
	}

	function closeLinkModal() {
		showLinkModal = false;
		void restoreCursor();
	}

	$effect(() => {
		if (!showLinkModal) return;
		void linkTab;
		requestAnimationFrame(() => linkSearchInputEl?.focus({ preventScroll: true }));
	});

	$effect(() => {
		void linkSearch;
		void linkTab;
		void showLinkModal;
		selectedLinkIndex = 0;
	});

	// Entities for Link modal
	const linkSearchData = $derived.by(() => {
		if (!showLinkModal) return null;
		void docState.version;
		try {
			return {
				pages: readWikiPages(getDoc()),
				folders: readFolders(),
				lists: readLists(),
				listFolders: readListFolders(),
				items: readAllItems(),
				currentPageId: pageId
			};
		} catch {
			return null;
		}
	});

	const allWikiCandidates = $derived(linkSearchData ? buildWikiLinkCandidates(linkSearchData) : []);
	const allItemCandidates = $derived(linkSearchData ? buildItemLinkCandidates(linkSearchData) : []);
	const allListCandidates = $derived(linkSearchData ? buildListLinkCandidates(linkSearchData) : []);

	const filteredWikiResults = $derived(filterLinkCandidates(allWikiCandidates, linkSearch, 60));
	const filteredItemResults = $derived(filterLinkCandidates(allItemCandidates, linkSearch, 60));
	const filteredListResults = $derived(filterLinkCandidates(allListCandidates, linkSearch, 60));

	const hasExactWikiMatch = $derived.by(() => {
		const q = linkSearch.trim().toLowerCase();
		if (!q) return true;
		return allWikiCandidates.some((c) => c.title.toLowerCase() === q || c.id.toLowerCase() === q);
	});

	function activeResultCount(): number {
		if (linkTab === 'wiki') return filteredWikiResults.items.length;
		if (linkTab === 'item') return filteredItemResults.items.length;
		if (linkTab === 'list') return filteredListResults.items.length;
		return 0;
	}

	function scrollSelectedLinkIntoView(index: number) {
		requestAnimationFrame(() => {
			const el = linkListEl?.querySelector<HTMLElement>(`[data-link-index="${index}"]`);
			el?.scrollIntoView({ block: 'nearest' });
		});
	}

	function insertWikiCandidate(candidate: WikiLinkCandidate) {
		const text = candidate.linkLabel
			? `[[${candidate.linkTarget}|${candidate.linkLabel}]]`
			: `[[${candidate.linkTarget}]]`;
		insertSnippet(text);
		showLinkModal = false;
	}

	function insertEntityCandidate(type: 'item' | 'list', candidate: ItemLinkCandidate | ListLinkCandidate) {
		const text = `[[${type}:${candidate.id}|${candidate.linkLabel || candidate.id}]]`;
		insertSnippet(text);
		showLinkModal = false;
	}

	function insertCustomLink() {
		const raw = linkSearch.trim();
		if (!raw) return;
		if (linkTab === 'external') {
			const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
			insertSnippet(`[[${url}|${raw}]]`);
		} else if (linkTab === 'wiki') {
			const target = raw.startsWith('.') || raw.startsWith(':') ? raw : slugifyWikiPage(raw);
			insertSnippet(`[[${target}|${raw}]]`);
		} else {
			return;
		}
		showLinkModal = false;
		linkSearch = '';
	}

	function handleLinkSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeLinkModal();
			return;
		}
		if (linkTab === 'external') {
			if (e.key === 'Enter') {
				e.preventDefault();
				insertCustomLink();
			}
			return;
		}
		const count = activeResultCount();
		if (e.key === 'ArrowDown' && count > 0) {
			e.preventDefault();
			selectedLinkIndex = (selectedLinkIndex + 1) % count;
			scrollSelectedLinkIntoView(selectedLinkIndex);
		} else if (e.key === 'ArrowUp' && count > 0) {
			e.preventDefault();
			selectedLinkIndex = (selectedLinkIndex - 1 + count) % count;
			scrollSelectedLinkIntoView(selectedLinkIndex);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (linkTab === 'wiki') {
				const selected = filteredWikiResults.items[selectedLinkIndex];
				if (selected) insertWikiCandidate(selected);
				else if (linkSearch.trim()) insertCustomLink();
			} else if (linkTab === 'item') {
				const selected = filteredItemResults.items[selectedLinkIndex];
				if (selected) insertEntityCandidate('item', selected);
			} else if (linkTab === 'list') {
				const selected = filteredListResults.items[selectedLinkIndex];
				if (selected) insertEntityCandidate('list', selected);
			}
		}
	}
</script>

<svelte:window onkeydown={keyboardHistory} />

<div class="fullscreen-editor-overlay">
	<div class="visual-viewport-container" style="height: {viewportHeight};">
		<!-- Header -->
		<div class="editor-header">
			<div class="editor-toolbar">
				<button
					type="button"
					class="hdr-btn cancel-btn"
					onclick={requestCancel}
					title="Cancel"
					aria-label="Cancel"
				>
					✕
				</button>
				<button
					type="button"
					class="hdr-btn preview-btn"
					class:active={isPreview}
					onclick={togglePreview}
					title={isPreview ? 'Back to Editor' : 'Preview'}
					aria-label={isPreview ? 'Back to Editor' : 'Preview'}
				>
					{isPreview ? '✏️' : '👁️'}
				</button>
				{#if !readOnly}
					<button
						type="button"
						class="hdr-btn save-btn"
						onclick={handleSave}
						title="Save"
						aria-label="Save"
					>
						💾
					</button>
				{/if}
			</div>

			<div class="editor-title-wrap">
				{#if sectionTitle}
					<div class="section-edit-badge" title="Editing section: {sectionTitle}">
						<span class="section-icon">✏️</span>
						<span>Editing Section: <strong>{sectionTitle}</strong></span>
					</div>
				{:else}
					<input
						type="text"
						class="title-input"
						bind:value={title}
						placeholder="Page Title"
						disabled={readOnly}
					/>
				{/if}
				<span class="page-badge" title="Slug: {pageId}">wiki:{pageId}</span>
			</div>
		</div>

		{#if !readOnly}
			<div class="modes">
				<button aria-pressed={!structured} onclick={() => switchMode(false)}>Plain text</button>
				<button aria-pressed={structured} onclick={() => switchMode(true)}>Blocks</button>
				<span></span>
				<button aria-label="Undo draft change" disabled={!undo.length} onclick={() => historyStep(false)}>↶</button>
				<button aria-label="Redo draft change" disabled={!redo.length} onclick={() => historyStep(true)}>↷</button>
			</div>
		{/if}

		{#if !isPreview && !readOnly && !structured}
			<div class="wiki-toolbar" role="toolbar" aria-label="DokuWiki formatting toolbar">
				<div class="btn-group">
					<button type="button" class="tb-btn" onclick={() => wrapSelection('**', '**', 'bold text')} title="Bold (**text**)"><strong>B</strong></button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('//', '//', 'italic text')} title="Italic (//text//)"><em>I</em></button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('__', '__', 'underlined text')} title="Underline (__text__)"><u>U</u></button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('<del>', '</del>', 'strike text')} title="Strikethrough (<del>text</del>)"><s>S</s></button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection("''", "''", 'code')} title="Monospace (''code'')"><code>''</code></button>
				</div>
				<div class="toolbar-divider"></div>
				<div class="btn-group">
					<button type="button" class="tb-btn" onclick={() => wrapSelection('====== ', ' ======', 'Document Title')} title="Heading 1 (====== H1 ======)">H1</button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('===== ', ' =====', 'Section Heading')} title="Heading 2 (===== H2 =====)">H2</button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('==== ', ' ====', 'Subsection Heading')} title="Heading 3 (==== H3 ====)">H3</button>
				</div>
				<div class="toolbar-divider"></div>
				<div class="btn-group">
					<button type="button" class="tb-btn" onclick={() => insertPrefix('  * ')} title="Unordered list (  * item)" aria-label="Unordered list">•</button>
					<button type="button" class="tb-btn" onclick={() => insertPrefix('  - ')} title="Ordered list (  - item)" aria-label="Ordered list">1.</button>
					<button type="button" class="tb-btn" onclick={() => insertPrefix('  [ ] ')} title="Task checkbox list (  [ ] item)" aria-label="Task checkbox list">☑</button>
					<button type="button" class="tb-btn" onclick={() => insertSnippet('\n^ Header 1 ^ Header 2 ^\n| Row 1 Col 1 | Row 1 Col 2 |\n')} title="Table template" aria-label="Table template">⊞</button>
					<button type="button" class="tb-btn" onclick={() => insertSnippet('\n----\n')} title="Horizontal rule (----)" aria-label="Horizontal rule">—</button>
					<button type="button" class="tb-btn" onclick={() => wrapSelection('<code>\n', '\n</code>', 'code block')} title="Code block (&lt;code&gt;...&lt;/code&gt;)" aria-label="Code block">&lt;/&gt;</button>
				</div>
				<div class="toolbar-divider"></div>
				<div class="btn-group">
					<button type="button" class="tb-btn tb-btn-link" onclick={openLinkModal} aria-label="Insert link" title="Insert link to Wiki page, Todo, Subnote or List">
						🔗
					</button>
				</div>
			</div>
		{/if}

		<!-- Editor / Preview Area -->
		<div class="editor-body">
			{#if isPreview}
				<div class="preview-scroll" bind:this={previewEl} onclick={handlePreviewClick}>
					<div class="preview-card wiki-rendered">
						<h1 class="wiki-heading">{title || pageId}</h1>
						{@html renderDokuWiki(content, { currentSlug: pageId, disableCheckboxes: readOnly })}
					</div>
				</div>
			{:else if structured && !readOnly}
				<WikiBlocks bind:this={blockEditor} {content} bind:cursor {change} openLink={openLinkModal}
					save={handleSave} focusChanged={value => isTextareaFocused = value} />
			{:else}
				<textarea
					bind:this={textareaEl}
					class="monospace-textarea"
					value={content.replace(/\r\n/g, '\n')}
					aria-label="Wiki source"
					oninput={e => plainChange(e.currentTarget.value, e.currentTarget.selectionStart, e.currentTarget.selectionEnd, true)}
					onselect={() => { if (document.activeElement === textareaEl) rememberPlain(); }}
					onkeyup={rememberPlain}
					onpointerup={rememberPlain}
					placeholder="Enter DokuWiki markup here...&#10;&#10;====== Page Title ======&#10;Write text with **bold**, //italic//, [[links]], etc."
					disabled={readOnly}
					spellcheck="false"
					onfocus={() => (isTextareaFocused = true)}
					onblur={() => { rememberPlain(); isTextareaFocused = false; }}
					onkeydown={handleKeydown}
				></textarea>
			{/if}
		</div>

		<!-- Bottom Bar: Edit summary & Minor changes -->
		{#if !readOnly}
			<div class="editor-footer" class:typing-mode={isTextareaFocused}>
				<div class="footer-left">
					<input
						type="text"
						class="summary-input"
						bind:value={editSummary}
						placeholder="Edit summary (briefly describe your changes)"
					/>
				</div>
				<div class="footer-right">
					<label class="minor-label">
						<input type="checkbox" bind:checked={isMinor} />
						<span>Minor changes</span>
					</label>
				</div>
			</div>
		{/if}
	</div>

	{#if conflict}
		<div class="modal-backdrop">
			<div class="link-modal conflict" role="dialog" aria-modal="true" aria-label="Page changed">
				<strong>This page changed while you were editing.</strong>
				<p>Save paused to protect both versions. Copy your draft before closing and reopening the page.</p>
				<label>Your draft<textarea readonly value={content} onfocus={e => e.currentTarget.select()}></textarea></label>
				<label>Latest page<textarea readonly value={latest}></textarea></label>
				<button onclick={async () => {
					try { await navigator.clipboard.writeText(content); }
					catch { window.prompt('Copy your draft', content); }
				}}>Copy draft</button>
				<button onclick={() => conflict = false}>Keep editing</button>
			</div>
		</div>
	{/if}

	<!-- Unsaved changes confirmation dialog -->
	{#if showConfirmCancel}
		<ConfirmDialog
			message="You have unsaved changes. Are you sure you want to discard them?"
			confirmLabel="Discard Changes"
			cancelLabel="Keep Editing"
			isDanger={true}
			onConfirm={() => {
				showConfirmCancel = false;
				releaseFocusAndScroll();
				onClose();
			}}
			onCancel={() => (showConfirmCancel = false)}
		/>
	{/if}

	<!-- Insert Link Modal -->
	{#if showLinkModal}
		<div
			class="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Insert Link"
			tabindex="-1"
			onclick={(e) => { if (e.target === e.currentTarget) closeLinkModal(); }}
			onkeydown={(e) => { if (e.key === 'Escape') closeLinkModal(); }}
		>
			<div class="link-modal">
				<div class="modal-header">
					<h3>Insert Link</h3>
					<button type="button" class="modal-close-btn" onclick={closeLinkModal} aria-label="Close">✕</button>
				</div>
				<div class="modal-tabs" role="tablist">
					<button type="button" role="tab" aria-selected={linkTab === 'wiki'} class="tab-btn" class:active={linkTab === 'wiki'} onclick={() => (linkTab = 'wiki')}>📖 Wiki</button>
					<button type="button" role="tab" aria-selected={linkTab === 'item'} class="tab-btn" class:active={linkTab === 'item'} onclick={() => (linkTab = 'item')}>☑️ Todo / Note</button>
					<button type="button" role="tab" aria-selected={linkTab === 'list'} class="tab-btn" class:active={linkTab === 'list'} onclick={() => (linkTab = 'list')}>📋 List</button>
					<button type="button" role="tab" aria-selected={linkTab === 'external'} class="tab-btn" class:active={linkTab === 'external'} onclick={() => (linkTab = 'external')}>🌐 URL</button>
				</div>
				<div class="modal-search">
					<div class="modal-search-wrap">
						<input
							bind:this={linkSearchInputEl}
							type="text"
							class="modal-search-input"
							placeholder={
								linkTab === 'external'
									? 'Enter URL (https://…)'
									: linkTab === 'wiki'
										? 'Search wiki pages, folders, or type new page…'
										: linkTab === 'item'
											? 'Search todos, notes, lists, or folders…'
											: 'Search lists or folders…'
							}
							bind:value={linkSearch}
							onkeydown={handleLinkSearchKeydown}
						/>
						{#if linkSearch}
							<button
								type="button"
								class="modal-clear-btn"
								onclick={() => { linkSearch = ''; linkSearchInputEl?.focus({ preventScroll: true }); }}
								aria-label="Clear search"
							>✕</button>
						{/if}
					</div>
					{#if linkTab === 'external'}
						<button type="button" class="modal-insert-btn" disabled={!linkSearch.trim()} onclick={insertCustomLink}>Insert</button>
					{/if}
				</div>
				{#if linkTab !== 'external'}
					<div class="modal-list" bind:this={linkListEl}>
						{#if linkTab === 'wiki'}
							{#each filteredWikiResults.items as candidate, index (candidate.id)}
								<button
									type="button"
									class="modal-item"
									class:selected={index === selectedLinkIndex}
									class:muted={candidate.archived}
									data-link-index={index}
									title={candidate.fullContext ? `${candidate.title} — ${candidate.fullContext}` : candidate.title}
									onmouseenter={() => (selectedLinkIndex = index)}
									onclick={() => insertWikiCandidate(candidate)}
								>
									<span class="m-icon" aria-hidden="true">📖</span>
									<span class="m-body">
										<span class="m-title-row">
											<span class="m-title">{candidate.title}</span>
											{#if candidate.archived}<span class="m-badge">archived</span>{/if}
										</span>
										{#if candidate.context}
											<span class="m-sub">{candidate.context}</span>
										{/if}
									</span>
								</button>
							{/each}
							{#if filteredWikiResults.total === 0}
								<div class="modal-empty">
									{linkSearch.trim() ? `No existing wiki pages match "${linkSearch.trim()}".` : 'No other wiki pages yet.'}
								</div>
							{:else if filteredWikiResults.total > filteredWikiResults.items.length}
								<div class="modal-more">
									Showing {filteredWikiResults.items.length} of {filteredWikiResults.total} — type to narrow down
								</div>
							{/if}
							{#if linkSearch.trim() && !hasExactWikiMatch}
								<button type="button" class="modal-item modal-create-item" onclick={insertCustomLink}>
									<span class="m-icon" aria-hidden="true">➕</span>
									<span class="m-body">
										<span class="m-title">Link new wiki page "{linkSearch.trim()}"</span>
										<span class="m-sub">Creates a link to a page you can fill in later</span>
									</span>
								</button>
							{/if}
						{:else if linkTab === 'item'}
							{#each filteredItemResults.items as candidate, index (candidate.id)}
								<button
									type="button"
									class="modal-item"
									class:selected={index === selectedLinkIndex}
									class:muted={candidate.done || candidate.archived}
									data-link-index={index}
									title={candidate.fullContext ? `${candidate.title} — ${candidate.fullContext}` : candidate.title}
									onmouseenter={() => (selectedLinkIndex = index)}
									onclick={() => insertEntityCandidate('item', candidate)}
								>
									<span class="m-icon" aria-hidden="true">{candidate.isNote ? '📝' : '☑️'}</span>
									<span class="m-body">
										<span class="m-title-row">
											<span class="m-title" class:done={candidate.done}>{candidate.title}</span>
											{#if candidate.archived}<span class="m-badge">archived</span>{:else if candidate.done}<span class="m-badge">done</span>{/if}
										</span>
										{#if candidate.context}
											<span class="m-sub">{candidate.context}</span>
										{/if}
									</span>
								</button>
							{/each}
							{#if filteredItemResults.total === 0}
								<div class="modal-empty">
									{linkSearch.trim() ? `No todos or notes match "${linkSearch.trim()}".` : 'No todos or notes found.'}
								</div>
							{:else if filteredItemResults.total > filteredItemResults.items.length}
								<div class="modal-more">
									Showing {filteredItemResults.items.length} of {filteredItemResults.total} — type to narrow down
								</div>
							{/if}
						{:else if linkTab === 'list'}
							{#each filteredListResults.items as candidate, index (candidate.id)}
								<button
									type="button"
									class="modal-item"
									class:selected={index === selectedLinkIndex}
									class:muted={candidate.done || candidate.archived}
									data-link-index={index}
									title={candidate.fullContext ? `${candidate.title} — ${candidate.fullContext}` : candidate.title}
									onmouseenter={() => (selectedLinkIndex = index)}
									onclick={() => insertEntityCandidate('list', candidate)}
								>
									<span class="m-icon" aria-hidden="true">📋</span>
									<span class="m-body">
										<span class="m-title-row">
											<span class="m-title" class:done={candidate.done}>{candidate.title}</span>
											{#if candidate.archived}<span class="m-badge">archived</span>{:else if candidate.done}<span class="m-badge">done</span>{/if}
										</span>
										{#if candidate.context}
											<span class="m-sub">{candidate.context}</span>
										{/if}
									</span>
								</button>
							{/each}
							{#if filteredListResults.total === 0}
								<div class="modal-empty">
									{linkSearch.trim() ? `No lists match "${linkSearch.trim()}".` : 'No lists found.'}
								</div>
							{:else if filteredListResults.total > filteredListResults.items.length}
								<div class="modal-more">
									Showing {filteredListResults.items.length} of {filteredListResults.total} — type to narrow down
								</div>
							{/if}
						{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.modes { display: flex; align-items: center; gap: .2rem; flex: none; background: var(--bg2); padding: 0 .45rem; border-bottom: 1px solid var(--border); }
	.modes span { flex: 1; }
	.modes button, .conflict button { color: var(--text); background: transparent; border: none; border-radius: .5rem; padding: 0 .7rem; min-height: 44px; min-width: 44px; font-size: .95rem; cursor: pointer; }
	.modes button[aria-pressed=true], .conflict button { color: white; background: #4f46e5; }
	.modes span ~ button { font-size: 1.45rem; }
	.modes button:disabled { opacity: .4; }
	.conflict { padding: 1rem; gap: .6rem; overflow: auto; }
	.conflict textarea { width: 100%; min-height: 5rem; font-size: 1rem; }
	@media (pointer: coarse) { .editor-toolbar .hdr-btn { min-height: 44px; min-width: 44px; } }

	.fullscreen-editor-overlay {
		position: fixed;
		inset: 0;
		background: var(--bg);
		z-index: 9999;
		overscroll-behavior: none;
	}
	.visual-viewport-container {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg);
		color: var(--text);
	}
	.editor-header {
		display: flex;
		align-items: center;
		padding: 0.5rem 0.75rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		min-height: 52px;
		gap: 0.75rem;
		flex-shrink: 0;
		position: relative;
		z-index: 2;
		touch-action: manipulation;
	}
	.editor-toolbar {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-shrink: 0;
	}
	.editor-title-wrap {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: 1;
		min-width: 0;
	}
	.title-input {
		flex: 1;
		min-width: 0;
		font-size: 1.15rem;
		font-weight: 600;
		border: 1px solid transparent;
		border-radius: 6px;
		padding: 0.25rem 0.5rem;
		background: transparent;
		color: var(--text);
		outline: none;
		transition: border-color 0.15s, background-color 0.15s;
	}
	.title-input:hover {
		border-color: var(--border);
		background: var(--bg);
	}
	.title-input:focus {
		border-color: var(--accent);
		background: var(--bg);
	}
	.section-edit-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.95rem;
		padding: 0.25rem 0.6rem;
		border-radius: 6px;
		background: var(--bg2);
		border: 1px solid var(--accent);
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.section-edit-badge .section-icon {
		font-size: 1rem;
	}
	.page-badge {
		font-size: 0.8rem;
		font-family: monospace;
		padding: 0.15rem 0.4rem;
		border-radius: 4px;
		background: var(--bg3);
		color: var(--text2);
		flex-shrink: 0;
		white-space: nowrap;
	}
	.hdr-btn {
		background: none;
		border: 1px solid var(--border);
		border-radius: 6px;
		color: var(--text);
		font-size: 1.05rem;
		min-width: 32px;
		height: 32px;
		padding: 0 0.4rem;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
		transition: background 0.15s, border-color 0.15s, transform 0.1s;
	}
	.hdr-btn:hover {
		background: var(--bg3);
		border-color: var(--accent);
		transform: scale(1.05);
	}
	.hdr-btn:active {
		transform: scale(0.96);
	}
	.preview-btn.active {
		background: var(--bg3);
		border-color: var(--accent);
		color: var(--accent);
	}
	.save-btn {
		background: #6366f1;
		color: #fff;
		border-color: #6366f1;
	}
	.save-btn:hover {
		background: #4f46e5;
		border-color: #4f46e5;
	}
	@media (max-width: 640px) {
		.editor-header {
			padding: 0.35rem 0.5rem;
			gap: 0.35rem;
			min-height: 40px;
		}
		.section-edit-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.95rem;
		padding: 0.25rem 0.6rem;
		border-radius: 6px;
		background: var(--bg2);
		border: 1px solid var(--accent);
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.section-edit-badge .section-icon {
		font-size: 1rem;
	}
	.page-badge {
			display: none;
		}
		.title-input {
			font-size: 1rem;
			padding: 0.15rem 0.35rem;
		}
		.editor-footer.typing-mode {
			display: none;
		}
	}

	.wiki-toolbar {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 0.25rem;
		padding: 0.25rem 0.5rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		overflow-x: auto;
		white-space: nowrap;
		-webkit-overflow-scrolling: touch;
		scrollbar-width: none;
		-ms-overflow-style: none;
		flex-shrink: 0;
		position: relative;
		z-index: 2;
		touch-action: manipulation;
	}
	.wiki-toolbar::-webkit-scrollbar {
		display: none;
	}
	.btn-group {
		display: flex;
		align-items: center;
		gap: 0.15rem;
	}
	.toolbar-divider {
		width: 1px;
		height: 20px;
		background: var(--border);
		margin: 0 0.3rem;
	}
	.tb-btn {
		background: none;
		border: 1px solid var(--border);
		border-radius: 4px;
		color: var(--text);
		font-size: 0.85rem;
		padding: 0.2rem 0.45rem;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 26px;
		min-height: 26px;
	}
	.tb-btn:hover {
		background: var(--bg3);
	}
	.tb-btn-link {
		font-weight: 600;
		color: var(--accent);
		background: var(--bg);
	}

	.editor-body {
		flex: 1;
		display: flex;
		flex-direction: column;
		position: relative;
		overflow: hidden;
		background: var(--bg);
	}
	.monospace-textarea {
		flex: 1;
		width: 100%;
		border: none;
		padding: 1rem;
		resize: none;
		outline: none;
		background: var(--bg);
		color: var(--text);
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
		font-size: 1rem;
		line-height: 1.4;
		tab-size: 2;
	}
	.preview-scroll {
		flex: 1;
		overflow-y: auto;
		padding: 1.5rem;
	}
	.preview-card {
		width: 100%;
	}

	.editor-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.5rem 1rem;
		border-top: 1px solid var(--border);
		background: var(--bg2);
	}
	.footer-left {
		flex: 1;
	}
	.summary-input {
		width: 100%;
		padding: 0.35rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: var(--bg);
		color: var(--text);
		font-size: 1rem;
	}
	.minor-label {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.88rem;
		color: var(--text2);
		cursor: pointer;
		white-space: nowrap;
	}

	/* Modal Backdrop & Dialog */
	.modal-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.45);
		z-index: 10000;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	@media (max-width: 640px) {
		.modal-backdrop {
			align-items: flex-start;
			padding: 0.75rem;
		}
	}
	.link-modal {
		background: var(--bg);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 8px;
		width: 100%;
		max-width: 480px;
		max-height: 80vh;
		display: flex;
		flex-direction: column;
		box-shadow: 0 8px 30px rgba(0,0,0,0.3);
	}
	.modal-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--border);
	}
	.modal-header h3 {
		margin: 0;
		font-size: 1.1rem;
	}
	.modal-close-btn {
		background: none;
		border: none;
		color: var(--text2);
		font-size: 1.1rem;
		cursor: pointer;
	}
	.modal-tabs {
		display: flex;
		border-bottom: 1px solid var(--border);
		background: var(--bg2);
	}
	.tab-btn {
		flex: 1;
		background: none;
		border: none;
		padding: 0.5rem;
		font-size: 0.85rem;
		cursor: pointer;
		color: var(--text2);
		border-bottom: 2px solid transparent;
	}
	.tab-btn.active {
		color: var(--accent);
		font-weight: 600;
		border-bottom-color: var(--accent);
		background: var(--bg);
	}
	.modal-search {
		display: flex;
		gap: 0.5rem;
		padding: 0.65rem 0.85rem;
		border-bottom: 1px solid var(--border);
	}
	.modal-search-wrap {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
		min-width: 0;
	}
	.modal-search-input {
		width: 100%;
		padding: 0.45rem 1.8rem 0.45rem 0.65rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		font-size: 1rem;
	}
	.modal-search-input:focus {
		outline: none;
		border-color: var(--accent);
	}
	.modal-clear-btn {
		position: absolute;
		right: 0.35rem;
		background: none;
		border: none;
		color: var(--text2);
		cursor: pointer;
		font-size: 0.85rem;
		padding: 0.2rem 0.35rem;
		line-height: 1;
		border-radius: 4px;
	}
	.modal-clear-btn:hover {
		background: var(--bg2);
		color: var(--text);
	}
	.modal-insert-btn {
		background: #6366f1;
		color: #fff;
		border: none;
		border-radius: 6px;
		padding: 0.4rem 0.85rem;
		cursor: pointer;
		font-weight: 600;
		flex-shrink: 0;
	}
	.modal-insert-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.modal-list {
		flex: 1;
		overflow-y: auto;
		padding: 0.35rem 0.5rem 0.5rem;
		min-height: 160px;
		max-height: 55vh;
	}
	.modal-item {
		width: 100%;
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		padding: 0.5rem 0.6rem;
		border: none;
		background: none;
		color: var(--text);
		text-align: left;
		cursor: pointer;
		border-radius: 6px;
		font-size: 0.9rem;
	}
	.modal-item:hover,
	.modal-item.selected {
		background: var(--bg2);
	}
	.modal-item.selected {
		outline: 1px solid var(--accent);
		outline-offset: -1px;
	}
	.modal-item.muted {
		opacity: 0.72;
	}
	.modal-create-item {
		margin-top: 0.35rem;
		border-top: 1px solid var(--border);
		border-radius: 0 0 6px 6px;
		color: var(--accent);
	}
	.m-icon {
		font-size: 1rem;
		line-height: 1.3;
		flex-shrink: 0;
	}
	.m-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.12rem;
	}
	.m-title-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
	}
	.m-title {
		flex: 1;
		min-width: 0;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.m-title.done {
		text-decoration: line-through;
	}
	.m-badge {
		flex-shrink: 0;
		font-size: 0.7rem;
		padding: 0.05rem 0.35rem;
		border-radius: 999px;
		background: var(--bg3);
		color: var(--text2);
	}
	.m-sub {
		color: var(--text2);
		font-size: 0.78rem;
		line-height: 1.25;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		word-break: break-word;
	}
	.modal-empty,
	.modal-more {
		text-align: center;
		color: var(--text2);
		font-size: 0.82rem;
		padding: 0.75rem 0.5rem;
	}

	/* Rendered wiki preview styling */
	:global(.wiki-rendered) {
		line-height: 1.4;
		color: var(--text);
	}
	:global(.wiki-rendered h1.wiki-heading) {
		font-size: 1.75rem;
		margin: 0.8rem 0 0.4rem;
		border-bottom: 2px solid var(--border);
		padding-bottom: 0.25rem;
	}
	:global(.wiki-rendered h2.wiki-heading) {
		font-size: 1.4rem;
		margin: 0.7rem 0 0.35rem;
		border-bottom: 1px solid var(--border);
		padding-bottom: 0.2rem;
	}
	:global(.wiki-rendered h3.wiki-heading) {
		font-size: 1.2rem;
		margin: 0.6rem 0 0.3rem;
	}
	:global(.wiki-rendered h4.wiki-heading) {
		font-size: 1.05rem;
		margin: 0.5rem 0 0.25rem;
	}
	:global(.wiki-rendered h5.wiki-heading) {
		font-size: 0.95rem;
		margin: 0.4rem 0 0.2rem;
	}
	:global(.wiki-rendered p) {
		margin: 0.85rem 0;
		line-height: 1.4;
	}
	:global(.wiki-rendered .wiki-list) {
		margin: 0.4rem 0;
		padding-left: 2.2rem;
	}
	:global(.wiki-rendered .wiki-list li) {
		margin: 0.15rem 0;
		line-height: 1.4;
	}
	:global(.wiki-rendered .wiki-list .wiki-list) {
		margin: 0.15rem 0;
		padding-left: 1.8rem;
	}
	:global(.wiki-rendered ul.wiki-task-list) {
		list-style: none;
		padding-left: 2.2rem;
	}
	:global(.wiki-rendered ul.wiki-task-list ul.wiki-task-list),
	:global(.wiki-rendered ul.wiki-list ul.wiki-task-list),
	:global(.wiki-rendered ul.wiki-task-list ul.wiki-list) {
		padding-left: 1.8rem;
	}
	:global(.wiki-rendered li.wiki-task-item) {
		list-style: none;
		margin: 0.15rem 0;
	}
	:global(.wiki-rendered .wiki-task-row) {
		display: flex;
		align-items: baseline;
		gap: 0.45rem;
	}
	:global(.wiki-rendered input.wiki-checkbox) {
		cursor: pointer;
		margin: 0;
		position: relative;
		top: 0.12em;
		accent-color: var(--accent, #6366f1);
		flex-shrink: 0;
	}
	:global(.wiki-rendered input.wiki-checkbox:disabled) {
		cursor: not-allowed;
		opacity: 0.6;
	}
	:global(.wiki-rendered .wiki-task-item.wiki-task-checked > .wiki-task-row .wiki-task-text) {
		text-decoration: line-through;
		color: var(--text2);
		opacity: 0.85;
	}
	:global(.wiki-rendered .wiki-task-item.wiki-task-cancelled > .wiki-task-row) {
		opacity: 0.55;
	}
	:global(.wiki-rendered .wiki-task-item.wiki-task-cancelled > .wiki-task-row .wiki-task-text) {
		text-decoration: line-through;
		color: var(--text2);
	}
	:global(.wiki-rendered hr.wiki-hr) {
		border: none;
		border-top: 1px solid var(--border);
		margin: 0.8rem 0;
	}
	:global(.wiki-rendered pre.wiki-code-block) {
		background: var(--bg2);
		border: 1px solid var(--border);
		border-radius: 6px;
		padding: 0.5rem 0.75rem;
		margin: 0.5rem 0;
		overflow-x: auto;
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-size: 0.9rem;
		line-height: 1.2;
	}
	:global(.wiki-rendered code.wiki-inline-code) {
		background: var(--bg2);
		padding: 0.15rem 0.35rem;
		border-radius: 4px;
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-size: 0.9em;
	}
	:global(.wiki-rendered blockquote) {
		margin: 0.5rem 0;
		padding: 0.35rem 0.75rem;
		border-left: 4px solid var(--accent);
		background: var(--bg2);
		color: var(--text2);
		line-height: 1.4;
	}
	:global(.wiki-rendered table.wiki-table) {
		width: 100%;
		border-collapse: collapse;
		margin: 0.5rem 0;
		line-height: 1.4;
	}
	:global(.wiki-rendered table.wiki-table th),
	:global(.wiki-rendered table.wiki-table td) {
		border: 1px solid var(--border);
		padding: 0.3rem 0.6rem;
		text-align: left;
	}
	:global(.wiki-rendered table.wiki-table th) {
		background: var(--bg2);
		font-weight: 600;
	}
	:global(.wiki-rendered a.wiki-link) {
		color: var(--accent);
		text-decoration: none;
		font-weight: 500;
	}
	:global(.wiki-rendered a.wiki-link:hover) {
		text-decoration: underline;
	}
	:global(.wiki-rendered a.wiki-link-missing) {
		color: #ef4444;
		text-decoration: underline dotted;
	}
	:global(.wiki-rendered a.wiki-external-link) {
		color: #3b82f6;
		text-decoration: underline;
	}
	:global(.wiki-ref-icon) {
		font-size: 0.9em;
		margin-right: 0.2rem;
		display: inline-block;
		position: relative;
		top: -1px;
	}
</style>

