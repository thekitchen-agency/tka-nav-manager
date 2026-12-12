<?php
/**
 * Admin page and menu override controller for TKA Navigation Manager.
 *
 * @package TKA_Nav_Manager
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Integrates TKA Navigation Manager into WordPress Appearance -> Menus.
 */
class TKA_Nav_Admin {

	/**
	 * Admin page slug.
	 */
	public const PAGE_SLUG = 'tka-nav-manager';

	/**
	 * Hook into WordPress admin.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'register_admin_page' ), 99 );
		add_action( 'load-nav-menus.php', array( $this, 'maybe_redirect_classic_menus' ) );
		add_action( 'admin_notices', array( $this, 'render_classic_notice' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_assets' ) );
	}

	/**
	 * Register the menu manager page under Appearance and point Menus to it.
	 */
	public function register_admin_page(): void {
		add_theme_page(
			__( 'Navigation Manager', 'tka-nav-manager' ),
			__( 'Menus', 'tka-nav-manager' ),
			'edit_theme_options',
			self::PAGE_SLUG,
			array( $this, 'render_page' )
		);

		// Remove the duplicate core "Menus" entry so Appearance only shows one "Menus" link.
		remove_submenu_page( 'themes.php', 'nav-menus.php' );
	}

	/**
	 * Redirect direct visits to nav-menus.php unless ?classic=1 is explicitly requested.
	 */
	public function maybe_redirect_classic_menus(): void {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return;
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		if ( isset( $_GET['classic'] ) && '1' === $_GET['classic'] ) {
			return;
		}

		// Preserve menu query arg if present (e.g. from theme customizer or other links).
		$target = admin_url( 'themes.php?page=' . self::PAGE_SLUG );
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		if ( isset( $_GET['menu'] ) ) {
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended
			$menu_id = absint( $_GET['menu'] );
			if ( $menu_id > 0 ) {
				$target = add_query_arg( 'menu', $menu_id, $target );
			}
		}

		wp_safe_redirect( $target );
		exit;
	}

	/**
	 * Show a convenient return banner when viewing classic nav-menus.php?classic=1.
	 */
	public function render_classic_notice(): void {
		$screen = get_current_screen();
		if ( ! $screen || 'nav-menus' !== $screen->id ) {
			return;
		}

		$url = admin_url( 'themes.php?page=' . self::PAGE_SLUG );
		printf(
			'<div class="notice notice-info is-dismissible"><p>%s <a href="%s" class="button button-secondary" style="margin-left:8px;">%s</a></p></div>',
			esc_html__( 'You are viewing the classic WordPress Menus screen.', 'tka-nav-manager' ),
			esc_url( $url ),
			esc_html__( 'Open Navigation Manager', 'tka-nav-manager' )
		);
	}

	/**
	 * Enqueue styles and scripts only on our admin page.
	 *
	 * @param string $hook_suffix Current admin page hook.
	 */
	public function enqueue_assets( string $hook_suffix ): void {
		if ( 'appearance_page_' . self::PAGE_SLUG !== $hook_suffix ) {
			return;
		}

		wp_enqueue_style(
			'tka-nav-manager-admin',
			TKA_NAV_MANAGER_URL . 'assets/css/admin.css',
			array(),
			TKA_NAV_MANAGER_VERSION
		);

		wp_enqueue_script(
			'tka-nav-manager-admin',
			TKA_NAV_MANAGER_URL . 'assets/js/admin.js',
			array(),
			TKA_NAV_MANAGER_VERSION,
			true
		);

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$initial_menu_id = isset( $_GET['menu'] ) ? absint( $_GET['menu'] ) : 0;

		wp_localize_script(
			'tka-nav-manager-admin',
			'tkaNavManagerConfig',
			array(
				'restUrl'       => esc_url_raw( rest_url( TKA_Nav_Rest::NAMESPACE ) ),
				'nonce'         => wp_create_nonce( 'wp_rest' ),
				'classicUrl'    => esc_url_raw( admin_url( 'nav-menus.php?classic=1' ) ),
				'initialMenuId' => $initial_menu_id,
				'i18n'          => array(
					'appTitle'       => __( 'Navigation Manager', 'tka-nav-manager' ),
					'unsavedChanges' => __( 'Unsaved changes', 'tka-nav-manager' ),
					'saved'          => __( 'Menu saved', 'tka-nav-manager' ),
					'saveMenu'       => __( 'Save Menu', 'tka-nav-manager' ),
					'saving'         => __( 'Saving…', 'tka-nav-manager' ),
					'classicView'    => __( 'Classic View', 'tka-nav-manager' ),
					'confirmDelete'  => __( 'Delete this menu permanently? This cannot be undone.', 'tka-nav-manager' ),
					'confirmLeave'   => __( 'You have unsaved menu changes. Leave without saving?', 'tka-nav-manager' ),
				),
			)
		);
	}

	/**
	 * Render the admin app root container.
	 */
	public function render_page(): void {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to access this page.', 'tka-nav-manager' ) );
		}
		echo '<div id="tka-nav-manager-root" class="tka-nav-wrap"></div>';
	}
}
