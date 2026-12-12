<?php
/**
 * CLI-only integration & security verification for TKA Navigation Manager.
 * Run with: ddev wp eval-file web/app/plugins/tka-nav-manager/tests/verify-plugin.php
 */

if ( 'cli' !== php_sapi_name() && ! defined( 'WP_CLI' ) ) {
	exit;
}

$GLOBALS['tka_failures'] = 0;
$GLOBALS['tka_passes']   = 0;

function tka_assert( bool $condition, string $label ): void {
	if ( $condition ) {
		$GLOBALS['tka_passes']++;
		echo "[PASS] {$label}\n";
	} else {
		$GLOBALS['tka_failures']++;
		echo "[FAIL] {$label}\n";
	}
}

function tka_dispatch( string $method, string $route, array $json_body = array(), array $query_params = array() ): WP_REST_Response {
	$request = new WP_REST_Request( $method, $route );
	if ( ! empty( $query_params ) ) {
		$request->set_query_params( $query_params );
	}
	if ( ! empty( $json_body ) ) {
		$request->set_header( 'Content-Type', 'application/json' );
		$request->set_body( wp_json_encode( $json_body ) );
	}
	return rest_do_request( $request );
}

// 1. Unauthenticated checks (user 0)
wp_set_current_user( 0 );
tka_assert( 401 === tka_dispatch( 'GET', '/tka-nav/v1/menus' )->get_status(), 'Unauthenticated GET /menus returns 401' );
tka_assert( 401 === tka_dispatch( 'POST', '/tka-nav/v1/menus', array( 'name' => 'Hack' ) )->get_status(), 'Unauthenticated POST /menus returns 401' );
tka_assert( 401 === tka_dispatch( 'GET', '/tka-nav/v1/sources' )->get_status(), 'Unauthenticated GET /sources returns 401' );

// 2. Low-privilege user check (Subscriber)
$sub_id = wp_insert_user(
	array(
		'user_login' => 'tka_test_sub_' . wp_rand( 1000, 9999 ),
		'user_pass'  => wp_generate_password(),
		'role'       => 'subscriber',
	)
);
wp_set_current_user( $sub_id );
tka_assert( 403 === tka_dispatch( 'GET', '/tka-nav/v1/menus' )->get_status(), 'Subscriber GET /menus returns 403' );
tka_assert( 403 === tka_dispatch( 'POST', '/tka-nav/v1/menus', array( 'name' => 'Hack' ) )->get_status(), 'Subscriber POST /menus returns 403' );
wp_delete_user( $sub_id );

// 3. Admin user checks
$admins = get_users( array( 'role' => 'administrator', 'number' => 1 ) );
tka_assert( ! empty( $admins ), 'Found administrator user for testing' );
wp_set_current_user( $admins[0]->ID );

$menus_res = tka_dispatch( 'GET', '/tka-nav/v1/menus' );
tka_assert( 200 === $menus_res->get_status(), 'Admin GET /menus returns 200' );

$sources_res = tka_dispatch( 'GET', '/tka-nav/v1/sources', array(), array( 'source' => 'post_type:page' ) );
tka_assert( 200 === $sources_res->get_status() && is_array( $sources_res->get_data()['tabs'] ), 'Admin GET /sources returns 200 with tabs' );

// 4. Create temporary test menu
$create_res = tka_dispatch( 'POST', '/tka-nav/v1/menus', array( 'name' => '__TKA_TEST_MENU__' ) );
tka_assert( 201 === $create_res->get_status(), 'Admin POST /menus creates menu (201)' );
$test_menu_id = (int) $create_res->get_data()['id'];
tka_assert( $test_menu_id > 0, 'Created menu has valid ID' );

// 5. Batch save 3-level nested tree + out-of-order parent_temp_id + XSS payload sanitization
$save_res = tka_dispatch(
	'POST',
	'/tka-nav/v1/menus/' . $test_menu_id . '/save',
	array(
		'name'  => '__TKA_TEST_MENU_RENAMED__',
		'items' => array(
			array(
				'id'             => 0,
				'temp_id'        => 'p1',
				'parent_id'      => 0,
				'parent_temp_id' => '',
				'type'           => 'custom',
				'object'         => 'custom',
				'object_id'      => 0,
				'title'          => '<script>alert(1)</script>Top Parent',
				'url'            => 'https://example.com/top',
				'target'         => '_blank',
				'classes'        => 'nav-top evil"onload=alert(1)',
			),
			array(
				'id'             => 0,
				'temp_id'        => 'c1',
				'parent_id'      => 0,
				'parent_temp_id' => 'p1',
				'type'           => 'custom',
				'object'         => 'custom',
				'object_id'      => 0,
				'title'          => 'Child Item',
				'url'            => 'javascript:alert(1)',
				'target'         => '_self',
				'classes'        => 'child-cls',
			),
			array(
				'id'             => 0,
				'temp_id'        => 'g1',
				'parent_id'      => 0,
				'parent_temp_id' => 'c1',
				'type'           => 'custom',
				'object'         => 'custom',
				'object_id'      => 0,
				'title'          => 'Grandchild Item',
				'url'            => '#section-2',
				'target'         => '',
				'classes'        => '',
			),
		),
	)
);
tka_assert( 200 === $save_res->get_status(), 'Batch save 3-level nested menu returns 200' );

