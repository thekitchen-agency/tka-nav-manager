(function () {
	'use strict';

	const config = window.tkaNavManagerConfig || {};
	const restUrl = (config.restUrl || '').replace(/\/$/, '');
	const nonce = config.nonce || '';
	const classicUrl = config.classicUrl || 'nav-menus.php?classic=1';
	const i18n = config.i18n || {};

	let tempCounter = 1;
	function nextTempId() {
		return 't' + (tempCounter++);
	}

	/**
	 * Safe DOM element builder (never uses innerHTML for untrusted text).
	 */
	function el(tag, attrs, children) {
		const node = document.createElement(tag);
		if (attrs) {
			for (const [k, v] of Object.entries(attrs)) {
				if (v === null || v === undefined || v === false) continue;
				if (k === 'className') {
					node.className = v;
				} else if (k === 'textContent') {
					node.textContent = v;
				} else if (k === 'checked' || k === 'disabled' || k === 'selected') {
					node[k] = Boolean(v);
				} else if (k.startsWith('on') && typeof v === 'function') {
					node.addEventListener(k.slice(2).toLowerCase(), v);
				} else if (k === 'dataset' && typeof v === 'object') {
					for (const [dk, dv] of Object.entries(v)) {
						node.dataset[dk] = dv;
					}
				} else {
					node.setAttribute(k, String(v));
				}
			}
		}
		if (children !== undefined && children !== null) {
			const list = Array.isArray(children) ? children : [children];
			for (const child of list) {
				if (child === null || child === undefined || child === false) continue;
				if (typeof child === 'string' || typeof child === 'number') {
					node.appendChild(document.createTextNode(String(child)));
				} else {
					node.appendChild(child);
				}
			}
		}
		return node;
	}

	async function apiFetch(path, options = {}) {
		const headers = Object.assign(
			{
				'X-WP-Nonce': nonce,
				'Content-Type': 'application/json',
			},
			options.headers || {}
		);

		const res = await fetch(restUrl + path, Object.assign({}, options, { headers, credentials: 'same-origin' }));
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			throw new Error(data.message || 'Request failed (' + res.status + ')');
		}
		return data;
	}

	// Application State
	const state = {
		menus: [],
		locations: [],
		currentMenuId: Number(config.initialMenuId) || 0,
		menuName: '',
		menuLocations: [],
		items: [],
		deletedIds: [],
		selectedUid: '',
		checkedUids: new Set(),
		collapsedUids: new Set(),
		treeSearch: '',
		dirty: false,
		saving: false,
		loading: true,
		showAdvanced: false,

		// Left panel (sources)
		sourceTabs: [],
		activeSourceTab: 'post_type:page',
		sourceSearch: '',
		sourceItems: [],
		sourceSelected: new Set(),
		sourceLoading: false,
		customLinkTitle: '',
		customLinkUrl: 'https://',

		// History
		past: [],
		future: [],

		// Toast
		toast: null,
		toastTimer: null,
	};

	function showToast(message, isError = false) {
		if (state.toastTimer) {
			clearTimeout(state.toastTimer);
		}
		state.toast = { message, isError };
		renderToast();
		state.toastTimer = setTimeout(() => {
			state.toast = null;
			renderToast();
		}, isError ? 5000 : 2600);
	}

	function cloneSnapshot() {
		return {
			items: state.items.map((item) => Object.assign({}, item)),
			deletedIds: state.deletedIds.slice(),
			menuName: state.menuName,
			menuLocations: state.menuLocations.slice(),
		};
	}

	function pushHistory() {
		state.past.push(cloneSnapshot());
		if (state.past.length > 50) {
			state.past.shift();
		}
		state.future = [];
		state.dirty = true;
	}

	function undo() {
		if (!state.past.length) return;
		state.future.push(cloneSnapshot());
		const prev = state.past.pop();
		state.items = prev.items;
		state.deletedIds = prev.deletedIds;
		state.menuName = prev.menuName;
		state.menuLocations = prev.menuLocations;
		state.dirty = true;
		if (state.selectedUid && !state.items.some((i) => i.uid === state.selectedUid)) {
			state.selectedUid = '';
		}
		render();
	}

	function redo() {
		if (!state.future.length) return;
		state.past.push(cloneSnapshot());
		const next = state.future.pop();
		state.items = next.items;
		state.deletedIds = next.deletedIds;
		state.menuName = next.menuName;
		state.menuLocations = next.menuLocations;
		state.dirty = true;
		render();
	}

	// Tree Helpers
	function buildIndexMap(items) {
		const byUid = new Map();
		items.forEach((item, idx) => byUid.set(item.uid, { item, idx }));
		return byUid;
	}

	function getDepth(items, uid, byUid) {
		const map = byUid || buildIndexMap(items);
		let depth = 0;
		let cursor = map.get(uid)?.item;
		const seen = new Set();
		while (cursor && cursor.parent_uid) {
			if (seen.has(cursor.uid)) break;
			seen.add(cursor.uid);
			depth++;
			cursor = map.get(cursor.parent_uid)?.item;
		}
		return depth;
	}

	function isDescendant(items, candidateUid, ancestorUid) {
		if (!candidateUid || !ancestorUid) return false;
		if (candidateUid === ancestorUid) return true;
		const byUid = buildIndexMap(items);
		let cursor = byUid.get(candidateUid)?.item;
		const seen = new Set();
		while (cursor && cursor.parent_uid) {
			if (cursor.parent_uid === ancestorUid) return true;
			if (seen.has(cursor.uid)) break;
			seen.add(cursor.uid);
			cursor = byUid.get(cursor.parent_uid)?.item;
		}
		return false;
	}

	function getSubtreeRange(items, startIdx) {
		const rootUid = items[startIdx].uid;
		let endIdx = startIdx;
		for (let i = startIdx + 1; i < items.length; i++) {
			if (isDescendant(items, items[i].uid, rootUid)) {
				endIdx = i;
			} else {
				break;
			}
		}
		return [startIdx, endIdx];
	}

	function hasChildren(items, idx) {
		const uid = items[idx].uid;
		return items.some((i) => i.parent_uid === uid);
	}

	function countDescendants(items, startIdx) {
		const [s, e] = getSubtreeRange(items, startIdx);
		return e - s;
	}

	function getSiblings(items, parentUid) {
		return items.filter((i) => i.parent_uid === parentUid);
	}

	/**
	 * Convert flat DB items into pre-order DFS flat list so parent-child order is always valid.
	 */
	function normalizeLoadedItems(rawItems) {
		const mapped = rawItems.map((raw) => ({
			uid: 'id:' + raw.id,
			id: raw.id,
			temp_id: '',
			parent_uid: raw.parent_id > 0 ? 'id:' + raw.parent_id : '',
			title: raw.title || '',
			original_title: raw.original_title || '',
			url: raw.url || '',
			type: raw.type || 'custom',
			type_label: raw.type_label || 'Custom',
			object: raw.object || 'custom',
			object_id: raw.object_id || 0,
			target: raw.target || '',
			classes: raw.classes || '',
			attr_title: raw.attr_title || '',
			description: raw.description || '',
			xfn: raw.xfn || '',
			is_invalid: Boolean(raw.is_invalid),
			edit_link: raw.edit_link || '',
		}));

		const childrenMap = new Map();
		const uidSet = new Set(mapped.map((m) => m.uid));
		for (const item of mapped) {
			const p = item.parent_uid && uidSet.has(item.parent_uid) ? item.parent_uid : '';
			item.parent_uid = p;
			if (!childrenMap.has(p)) childrenMap.set(p, []);
			childrenMap.get(p).push(item);
		}

		const ordered = [];
		const visited = new Set();
		function walk(parentUid) {
			const list = childrenMap.get(parentUid) || [];
			for (const node of list) {
				if (visited.has(node.uid)) continue;
				visited.add(node.uid);
				ordered.push(node);
				walk(node.uid);
			}
		}
		walk('');
		return ordered;
	}

	// Tree Mutations
	function indentItem(uid) {
		const idx = state.items.findIndex((i) => i.uid === uid);
		if (idx <= 0) return;
		const item = state.items[idx];
		const siblings = getSiblings(state.items, item.parent_uid);
		const sibIdx = siblings.findIndex((s) => s.uid === uid);
		if (sibIdx <= 0) return; // No previous sibling to nest under

		const newParent = siblings[sibIdx - 1];
		pushHistory();
		item.parent_uid = newParent.uid;
		state.collapsedUids.delete(newParent.uid);
		render();
	}

	function outdentItem(uid) {
		const idx = state.items.findIndex((i) => i.uid === uid);
		if (idx < 0) return;
		const item = state.items[idx];
		if (!item.parent_uid) return; // Already top-level

		const parentIdx = state.items.findIndex((i) => i.uid === item.parent_uid);
		if (parentIdx < 0) return;
		const parent = state.items[parentIdx];

		pushHistory();
		const [subStart, subEnd] = getSubtreeRange(state.items, idx);
		const subtree = state.items.splice(subStart, subEnd - subStart + 1);
		subtree[0].parent_uid = parent.parent_uid;

		// Recompute parent's subtree end after removal and insert right after parent's subtree.
		const newParentIdx = state.items.findIndex((i) => i.uid === parent.uid);
		const [, parentSubEnd] = getSubtreeRange(state.items, newParentIdx);
		state.items.splice(parentSubEnd + 1, 0, ...subtree);
		render();
	}

	function moveItemStep(uid, direction) {
		const idx = state.items.findIndex((i) => i.uid === uid);
		if (idx < 0) return;
		const item = state.items[idx];
		const siblings = getSiblings(state.items, item.parent_uid);
		const sibIdx = siblings.findIndex((s) => s.uid === uid);
		const targetSibIdx = sibIdx + direction;
		if (targetSibIdx < 0 || targetSibIdx >= siblings.length) return;

		const targetSib = siblings[targetSibIdx];
		pushHistory();

		const [subStart, subEnd] = getSubtreeRange(state.items, idx);
		const subtree = state.items.splice(subStart, subEnd - subStart + 1);

		const newTargetIdx = state.items.findIndex((i) => i.uid === targetSib.uid);
		if (direction < 0) {
			state.items.splice(newTargetIdx, 0, ...subtree);
		} else {
			const [, tEnd] = getSubtreeRange(state.items, newTargetIdx);
			state.items.splice(tEnd + 1, 0, ...subtree);
		}
		render();
	}

	function moveSubtree(dragUid, targetUid, position) {
		if (!dragUid || !targetUid || dragUid === targetUid) return;
		if (isDescendant(state.items, targetUid, dragUid)) {
			showToast('Cannot move an item inside its own descendant.', true);
			return;
		}

		const dragIdx = state.items.findIndex((i) => i.uid === dragUid);
		const targetIdx = state.items.findIndex((i) => i.uid === targetUid);
		if (dragIdx < 0 || targetIdx < 0) return;

		pushHistory();
		const [subStart, subEnd] = getSubtreeRange(state.items, dragIdx);
		const subtree = state.items.splice(subStart, subEnd - subStart + 1);

		const newTargetIdx = state.items.findIndex((i) => i.uid === targetUid);
		const targetItem = state.items[newTargetIdx];

		if (position === 'inside') {
			subtree[0].parent_uid = targetItem.uid;
			const [, tEnd] = getSubtreeRange(state.items, newTargetIdx);
			state.items.splice(tEnd + 1, 0, ...subtree);
			state.collapsedUids.delete(targetItem.uid);
		} else if (position === 'before') {
			subtree[0].parent_uid = targetItem.parent_uid;
			state.items.splice(newTargetIdx, 0, ...subtree);
		} else {
			subtree[0].parent_uid = targetItem.parent_uid;
			const [, tEnd] = getSubtreeRange(state.items, newTargetIdx);
			state.items.splice(tEnd + 1, 0, ...subtree);
		}
		render();
	}

	function reparentItem(uid, newParentUid) {
		if (uid === newParentUid) return;
		if (newParentUid && isDescendant(state.items, newParentUid, uid)) {
			showToast('Cannot set a descendant as parent.', true);
			return;
		}
		const idx = state.items.findIndex((i) => i.uid === uid);
		if (idx < 0) return;

		pushHistory();
		const [subStart, subEnd] = getSubtreeRange(state.items, idx);
		const subtree = state.items.splice(subStart, subEnd - subStart + 1);
		subtree[0].parent_uid = newParentUid;

		if (!newParentUid) {
			state.items.push(...subtree);
		} else {
			const pIdx = state.items.findIndex((i) => i.uid === newParentUid);
			const [, pEnd] = getSubtreeRange(state.items, pIdx);
			state.items.splice(pEnd + 1, 0, ...subtree);
			state.collapsedUids.delete(newParentUid);
		}
		render();
	}

	function removeUids(uids) {
		const uidList = Array.from(uids);
		if (!uidList.length) return;

		pushHistory();
		const toRemove = new Set();
		for (const uid of uidList) {
			const idx = state.items.findIndex((i) => i.uid === uid);
			if (idx < 0) continue;
			const [s, e] = getSubtreeRange(state.items, idx);
			for (let i = s; i <= e; i++) {
				toRemove.add(state.items[i].uid);
				if (state.items[i].id > 0) {
					state.deletedIds.push(state.items[i].id);
				}
			}
		}

		state.items = state.items.filter((i) => !toRemove.has(i.uid));
		if (toRemove.has(state.selectedUid)) {
			state.selectedUid = '';
		}
		for (const uid of toRemove) {
			state.checkedUids.delete(uid);
		}
		render();
	}

	function duplicateItem(uid) {
		const idx = state.items.findIndex((i) => i.uid === uid);
		if (idx < 0) return;
		const orig = state.items[idx];
		const tid = nextTempId();
		const copy = Object.assign({}, orig, {
			uid: 'temp:' + tid,
			id: 0,
			temp_id: tid,
			title: orig.title + ' (Copy)',
		});

		pushHistory();
		const [, subEnd] = getSubtreeRange(state.items, idx);
		state.items.splice(subEnd + 1, 0, copy);
		state.selectedUid = copy.uid;
		render();
	}

	function addNewItems(newEntries, underSelected = false) {
		if (!newEntries.length) return;
		pushHistory();

		const parentUid = underSelected && state.selectedUid ? state.selectedUid : '';
		let insertAt = state.items.length;

		if (parentUid) {
			const pIdx = state.items.findIndex((i) => i.uid === parentUid);
			if (pIdx >= 0) {
				const [, pEnd] = getSubtreeRange(state.items, pIdx);
				insertAt = pEnd + 1;
				state.collapsedUids.delete(parentUid);
			}
		}

		const created = newEntries.map((entry) => {
			const tid = nextTempId();
			return {
				uid: 'temp:' + tid,
				id: 0,
				temp_id: tid,
				parent_uid: parentUid,
				title: entry.title || 'Menu Item',
				original_title: entry.title || '',
				url: entry.url || '',
				type: entry.type || 'custom',
				type_label: entry.type_label || (entry.type === 'custom' ? 'Custom' : entry.object),
				object: entry.object || 'custom',
				object_id: entry.object_id || 0,
				target: '',
				classes: '',
				attr_title: '',
				description: '',
				xfn: '',
				is_invalid: false,
				edit_link: '',
			};
		});

		state.items.splice(insertAt, 0, ...created);
		state.selectedUid = created[created.length - 1].uid;
		render();
	}

	// API Actions
	async function loadInitial() {
		state.loading = true;
		render();
		try {
			const [menusData, sourcesData] = await Promise.all([
				apiFetch('/menus'),
				apiFetch('/sources?source=' + encodeURIComponent(state.activeSourceTab)),
			]);

			state.menus = menusData.menus || [];
			state.locations = menusData.locations || [];
			state.sourceTabs = sourcesData.tabs || [];
			state.sourceItems = sourcesData.items || [];

			if (state.menus.length) {
				const exists = state.menus.some((m) => m.id === state.currentMenuId);
				if (!exists) {
					state.currentMenuId = state.menus[0].id;
				}
				await loadMenu(state.currentMenuId);
			} else {
				state.currentMenuId = 0;
				state.items = [];
				state.loading = false;
				render();
			}
		} catch (err) {
			state.loading = false;
			showToast(err.message, true);
			render();
		}
	}

	async function loadMenu(menuId) {
		state.loading = true;
		render();
		try {
			const data = await apiFetch('/menus/' + menuId + '/items');
			const meta = state.menus.find((m) => m.id === menuId);
			state.currentMenuId = menuId;
			state.menuName = data.name || (meta ? meta.name : '');
			state.menuLocations = meta ? meta.locations.slice() : [];
			state.items = normalizeLoadedItems(data.items || []);
			state.deletedIds = [];
			state.selectedUid = '';
			state.checkedUids.clear();
			state.collapsedUids.clear();
			state.past = [];
			state.future = [];
			state.dirty = false;
			state.loading = false;
			render();
		} catch (err) {
			state.loading = false;
			showToast(err.message, true);
			render();
		}
	}

	async function loadSources() {
		state.sourceLoading = true;
		renderLeftPanel();
		try {
			const qs = new URLSearchParams({
				source: state.activeSourceTab,
				search: state.sourceSearch,
			});
			const data = await apiFetch('/sources?' + qs.toString());
			state.sourceItems = data.items || [];
			state.sourceSelected.clear();
			state.sourceLoading = false;
			renderLeftPanel();
		} catch (err) {
			state.sourceLoading = false;
			showToast(err.message, true);
			renderLeftPanel();
		}
	}

	async function saveCurrentMenu() {
		if (!state.currentMenuId || state.saving) return;
		state.saving = true;
		renderTopBar();

		try {
			const byUid = buildIndexMap(state.items);
			const payloadItems = state.items.map((item) => {
				const parentItem = item.parent_uid ? byUid.get(item.parent_uid)?.item : null;
				return {
					id: item.id,
					temp_id: item.temp_id,
					parent_id: parentItem ? parentItem.id : 0,
					parent_temp_id: parentItem && !parentItem.id ? parentItem.temp_id : '',
					type: item.type,
					object: item.object,
					object_id: item.object_id,
					title: item.title,
					url: item.url,
					target: item.target,
					classes: item.classes,
					attr_title: item.attr_title,
					description: item.description,
					xfn: item.xfn,
				};
			});

			const res = await apiFetch('/menus/' + state.currentMenuId + '/save', {
				method: 'POST',
				body: JSON.stringify({
					name: state.menuName,
					locations: state.menuLocations,
					items: payloadItems,
					deleted_ids: state.deletedIds,
				}),
			});

			state.menus = res.meta?.menus || state.menus;
			state.locations = res.meta?.locations || state.locations;
			const meta = state.menus.find((m) => m.id === state.currentMenuId);
			state.menuName = res.menu?.name || state.menuName;
			state.menuLocations = meta ? meta.locations.slice() : state.menuLocations;

			// Map previously selected item by position if it was newly created.
			const prevSelectedIdx = state.items.findIndex((i) => i.uid === state.selectedUid);
			state.items = normalizeLoadedItems(res.menu?.items || []);
			if (prevSelectedIdx >= 0 && state.items[prevSelectedIdx]) {
				state.selectedUid = state.items[prevSelectedIdx].uid;
			} else {
				state.selectedUid = '';
			}

			state.deletedIds = [];
			state.past = [];
			state.future = [];
			state.dirty = false;
			state.saving = false;
			showToast(i18n.saved || 'Menu saved');
			render();
		} catch (err) {
			state.saving = false;
			showToast(err.message, true);
			renderTopBar();
		}
	}

	async function createNewMenu() {
		const name = window.prompt('Enter new menu name:');
		if (!name || !name.trim()) return;
		try {
			const created = await apiFetch('/menus', {
				method: 'POST',
				body: JSON.stringify({ name: name.trim() }),
			});
			state.menus.push(created);
			await loadMenu(created.id);
			showToast('Menu "' + created.name + '" created');
		} catch (err) {
			showToast(err.message, true);
		}
	}

	async function deleteCurrentMenu() {
		if (!state.currentMenuId) return;
		if (!window.confirm(i18n.confirmDelete || 'Delete this menu permanently?')) return;
		try {
			await apiFetch('/menus/' + state.currentMenuId, { method: 'DELETE' });
			state.menus = state.menus.filter((m) => m.id !== state.currentMenuId);
			state.dirty = false;
			showToast('Menu deleted');
			if (state.menus.length) {
				await loadMenu(state.menus[0].id);
			} else {
				state.currentMenuId = 0;
				state.items = [];
				render();
			}
		} catch (err) {
			showToast(err.message, true);
		}
	}

	// Visibility & Filtering for Tree
	function getVisibleTreeRows() {
		const query = state.treeSearch.trim().toLowerCase();
		const byUid = buildIndexMap(state.items);

		if (query) {
			const matchUids = new Set();
			const ancestorUids = new Set();
			for (const item of state.items) {
				if (
					item.title.toLowerCase().includes(query) ||
					item.url.toLowerCase().includes(query) ||
					item.classes.toLowerCase().includes(query)
				) {
					matchUids.add(item.uid);
					let cursor = byUid.get(item.parent_uid)?.item;
					while (cursor) {
						ancestorUids.add(cursor.uid);
						cursor = byUid.get(cursor.parent_uid)?.item;
					}
				}
			}
			return state.items
				.filter((i) => matchUids.has(i.uid) || ancestorUids.has(i.uid))
				.map((i) => ({ item: i, isMatch: matchUids.has(i.uid) }));
		}

		const rows = [];
		for (const item of state.items) {
			let hiddenByAncestor = false;
			let cursor = byUid.get(item.parent_uid)?.item;
			while (cursor) {
				if (state.collapsedUids.has(cursor.uid)) {
					hiddenByAncestor = true;
					break;
				}
				cursor = byUid.get(cursor.parent_uid)?.item;
			}
			if (!hiddenByAncestor) {
				rows.push({ item, isMatch: false });
			}
		}
		return rows;
	}

	// Drag & Drop State
	let dragUid = '';

	function clearDropIndicators() {
		document.querySelectorAll('.tka-nav-row').forEach((row) => {
			row.classList.remove('drop-before', 'drop-after', 'drop-inside');
		});
	}

	function computeDropPosition(rowEl, clientY) {
		const rect = rowEl.getBoundingClientRect();
		const relY = (clientY - rect.top) / rect.height;
		if (relY < 0.28) return 'before';
		if (relY > 0.72) return 'after';
		return 'inside';
	}

	// Rendering
	const root = document.getElementById('tka-nav-manager-root');
	let topBarEl, metaBarEl, leftPanelEl, centerPanelEl, rightPanelEl, toastHostEl;

	function ensureShell() {
		if (!root) return false;
		if (root.dataset.initialized) return true;
		root.dataset.initialized = '1';

		topBarEl = el('div', { className: 'tka-nav-topbar' });
		metaBarEl = el('div', { className: 'tka-nav-metabar' });
		leftPanelEl = el('div', { className: 'tka-nav-panel' });
		centerPanelEl = el('div', { className: 'tka-nav-panel' });
		rightPanelEl = el('div', { className: 'tka-nav-panel' });
		toastHostEl = el('div');

		const studioEl = el('div', { className: 'tka-nav-studio' }, [leftPanelEl, centerPanelEl, rightPanelEl]);
		root.appendChild(topBarEl);
		root.appendChild(metaBarEl);
		root.appendChild(studioEl);
		root.appendChild(toastHostEl);
		return true;
	}

	function renderTopBar() {
		if (!topBarEl) return;
		topBarEl.innerHTML = '';

		const select = el(
			'select',
			{
				className: 'tka-nav-select',
				'aria-label': 'Select menu',
				onchange: (e) => {
					const nextId = Number(e.target.value);
					if (state.dirty && !window.confirm(i18n.confirmLeave || 'Discard unsaved changes?')) {
						e.target.value = String(state.currentMenuId);
						return;
					}
					loadMenu(nextId);
				},
			},
			state.menus.length
				? state.menus.map((m) =>
						el('option', {
							value: m.id,
							selected: m.id === state.currentMenuId,
							textContent: m.name + ' (' + m.count + ')',
						})
				  )
				: [el('option', { value: '', textContent: 'No menus yet' })]
		);

		const left = el('div', { className: 'tka-nav-topbar-left' }, [
			el('h1', { className: 'tka-nav-brand', textContent: i18n.appTitle || 'Navigation Manager' }),
			select,
			el('button', {
				type: 'button',
				className: 'tka-nav-btn',
				textContent: '+ New Menu',
				onclick: createNewMenu,
			}),
			state.currentMenuId
				? el('button', {
						type: 'button',
						className: 'tka-nav-btn tka-nav-btn-danger',
						textContent: 'Delete Menu',
						onclick: deleteCurrentMenu,
				  })
				: null,
		]);

		const right = el('div', { className: 'tka-nav-topbar-right' }, [
			state.dirty
				? el('span', { className: 'tka-nav-dirty-badge' }, [
						el('span', { className: 'tka-nav-dirty-dot' }),
						i18n.unsavedChanges || 'Unsaved changes',
				  ])
				: null,
			el('button', {
				type: 'button',
				className: 'tka-nav-btn',
				disabled: !state.past.length,
				title: 'Undo (Cmd/Ctrl+Z)',
				textContent: '↩ Undo',
				onclick: undo,
			}),
			el('button', {
				type: 'button',
				className: 'tka-nav-btn',
				disabled: !state.future.length,
				title: 'Redo (Cmd/Ctrl+Shift+Z)',
				textContent: '↪ Redo',
				onclick: redo,
			}),
			el('a', {
				href: classicUrl,
				className: 'tka-nav-btn',
				textContent: i18n.classicView || 'Classic View',
			}),
			el('button', {
				type: 'button',
				className: 'tka-nav-btn tka-nav-btn-primary',
				disabled: !state.currentMenuId || state.saving,
				textContent: state.saving ? i18n.saving || 'Saving…' : i18n.saveMenu || 'Save Menu',
				onclick: saveCurrentMenu,
			}),
		]);

		topBarEl.appendChild(left);
		topBarEl.appendChild(right);
	}

	function renderMetaBar() {
		if (!metaBarEl) return;
		metaBarEl.innerHTML = '';

		if (!state.currentMenuId) {
			metaBarEl.style.display = 'none';
			return;
		}
		metaBarEl.style.display = '';

		const nameGroup = el('div', { className: 'tka-nav-metabar-group' }, [
			el('span', { className: 'tka-nav-metabar-label', textContent: 'Menu Name' }),
			el('input', {
				type: 'text',
				className: 'tka-nav-input',
				value: state.menuName,
				oninput: (e) => {
					if (!state.dirty) pushHistory();
					state.menuName = e.target.value;
					state.dirty = true;
					renderTopBar();
				},
			}),
		]);

		const locGroup = el('div', { className: 'tka-nav-metabar-group' }, [
			el('span', { className: 'tka-nav-metabar-label', textContent: 'Theme Locations' }),
			...(state.locations.length
				? state.locations.map((loc) => {
						const active = state.menuLocations.includes(loc.slug);
						return el(
							'label',
							{ className: 'tka-nav-loc-pill' + (active ? ' is-active' : '') },
							[
								el('input', {
									type: 'checkbox',
									checked: active,
									onchange: (e) => {
										pushHistory();
										if (e.target.checked) {
											if (!state.menuLocations.includes(loc.slug)) {
												state.menuLocations.push(loc.slug);
											}
										} else {
											state.menuLocations = state.menuLocations.filter((s) => s !== loc.slug);
										}
										render();
									},
								}),
								loc.label,
							]
						);
				  })
				: [el('span', { className: 'tka-nav-form-hint', textContent: 'No theme locations registered.' })]),
		]);

		metaBarEl.appendChild(nameGroup);
		metaBarEl.appendChild(locGroup);
	}

	let searchDebounce = null;

	function renderLeftPanel() {
		if (!leftPanelEl) return;
		leftPanelEl.innerHTML = '';

		leftPanelEl.appendChild(
			el('div', { className: 'tka-nav-panel-header' }, [
				el('h2', { className: 'tka-nav-panel-title', textContent: 'Add Items' }),
			])
		);

		const allTabs = state.sourceTabs.concat([{ id: 'custom', label: 'Custom Link' }]);
		leftPanelEl.appendChild(
			el(
				'div',
				{ className: 'tka-nav-tabs' },
				allTabs.map((tab) =>
					el('button', {
						type: 'button',
						className: 'tka-nav-tab' + (state.activeSourceTab === tab.id ? ' is-active' : ''),
						textContent: tab.label,
						onclick: () => {
							state.activeSourceTab = tab.id;
							state.sourceSearch = '';
							if (tab.id === 'custom') {
								renderLeftPanel();
							} else {
								loadSources();
							}
						},
					})
				)
			)
		);

		if (state.activeSourceTab === 'custom') {
			const submitCustom = (underSelected) => {
				const title = state.customLinkTitle.trim() || 'Custom Link';
				const url = state.customLinkUrl.trim() || '#';
				addNewItems([{ type: 'custom', object: 'custom', object_id: 0, title, url, type_label: 'Custom' }], underSelected);
				state.customLinkTitle = '';
				state.customLinkUrl = 'https://';
				renderLeftPanel();
			};

			const body = el('div', { className: 'tka-nav-panel-body' }, [
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'Navigation Label' }),
					el('input', {
						type: 'text',
						className: 'tka-nav-input',
						placeholder: 'e.g. Pricing',
						value: state.customLinkTitle,
						oninput: (e) => {
							state.customLinkTitle = e.target.value;
						},
					}),
				]),
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'URL' }),
					el('input', {
						type: 'text',
						className: 'tka-nav-input',
						placeholder: 'https://, /path, or #section',
						value: state.customLinkUrl,
						oninput: (e) => {
							state.customLinkUrl = e.target.value;
						},
						onkeydown: (e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								submitCustom(false);
							}
						},
					}),
					el('span', { className: 'tka-nav-form-hint', textContent: 'Supports full URLs, /relative paths, or #anchors.' }),
				]),
				el('div', { className: 'tka-nav-source-actions' }, [
					el('button', {
						type: 'button',
						className: 'tka-nav-btn tka-nav-btn-primary',
						disabled: !state.currentMenuId,
						textContent: '+ Add to Menu',
						onclick: () => submitCustom(false),
					}),
					state.selectedUid
						? el('button', {
								type: 'button',
								className: 'tka-nav-btn',
								textContent: '↳ Add as Child',
								onclick: () => submitCustom(true),
						  })
						: null,
				]),
			]);
			leftPanelEl.appendChild(body);
			return;
		}

		// Search input for WP sources
		leftPanelEl.appendChild(
			el('div', { className: 'tka-nav-source-search' }, [
				el('input', {
					type: 'search',
					className: 'tka-nav-input',
					placeholder: 'Search items…',
					value: state.sourceSearch,
					oninput: (e) => {
						state.sourceSearch = e.target.value;
						clearTimeout(searchDebounce);
						searchDebounce = setTimeout(loadSources, 220);
					},
				}),
			])
		);

		const body = el('div', { className: 'tka-nav-panel-body' });
		if (state.sourceLoading) {
			body.appendChild(el('div', { className: 'tka-nav-tree-empty', textContent: 'Loading…' }));
		} else if (!state.sourceItems.length) {
			body.appendChild(el('div', { className: 'tka-nav-tree-empty', textContent: 'No matching items found.' }));
		} else {
			const list = el('ul', { className: 'tka-nav-source-list' });
			state.sourceItems.forEach((src, idx) => {
				const key = String(idx);
				const checked = state.sourceSelected.has(key);
				const indentPrefix = src.depth > 0 ? '— '.repeat(src.depth) : '';

				list.appendChild(
					el('li', null, [
						el('label', { className: 'tka-nav-source-item' }, [
							el('input', {
								type: 'checkbox',
								checked,
								onchange: (e) => {
									if (e.target.checked) state.sourceSelected.add(key);
									else state.sourceSelected.delete(key);
									renderLeftFooter();
								},
							}),
							el('span', {
								className: 'tka-nav-source-title',
								title: src.title,
								textContent: indentPrefix + src.title,
							}),
						]),
					])
				);
			});
			body.appendChild(list);
		}
		leftPanelEl.appendChild(body);

		const footerEl = el('div', { className: 'tka-nav-source-footer' });
		leftPanelEl.appendChild(footerEl);

		function renderLeftFooter() {
			footerEl.innerHTML = '';
			const count = state.sourceSelected.size;
			const allSelected = state.sourceItems.length > 0 && count === state.sourceItems.length;

			footerEl.appendChild(
				el('div', { style: 'display:flex;justify-content:space-between;align-items:center;font-size:12px;' }, [
					el('label', { style: 'display:flex;align-items:center;gap:6px;cursor:pointer;' }, [
						el('input', {
							type: 'checkbox',
							checked: allSelected,
							disabled: !state.sourceItems.length,
							onchange: (e) => {
								state.sourceSelected.clear();
								if (e.target.checked) {
									state.sourceItems.forEach((_, idx) => state.sourceSelected.add(String(idx)));
								}
								renderLeftPanel();
							},
						}),
						'Select all (' + state.sourceItems.length + ')',
					]),
					el('span', { className: 'tka-nav-form-hint', textContent: count + ' selected' }),
				])
			);

			const addSelected = (underSelected) => {
				const chosen = Array.from(state.sourceSelected)
					.map((k) => state.sourceItems[Number(k)])
					.filter(Boolean);
				state.sourceSelected.clear();
				addNewItems(chosen, underSelected);
				renderLeftPanel();
			};

			footerEl.appendChild(
				el('div', { className: 'tka-nav-source-actions' }, [
					el('button', {
						type: 'button',
						className: 'tka-nav-btn tka-nav-btn-primary',
						disabled: !count || !state.currentMenuId,
						textContent: '+ Add to Menu',
						onclick: () => addSelected(false),
					}),
					state.selectedUid
						? el('button', {
								type: 'button',
								className: 'tka-nav-btn',
								disabled: !count || !state.currentMenuId,
								textContent: '↳ Under Selected',
								onclick: () => addSelected(true),
						  })
						: null,
				])
			);
		}
		renderLeftFooter();
	}

	function renderCenterPanel() {
		if (!centerPanelEl) return;
		centerPanelEl.innerHTML = '';

		const byUid = buildIndexMap(state.items);

		centerPanelEl.appendChild(
			el('div', { className: 'tka-nav-panel-header' }, [
				el('h2', {
					className: 'tka-nav-panel-title',
					textContent: 'Menu Structure (' + state.items.length + ')',
				}),
				el('div', { style: 'display:flex;gap:4px;' }, [
					el('button', {
						type: 'button',
						className: 'tka-nav-btn tka-nav-btn-sm',
						textContent: 'Expand All',
						onclick: () => {
							state.collapsedUids.clear();
							renderCenterPanel();
						},
					}),
					el('button', {
						type: 'button',
						className: 'tka-nav-btn tka-nav-btn-sm',
						textContent: 'Collapse All',
						onclick: () => {
							state.items.forEach((item, idx) => {
								if (hasChildren(state.items, idx)) state.collapsedUids.add(item.uid);
							});
							renderCenterPanel();
						},
					}),
				]),
			])
		);

		// Tree filter toolbar
		centerPanelEl.appendChild(
			el('div', { className: 'tka-nav-tree-toolbar' }, [
				el('input', {
					type: 'search',
					className: 'tka-nav-input',
					placeholder: 'Filter menu items by label, URL, or class…',
					value: state.treeSearch,
					oninput: (e) => {
						state.treeSearch = e.target.value;
						renderTreeBody();
					},
				}),
				state.treeSearch
					? el('button', {
							type: 'button',
							className: 'tka-nav-btn tka-nav-btn-sm',
							textContent: 'Clear',
							onclick: () => {
								state.treeSearch = '';
								renderCenterPanel();
							},
					  })
					: null,
			])
		);

		if (state.checkedUids.size > 0) {
			centerPanelEl.appendChild(
				el('div', { className: 'tka-nav-bulk-bar' }, [
					el('span', { textContent: state.checkedUids.size + ' items selected' }),
					el('div', { style: 'display:flex;gap:6px;' }, [
						el('button', {
							type: 'button',
							className: 'tka-nav-btn tka-nav-btn-sm',
							textContent: 'Clear Selection',
							onclick: () => {
								state.checkedUids.clear();
								renderCenterPanel();
							},
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-btn tka-nav-btn-sm tka-nav-btn-danger',
							textContent: 'Delete Selected',
							onclick: () => removeUids(state.checkedUids),
						}),
					]),
				])
			);
		}

		const body = el('div', { className: 'tka-nav-panel-body' });
		centerPanelEl.appendChild(body);

		function renderTreeBody() {
			body.innerHTML = '';
			if (state.loading) {
				body.appendChild(el('div', { className: 'tka-nav-tree-empty', textContent: 'Loading menu…' }));
				return;
			}
			if (!state.currentMenuId) {
				body.appendChild(el('div', { className: 'tka-nav-tree-empty', textContent: 'Create a menu to get started.' }));
				return;
			}
			if (!state.items.length) {
				body.appendChild(
					el('div', {
						className: 'tka-nav-tree-empty',
						textContent: 'This menu is empty. Add pages, posts, or custom links from the left panel.',
					})
				);
				return;
			}

			const rows = getVisibleTreeRows();
			const list = el('ul', { className: 'tka-nav-tree-list', role: 'tree' });

			for (const { item, isMatch } of rows) {
				const fullIdx = byUid.get(item.uid).idx;
				const depth = getDepth(state.items, item.uid, byUid);
				const itemHasChildren = hasChildren(state.items, fullIdx);
				const isCollapsed = state.collapsedUids.has(item.uid);
				const isSelected = state.selectedUid === item.uid;
				const siblings = getSiblings(state.items, item.parent_uid);
				const sibIdx = siblings.findIndex((s) => s.uid === item.uid);

				const guides = el('div', { className: 'tka-nav-indent-guides' });
				for (let d = 0; d < depth; d++) {
					guides.appendChild(el('span', { className: 'tka-nav-indent-step' }));
				}

				const row = el('li', {
					className:
						'tka-nav-row' +
						(isSelected ? ' is-selected' : '') +
						(isMatch ? ' is-match' : ''),
					draggable: !state.treeSearch,
					role: 'treeitem',
					tabindex: isSelected ? '0' : '-1',
					dataset: { uid: item.uid },
					onclick: (e) => {
						if (e.target.closest('button, input')) return;
						state.selectedUid = item.uid;
						renderCenterPanel();
						renderRightPanel();
						renderLeftPanel();
					},
					ondragstart: (e) => {
						dragUid = item.uid;
						row.classList.add('is-dragging');
						e.dataTransfer.effectAllowed = 'move';
						e.dataTransfer.setData('text/plain', item.uid);
					},
					ondragend: () => {
						dragUid = '';
						row.classList.remove('is-dragging');
						clearDropIndicators();
					},
					ondragover: (e) => {
						if (!dragUid || dragUid === item.uid) return;
						e.preventDefault();
						e.dataTransfer.dropEffect = 'move';
						clearDropIndicators();
						const pos = computeDropPosition(row, e.clientY);
						row.classList.add('drop-' + pos);
					},
					ondragleave: () => {
						row.classList.remove('drop-before', 'drop-after', 'drop-inside');
					},
					ondrop: (e) => {
						e.preventDefault();
						const pos = computeDropPosition(row, e.clientY);
						clearDropIndicators();
						if (dragUid && dragUid !== item.uid) {
							moveSubtree(dragUid, item.uid, pos);
						}
					},
				});

				row.appendChild(guides);

				row.appendChild(
					el('input', {
						type: 'checkbox',
						checked: state.checkedUids.has(item.uid),
						'aria-label': 'Select ' + item.title,
						onchange: (e) => {
							if (e.target.checked) state.checkedUids.add(item.uid);
							else state.checkedUids.delete(item.uid);
							renderCenterPanel();
						},
					})
				);

				row.appendChild(
					el('span', {
						className: 'tka-nav-drag-handle',
						title: 'Drag to reorder or nest',
						textContent: '⋮⋮',
					})
				);

				if (itemHasChildren) {
					row.appendChild(
						el('button', {
							type: 'button',
							className: 'tka-nav-collapse-btn',
							title: isCollapsed ? 'Expand' : 'Collapse',
							textContent: isCollapsed ? '▸' : '▾',
							onclick: () => {
								if (isCollapsed) state.collapsedUids.delete(item.uid);
								else state.collapsedUids.add(item.uid);
								renderTreeBody();
							},
						})
					);
				} else {
					row.appendChild(el('span', { className: 'tka-nav-collapse-spacer' }));
				}

				row.appendChild(
					el('span', {
						className: 'tka-nav-row-title',
						textContent: item.title || '(no label)',
					})
				);

				if (itemHasChildren && isCollapsed) {
					row.appendChild(
						el('span', {
							className: 'tka-nav-badge tka-nav-badge-count',
							textContent: '+' + countDescendants(state.items, fullIdx),
						})
					);
				}

				if (item.is_invalid) {
					row.appendChild(
						el('span', {
							className: 'tka-nav-badge tka-nav-badge-warn',
							title: 'Referenced page or term no longer exists',
							textContent: 'Missing target',
						})
					);
				} else {
					row.appendChild(
						el('span', {
							className: 'tka-nav-badge',
							textContent: item.type_label || item.type,
						})
					);
				}

				row.appendChild(
					el('div', { className: 'tka-nav-row-actions' }, [
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action',
							disabled: !item.parent_uid,
							title: 'Outdent (Shift+Tab)',
							textContent: '←',
							onclick: () => outdentItem(item.uid),
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action',
							disabled: sibIdx <= 0,
							title: 'Indent under previous item (Tab)',
							textContent: '→',
							onclick: () => indentItem(item.uid),
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action',
							disabled: sibIdx <= 0,
							title: 'Move up',
							textContent: '↑',
							onclick: () => moveItemStep(item.uid, -1),
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action',
							disabled: sibIdx >= siblings.length - 1,
							title: 'Move down',
							textContent: '↓',
							onclick: () => moveItemStep(item.uid, 1),
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action',
							title: 'Duplicate item',
							textContent: '⧉',
							onclick: () => duplicateItem(item.uid),
						}),
						el('button', {
							type: 'button',
							className: 'tka-nav-row-action is-danger',
							title: 'Remove item',
							textContent: '×',
							onclick: () => removeUids([item.uid]),
						}),
					])
				);

				list.appendChild(row);
			}

			body.appendChild(list);
		}

		renderTreeBody();

		centerPanelEl.appendChild(
			el('div', { className: 'tka-nav-shortcuts' }, [
				el('span', null, [el('span', { className: 'tka-nav-kbd', textContent: '↑/↓' }), ' Select']),
				el('span', null, [el('span', { className: 'tka-nav-kbd', textContent: 'Tab' }), ' / ', el('span', { className: 'tka-nav-kbd', textContent: 'Shift+Tab' }), ' Nest']),
				el('span', null, [el('span', { className: 'tka-nav-kbd', textContent: '←/→' }), ' Collapse']),
				el('span', null, [el('span', { className: 'tka-nav-kbd', textContent: 'Cmd/Ctrl+Z' }), ' Undo']),
				el('span', null, [el('span', { className: 'tka-nav-kbd', textContent: 'Cmd/Ctrl+S' }), ' Save']),
			])
		);
	}

	function renderRightPanel() {
		if (!rightPanelEl) return;
		rightPanelEl.innerHTML = '';

		rightPanelEl.appendChild(
			el('div', { className: 'tka-nav-panel-header' }, [
				el('h2', { className: 'tka-nav-panel-title', textContent: 'Item Inspector' }),
			])
		);

		const body = el('div', { className: 'tka-nav-panel-body' });
		rightPanelEl.appendChild(body);

		const item = state.items.find((i) => i.uid === state.selectedUid);
		if (!item) {
			body.appendChild(
				el('div', {
					className: 'tka-nav-inspector-empty',
					textContent: 'Select any item in the menu tree to edit its label, parent, URL, CSS classes, and attributes.',
				})
			);
			return;
		}

		const updateField = (key, value) => {
			if (!state.dirty) pushHistory();
			item[key] = value;
			state.dirty = true;
			renderTopBar();
			// Update row title live without losing input focus
			const rowTitle = document.querySelector('.tka-nav-row[data-uid="' + CSS.escape(item.uid) + '"] .tka-nav-row-title');
			if (rowTitle && key === 'title') {
				rowTitle.textContent = value || '(no label)';
			}
		};

		// Label
		body.appendChild(
			el('div', { className: 'tka-nav-form-field' }, [
				el('label', { textContent: 'Navigation Label' }),
				el('input', {
					type: 'text',
					className: 'tka-nav-input',
					value: item.title,
					oninput: (e) => updateField('title', e.target.value),
				}),
				item.original_title && item.original_title !== item.title
					? el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' }, [
							el('span', { className: 'tka-nav-form-hint', textContent: 'Original: ' + item.original_title }),
							el('button', {
								type: 'button',
								className: 'tka-nav-btn tka-nav-btn-sm',
								textContent: 'Reset',
								onclick: () => {
									pushHistory();
									item.title = item.original_title;
									render();
								},
							}),
					  ])
					: null,
			])
		);

		// URL
		if (item.type === 'custom') {
			body.appendChild(
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'URL' }),
					el('input', {
						type: 'text',
						className: 'tka-nav-input',
						value: item.url,
						oninput: (e) => updateField('url', e.target.value),
					}),
				])
			);
		} else {
			body.appendChild(
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'Target (' + (item.type_label || item.type) + ')' }),
					el('div', { style: 'display:flex;gap:6px;align-items:center;' }, [
						el('a', {
							href: item.url || '#',
							target: '_blank',
							rel: 'noopener noreferrer',
							className: 'tka-nav-form-hint',
							style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
							textContent: item.url || '(no URL)',
						}),
						item.edit_link
							? el('a', {
									href: item.edit_link,
									target: '_blank',
									rel: 'noopener noreferrer',
									className: 'tka-nav-btn tka-nav-btn-sm',
									textContent: 'Edit',
							  })
							: null,
					]),
				])
			);
		}

		// Parent selector (makes moving across large menus effortless)
		const byUid = buildIndexMap(state.items);
		const parentOptions = [el('option', { value: '', selected: !item.parent_uid, textContent: '— Top Level —' })];
		for (const candidate of state.items) {
			if (candidate.uid === item.uid || isDescendant(state.items, candidate.uid, item.uid)) {
				continue;
			}
			const d = getDepth(state.items, candidate.uid, byUid);
			parentOptions.push(
				el('option', {
					value: candidate.uid,
					selected: item.parent_uid === candidate.uid,
					textContent: '— '.repeat(d) + (candidate.title || '(no label)'),
				})
			);
		}

		body.appendChild(
			el('div', { className: 'tka-nav-form-field' }, [
				el('label', { textContent: 'Parent Item' }),
				el(
					'select',
					{
						className: 'tka-nav-select',
						onchange: (e) => reparentItem(item.uid, e.target.value),
					},
					parentOptions
				),
			])
		);

		// Target _blank
		body.appendChild(
			el('label', { className: 'tka-nav-checkbox-row' }, [
				el('input', {
					type: 'checkbox',
					checked: item.target === '_blank',
					onchange: (e) => {
						pushHistory();
						item.target = e.target.checked ? '_blank' : '';
						renderTopBar();
					},
				}),
				'Open link in a new tab',
			])
		);

		// CSS Classes
		body.appendChild(
			el('div', { className: 'tka-nav-form-field' }, [
				el('label', { textContent: 'CSS Classes (optional)' }),
				el('input', {
					type: 'text',
					className: 'tka-nav-input',
					placeholder: 'e.g. btn btn-primary',
					value: item.classes,
					oninput: (e) => updateField('classes', e.target.value),
				}),
			])
		);

		// Advanced toggle
		body.appendChild(
			el('div', { className: 'tka-nav-inspector-section' }, [
				el('button', {
					type: 'button',
					className: 'tka-nav-btn tka-nav-btn-sm',
					textContent: state.showAdvanced ? '▾ Hide Advanced Fields' : '▸ Show Advanced Fields',
					onclick: () => {
						state.showAdvanced = !state.showAdvanced;
						renderRightPanel();
					},
				}),
			])
		);

		if (state.showAdvanced) {
			body.appendChild(
				el('div', { className: 'tka-nav-form-field', style: 'margin-top:12px;' }, [
					el('label', { textContent: 'Title Attribute' }),
					el('input', {
						type: 'text',
						className: 'tka-nav-input',
						value: item.attr_title,
						oninput: (e) => updateField('attr_title', e.target.value),
					}),
				])
			);

			body.appendChild(
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'Link Relationship (XFN)' }),
					el('input', {
						type: 'text',
						className: 'tka-nav-input',
						placeholder: 'e.g. nofollow',
						value: item.xfn,
						oninput: (e) => updateField('xfn', e.target.value),
					}),
				])
			);

			body.appendChild(
				el('div', { className: 'tka-nav-form-field' }, [
					el('label', { textContent: 'Description' }),
					el('textarea', {
						className: 'tka-nav-textarea',
						rows: 3,
						value: item.description,
						oninput: (e) => updateField('description', e.target.value),
					}),
				])
			);
		}

		// Footer actions
		body.appendChild(
			el('div', { className: 'tka-nav-inspector-section', style: 'display:flex;gap:8px;' }, [
				el('button', {
					type: 'button',
					className: 'tka-nav-btn',
					style: 'flex:1;',
					textContent: 'Duplicate',
					onclick: () => duplicateItem(item.uid),
				}),
				el('button', {
					type: 'button',
					className: 'tka-nav-btn tka-nav-btn-danger',
					style: 'flex:1;',
					textContent: 'Remove Item',
					onclick: () => removeUids([item.uid]),
				}),
			])
		);
	}

	function renderToast() {
		if (!toastHostEl) return;
		toastHostEl.innerHTML = '';
		if (!state.toast) return;
		toastHostEl.appendChild(
			el('div', {
				className: 'tka-nav-toast' + (state.toast.isError ? ' is-error' : ''),
				role: 'status',
				textContent: state.toast.message,
			})
		);
	}

	function render() {
		if (!ensureShell()) return;
		renderTopBar();
		renderMetaBar();
		renderLeftPanel();
		renderCenterPanel();
		renderRightPanel();
		renderToast();
	}

	// Global Keyboard Shortcuts
	document.addEventListener('keydown', (e) => {
		const isMod = e.metaKey || e.ctrlKey;
		if (isMod && e.key.toLowerCase() === 's') {
			e.preventDefault();
			saveCurrentMenu();
			return;
		}
		if (isMod && e.key.toLowerCase() === 'z') {
			const tag = document.activeElement?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA') return;
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
			return;
		}

		// Tree keyboard navigation when not typing in a field
		const tag = document.activeElement?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
		if (!state.items.length) return;

		const visible = getVisibleTreeRows();
		const selIdx = visible.findIndex((r) => r.item.uid === state.selectedUid);

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			const next = visible[Math.min(visible.length - 1, selIdx + 1)];
			if (next) {
				state.selectedUid = next.item.uid;
				renderCenterPanel();
				renderRightPanel();
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const prev = visible[Math.max(0, selIdx <= 0 ? 0 : selIdx - 1)];
			if (prev) {
				state.selectedUid = prev.item.uid;
				renderCenterPanel();
				renderRightPanel();
			}
		} else if (state.selectedUid) {
			if (e.key === 'Tab') {
				e.preventDefault();
				if (e.shiftKey) outdentItem(state.selectedUid);
				else indentItem(state.selectedUid);
			} else if (e.key === 'ArrowRight') {
				state.collapsedUids.delete(state.selectedUid);
				renderCenterPanel();
			} else if (e.key === 'ArrowLeft') {
				const fullIdx = state.items.findIndex((i) => i.uid === state.selectedUid);
				if (fullIdx >= 0 && hasChildren(state.items, fullIdx)) {
					state.collapsedUids.add(state.selectedUid);
					renderCenterPanel();
				}
			} else if (e.key === 'Backspace' || e.key === 'Delete') {
				e.preventDefault();
				removeUids([state.selectedUid]);
			}
		}
	});

	window.addEventListener('beforeunload', (e) => {
		if (state.dirty) {
			e.preventDefault();
			e.returnValue = '';
		}
	});

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', loadInitial);
	} else {
		loadInitial();
	}
})();
