<?php
/**
 * Plugin Name:       TKA Navigation Manager
 * Plugin URI:        https://github.com/thekitchen-agency/tka-nav-manager
 * Description:       Modern, tree-based navigation menu manager that replaces the default WordPress Menus UI while keeping all WordPress menu internals intact.
 * Version:           1.0.1
 * Requires at least: 6.0
 * Requires PHP:      8.1
 * Author:            The Kitchen Agency
 * Author URI:        https://thekitchen.agency
 * License:           GPL-2.0-or-later
 * Text Domain:       tka-nav-manager
 *
 * @package TKA_Nav_Manager
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'TKA_NAV_MANAGER_VERSION', '1.0.1' );
define( 'TKA_NAV_MANAGER_FILE', __FILE__ );
define( 'TKA_NAV_MANAGER_PATH', plugin_dir_path( __FILE__ ) );
define( 'TKA_NAV_MANAGER_URL', plugin_dir_url( __FILE__ ) );

require_once TKA_NAV_MANAGER_PATH . 'includes/class-tka-nav-rest.php';
require_once TKA_NAV_MANAGER_PATH . 'includes/class-tka-nav-admin.php';

/**
 * Bootstrap the plugin.
 */
function tka_nav_manager_init(): void {
	if ( is_admin() ) {
		$admin = new TKA_Nav_Admin();
		$admin->register();
	}

	$rest = new TKA_Nav_Rest();
	$rest->register();
}
add_action( 'plugins_loaded', 'tka_nav_manager_init' );
