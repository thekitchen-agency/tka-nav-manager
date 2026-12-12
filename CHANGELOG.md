# Changelog

All notable changes to **TKA Navigation Manager** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-12

### Added
- **Modern 3-Column Menu Studio (`includes/class-tka-nav-admin.php`, `assets/js/admin.js`, `assets/css/admin.css`)**:
  - Replaces `Appearance → Menus` with a fast tree-based editor while preserving a `Classic View` (`nav-menus.php?classic=1`) fallback.
  - **Left Panel (Add Items)**: Instant search across hierarchical Pages, Posts, custom post types, taxonomies, archives, and Custom Links, with multi-select and **Add to Menu** / **↳ Under Selected**.
  - **Center Panel (Menu Tree)**: Collapsible tree with depth guide lines, drag-and-drop (before, after, or nest inside), live filter/search, bulk selection & deletion, **Undo/Redo** (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`), and keyboard navigation (`↑`/`↓`, `Tab`/`Shift+Tab`, `←`/`→`, `Cmd/Ctrl+S`).
  - **Right Panel (Item Inspector)**: Edit navigation label (with original title reset), URL, **Parent Item** dropdown, new-tab toggle, CSS classes, and collapsible advanced fields (title attribute, XFN, description).
- **Batch REST API (`includes/class-tka-nav-rest.php`)**:
  - Endpoints under `/wp-json/tka-nav/v1/` (`/menus`, `/menus/{id}`, `/menus/{id}/items`, `/menus/{id}/save`, `/sources`).
  - Atomic batch save eliminates PHP `max_input_vars` limits on large menus and writes directly to standard `nav_menu`, `nav_menu_item`, and `nav_menu_locations`.
  - Strict `edit_theme_options` capability checks, IDOR ownership validation, cycle detection, and URL/input sanitization.
- **Verification Suite (`tests/verify-plugin.php`)**:
  - CLI integration and security test suite covering auth/capability checks, 3-level nested batch saves, XSS sanitization, cycle detection, and IDOR protection.