$saved_items = wp_get_nav_menu_items( $test_menu_id );
tka_assert( is_array( $saved_items ) && 3 === count( $saved_items ), 'wp_get_nav_menu_items returns all 3 saved items' );
tka_assert( 'Top Parent' === $saved_items[0]->title, 'Script tag stripped from title' );
tka_assert( '' === $saved_items[1]->url, 'javascript: URL stripped to empty string' );
tka_assert( '#section-2' === $saved_items[2]->url, 'Hash anchor URL preserved' );
tka_assert( (int) $saved_items[1]->menu_item_parent === (int) $saved_items[0]->ID, 'Child parent ID matches Top Parent ID' );
tka_assert( (int) $saved_items[2]->menu_item_parent === (int) $saved_items[1]->ID, 'Grandchild parent ID matches Child ID' );
tka_assert( '_blank' === $saved_items[0]->target, 'Target _blank preserved' );
tka_assert( '' === $saved_items[1]->target, 'Non-allowlisted target _self rejected to empty' );

// Verify wp_nav_menu renders cleanly with standard WordPress internals
$rendered_html = wp_nav_menu(
	array(
		'menu' => $test_menu_id,
		'echo' => false,
	)
);
tka_assert( is_string( $rendered_html ) && str_contains( $rendered_html, 'Grandchild Item' ) && ! str_contains( $rendered_html, '<script>' ), 'wp_nav_menu() renders nested HTML safely' );

// 6. Security: Cycle detection
$cycle_res = tka_dispatch(
	'POST',
	'/tka-nav/v1/menus/' . $test_menu_id . '/save',
	array(
		'items' => array(
			array(
				'id'        => (int) $saved_items[0]->ID,
				'parent_id' => (int) $saved_items[1]->ID,
				'type'      => 'custom',
				'title'     => 'A',
				'url'       => '#',
			),
			array(
				'id'        => (int) $saved_items[1]->ID,
				'parent_id' => (int) $saved_items[0]->ID,
				'type'      => 'custom',
				'title'     => 'B',
				'url'       => '#',
			),
		),
	)
);
tka_assert( 400 === $cycle_res->get_status() && 'tka_nav_cycle_detected' === $cycle_res->get_data()['code'], 'Cycle detection rejects circular parent-child (400)' );

// 7. Security: IDOR check (attempt to delete/modify an item from another menu or non-menu post)
$other_menus = wp_get_nav_menus( array( 'exclude' => array( $test_menu_id ) ) );
if ( ! empty( $other_menus ) ) {
	$other_items = wp_get_nav_menu_items( $other_menus[0]->term_id );
	if ( ! empty( $other_items ) ) {
		$foreign_item_id = (int) $other_items[0]->ID;
		$idor_del_res    = tka_dispatch(
			'POST',
			'/tka-nav/v1/menus/' . $test_menu_id . '/save',
			array(
				'items'       => array(),
				'deleted_ids' => array( $foreign_item_id ),
			)
		);
		tka_assert( 403 === $idor_del_res->get_status(), 'IDOR: Rejects deleting item belonging to another menu (403)' );
		tka_assert( 'publish' === get_post_status( $foreign_item_id ), 'IDOR: Foreign menu item remains intact' );
	}
}

// 8. Security: Invalid menu item type
$bad_type_res = tka_dispatch(
	'POST',
	'/tka-nav/v1/menus/' . $test_menu_id . '/save',
	array(
		'items' => array(
			array(
				'id'    => 0,
				'type'  => 'evil_type',
				'title' => 'Bad',
				'url'   => '#',
			),
		),
	)
);
tka_assert( 400 === $bad_type_res->get_status(), 'Rejects invalid menu item type (400)' );

// 9. Delete test menu & verify cleanup
$del_res = tka_dispatch( 'DELETE', '/tka-nav/v1/menus/' . $test_menu_id );
tka_assert( 200 === $del_res->get_status(), 'DELETE /menus/{id} removes test menu (200)' );
tka_assert( false === wp_get_nav_menu_object( $test_menu_id ), 'Test menu no longer exists in DB' );

echo "\nSummary: {$GLOBALS['tka_passes']} passed, {$GLOBALS['tka_failures']} failed.\n";
if ( $GLOBALS['tka_failures'] > 0 ) {
	exit( 1 );
}
