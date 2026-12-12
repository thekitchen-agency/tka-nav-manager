# TKA Navigation Manager

A modern, tree-based navigation menu manager for WordPress that replaces the default `Appearance → Menus` UI while keeping all WordPress menu internals (`nav_menu`, `nav_menu_item`, `nav_menu_locations`, `wp_nav_menu()`, and custom `Walker_Nav_Menu` classes) 100% intact.

## Features

- **Zero Lock-In**: Reads and writes standard WordPress menu data. Deactivating the plugin leaves every menu intact.
- **3-Column Studio UI**:
  - **Add Items**: Instant search across hierarchical Pages, Posts, custom post types, taxonomies, archives, and Custom Links. Add items to the root or directly **under the selected item**.
  - **Interactive Tree**: Drag-and-drop reordering and nesting (drop above, below, or inside), depth guide lines, expand/collapse all, live tree filtering, bulk select/delete, and **50-step Undo/Redo**.
  - **Item Inspector**: Edit labels (with original title reset), URLs, **Parent Item** dropdown (move items across large menus without dragging), `target="_blank"`, CSS classes, title attribute, XFN, and description.
- **Batch REST Save**: Saves the entire menu tree, name, deletions, and theme locations in a single JSON request, eliminating PHP `max_input_vars` truncation on large menus.
- **Keyboard Shortcuts**:
  - `↑` / `↓` — Select previous/next item
  - `Tab` / `Shift+Tab` — Indent / Outdent item
  - `←` / `→` — Collapse / Expand item
  - `Delete` / `Backspace` — Remove selected item
  - `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` — Undo / Redo
  - `Cmd/Ctrl + S` — Save menu
- **Classic View Fallback**: Includes a **Classic View** button (`nav-menus.php?classic=1`) if you ever need third-party metaboxes on the legacy screen.

## Requirements

- WordPress 6.0+
- PHP 8.1+

## Installation

1. Place `tka-nav-manager` inside `wp-content/plugins/` (or `web/app/plugins/` in Bedrock).
2. Activate **TKA Navigation Manager** in WordPress Admin or via WP-CLI:
   ```bash
   wp plugin activate tka-nav-manager
   ```
3. Open **Appearance → Menus**.

## REST API

All endpoints live under `/wp-json/tka-nav/v1/` and require `edit_theme_options`:

- `GET /menus` — List all menus and registered theme locations
- `POST /menus` — Create a new menu
- `DELETE /menus/{id}` — Delete a menu
- `GET /menus/{id}/items` — Fetch ordered menu items
- `POST /menus/{id}/save` — Batch save menu name, locations, items, and deletions
- `GET /sources` — Searchable post types, taxonomies, and archives

## License

GPL-2.0-or-later
