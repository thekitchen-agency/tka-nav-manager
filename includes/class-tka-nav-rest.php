<?php
/**
 * REST API controller for TKA Navigation Manager.
 *
 * @package TKA_Nav_Manager
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Handles REST API endpoints for reading and saving WordPress navigation menus.
 */
class TKA_Nav_Rest {

	/**
	 * REST namespace.
	 */
	public const NAMESPACE = 'tka-nav/v1';

	/**
	 * Allowed menu item types.
	 */
	private const ALLOWED_TYPES = array(
		'custom',
		'post_type',
		'taxonomy',
		'post_type_archive',
	);

	/**
	 * Register REST routes.
	 */
	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	/**
	 * Register all plugin REST API routes.
	 */
	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/menus',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_menus' ),
					'permission_callback' => array( $this, 'check_permission' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_menu' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'name' => array(
							'required'          => true,
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/menus/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_menu' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'id' => array(
							'required'          => true,
							'type'              => 'integer',
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/menus/(?P<id>\d+)/items',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_menu_items' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'id' => array(
							'required'          => true,
							'type'              => 'integer',
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/menus/(?P<id>\d+)/save',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'save_menu' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'id' => array(
							'required'          => true,
							'type'              => 'integer',
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sources',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_sources' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'source'   => array(
							'type'              => 'string',
							'default'           => 'post_type:page',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'search'   => array(
							'type'              => 'string',
							'default'           => '',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'page'     => array(
							'type'              => 'integer',
							'default'           => 1,
							'sanitize_callback' => 'absint',
						),
						'per_page' => array(
							'type'              => 'integer',
							'default'           => 50,
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);
	}

	/**
	 * Capability check matching WordPress core nav-menus.php.
	 *
	 * @return bool|WP_Error
	 */
	public function check_permission(): bool|WP_Error {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error(
				'tka_nav_forbidden',
				__( 'You do not have permission to manage navigation menus.', 'tka-nav-manager' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}
		return true;
	}

	/**
	 * List all menus and registered theme locations.
	 *
	 * @return WP_REST_Response
	 */
	public function get_menus(): WP_REST_Response {
		$menus               = wp_get_nav_menus();
		$registered_location = get_registered_nav_menus();
		$assigned_locations  = get_nav_menu_locations();

		$menu_list = array();
		foreach ( $menus as $menu ) {
			$locations_for_menu = array();
			foreach ( $assigned_locations as $loc_slug => $assigned_menu_id ) {
				if ( (int) $assigned_menu_id === (int) $menu->term_id && isset( $registered_location[ $loc_slug ] ) ) {
					$locations_for_menu[] = $loc_slug;
				}
			}

			$menu_list[] = array(
				'id'        => (int) $menu->term_id,
				'name'      => $menu->name,
				'slug'      => $menu->slug,
				'count'     => (int) $menu->count,
				'locations' => $locations_for_menu,
			);
		}

		$locations_list = array();
		foreach ( $registered_location as $slug => $label ) {
			$locations_list[] = array(
				'slug'        => $slug,
				'label'       => $label,
				'assigned_id' => isset( $assigned_locations[ $slug ] ) ? (int) $assigned_locations[ $slug ] : 0,
			);
		}

		return new WP_REST_Response(
			array(
				'menus'     => $menu_list,
				'locations' => $locations_list,
			),
			200
		);
	}

	/**
	 * Create a new navigation menu.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_menu( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$name = trim( (string) $request->get_param( 'name' ) );
		if ( '' === $name ) {
			return new WP_Error(
				'tka_nav_empty_name',
				__( 'Menu name cannot be empty.', 'tka-nav-manager' ),
				array( 'status' => 400 )
			);
		}

		$menu_id = wp_create_nav_menu( $name );
		if ( is_wp_error( $menu_id ) ) {
			return new WP_Error(
				'tka_nav_create_failed',
				$menu_id->get_error_message(),
				array( 'status' => 400 )
			);
		}

		$menu = wp_get_nav_menu_object( $menu_id );

		return new WP_REST_Response(
			array(
				'id'        => (int) $menu_id,
				'name'      => $menu ? $menu->name : $name,
				'slug'      => $menu ? $menu->slug : '',
				'count'     => 0,
				'locations' => array(),
			),
			201
		);
	}

	/**
	 * Delete a navigation menu.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_menu( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$menu_id = (int) $request->get_param( 'id' );
		$menu    = wp_get_nav_menu_object( $menu_id );

		if ( ! $menu ) {
			return new WP_Error(
				'tka_nav_not_found',
				__( 'Menu not found.', 'tka-nav-manager' ),
				array( 'status' => 404 )
			);
		}

		$deleted = wp_delete_nav_menu( $menu_id );
		if ( is_wp_error( $deleted ) || ! $deleted ) {
			return new WP_Error(
				'tka_nav_delete_failed',
				__( 'Could not delete menu.', 'tka-nav-manager' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( array( 'deleted' => true, 'id' => $menu_id ), 200 );
	}

	/**
	 * Get all items for a specific menu.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_menu_items( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$menu_id = (int) $request->get_param( 'id' );
		$menu    = wp_get_nav_menu_object( $menu_id );

		if ( ! $menu ) {
			return new WP_Error(
				'tka_nav_not_found',
				__( 'Menu not found.', 'tka-nav-manager' ),
				array( 'status' => 404 )
			);
		}

		$raw_items = wp_get_nav_menu_items(
			$menu_id,
			array(
				'post_status' => 'any',
				'orderby'     => 'menu_order',
				'order'       => 'ASC',
			)
		);

		$items = array();
		if ( is_array( $raw_items ) ) {
			foreach ( $raw_items as $item ) {
				$items[] = $this->format_menu_item( $item );
			}
		}

		return new WP_REST_Response(
			array(
				'menu_id' => $menu_id,
				'name'    => $menu->name,
				'items'   => $items,
			),
			200
		);
	}

	/**
	 * Format a WP_Post nav_menu_item into a clean array for the UI.
	 *
	 * @param WP_Post $item Decorated nav menu item post.
	 * @return array<string, mixed>
	 */
	private function format_menu_item( WP_Post $item ): array {
		$original_title = '';
		$edit_link      = '';
		$type_label     = __( 'Custom', 'tka-nav-manager' );

		if ( 'post_type' === $item->type ) {
			$post_type_obj = get_post_type_object( $item->object );
			$type_label    = $post_type_obj ? $post_type_obj->labels->singular_name : $item->object;
			$target_post   = get_post( (int) $item->object_id );
			if ( $target_post ) {
				$original_title = $target_post->post_title;
				$edit_link      = (string) get_edit_post_link( $target_post->ID, 'raw' );
			}
		} elseif ( 'taxonomy' === $item->type ) {
			$tax_obj    = get_taxonomy( $item->object );
			$type_label = $tax_obj ? $tax_obj->labels->singular_name : $item->object;
			$term       = get_term( (int) $item->object_id, $item->object );
			if ( $term && ! is_wp_error( $term ) ) {
				$original_title = $term->name;
				$edit_link      = (string) get_edit_term_link( $term->term_id, $item->object );
			}
		} elseif ( 'post_type_archive' === $item->type ) {
			$post_type_obj  = get_post_type_object( $item->object );
			$type_label     = __( 'Archive', 'tka-nav-manager' );
			$original_title = $post_type_obj ? $post_type_obj->labels->archives : $item->object;
		}

		$classes = is_array( $item->classes )
			? trim( implode( ' ', array_filter( $item->classes ) ) )
			: trim( (string) $item->classes );

		return array(
			'id'             => (int) $item->ID,
			'parent_id'      => (int) $item->menu_item_parent,
			'order'          => (int) $item->menu_order,
			'title'          => (string) $item->title,
			'original_title' => (string) $original_title,
			'url'            => (string) $item->url,
			'type'           => (string) $item->type,
			'type_label'     => (string) $type_label,
			'object'         => (string) $item->object,
			'object_id'      => (int) $item->object_id,
			'target'         => '_blank' === $item->target ? '_blank' : '',
			'classes'        => $classes,
			'attr_title'     => (string) $item->attr_title,
			'description'    => (string) $item->description,
			'xfn'            => (string) $item->xfn,
			'is_invalid'     => ! empty( $item->_invalid ),
			'edit_link'      => $edit_link,
		);
	}

	/**
	 * Batch save a menu's name, locations, items, and deletions.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function save_menu( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$menu_id = (int) $request->get_param( 'id' );
		$menu    = wp_get_nav_menu_object( $menu_id );

		if ( ! $menu ) {
			return new WP_Error(
				'tka_nav_not_found',
				__( 'Menu not found.', 'tka-nav-manager' ),
				array( 'status' => 404 )
			);
		}

		$body        = $request->get_json_params();
		$items       = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
		$deleted_ids = isset( $body['deleted_ids'] ) && is_array( $body['deleted_ids'] ) ? $body['deleted_ids'] : array();

		if ( count( $items ) > 2000 ) {
			return new WP_Error(
				'tka_nav_too_many_items',
				__( 'Menu exceeds the maximum allowed item limit (2000).', 'tka-nav-manager' ),
				array( 'status' => 400 )
			);
		}

		// Verify ownership of all existing item IDs and deleted IDs before mutating anything.
		foreach ( $deleted_ids as $del_id ) {
			$del_id = absint( $del_id );
			if ( $del_id > 0 && ! $this->item_belongs_to_menu( $del_id, $menu_id ) ) {
				return new WP_Error(
					'tka_nav_invalid_item',
					__( 'Attempted to delete an item that does not belong to this menu.', 'tka-nav-manager' ),
					array( 'status' => 403 )
				);
			}
		}

		$normalized_items = array();
		$keys_seen        = array();

		foreach ( $items as $index => $raw_item ) {
			if ( ! is_array( $raw_item ) ) {
				return new WP_Error( 'tka_nav_invalid_payload', __( 'Invalid item payload.', 'tka-nav-manager' ), array( 'status' => 400 ) );
			}

			$item_id = isset( $raw_item['id'] ) ? absint( $raw_item['id'] ) : 0;
			$temp_id = isset( $raw_item['temp_id'] ) ? sanitize_text_field( (string) $raw_item['temp_id'] ) : '';

			if ( $item_id > 0 && ! $this->item_belongs_to_menu( $item_id, $menu_id ) ) {
				return new WP_Error(
					'tka_nav_invalid_item',
					__( 'Attempted to modify an item that does not belong to this menu.', 'tka-nav-manager' ),
					array( 'status' => 403 )
				);
			}

			$node_key = $item_id > 0 ? 'id:' . $item_id : 'temp:' . ( '' !== $temp_id ? $temp_id : (string) $index );
			if ( isset( $keys_seen[ $node_key ] ) ) {
				return new WP_Error( 'tka_nav_duplicate_item', __( 'Duplicate item key in payload.', 'tka-nav-manager' ), array( 'status' => 400 ) );
			}
			$keys_seen[ $node_key ] = true;

			$type = isset( $raw_item['type'] ) ? sanitize_key( (string) $raw_item['type'] ) : 'custom';
			if ( ! in_array( $type, self::ALLOWED_TYPES, true ) ) {
				return new WP_Error( 'tka_nav_invalid_type', __( 'Invalid menu item type.', 'tka-nav-manager' ), array( 'status' => 400 ) );
			}

			$parent_id      = isset( $raw_item['parent_id'] ) ? absint( $raw_item['parent_id'] ) : 0;
			$parent_temp_id = isset( $raw_item['parent_temp_id'] ) ? sanitize_text_field( (string) $raw_item['parent_temp_id'] ) : '';

			$parent_key = '';
			if ( $parent_id > 0 ) {
				if ( ! $this->item_belongs_to_menu( $parent_id, $menu_id ) ) {
					return new WP_Error( 'tka_nav_invalid_parent', __( 'Invalid parent item.', 'tka-nav-manager' ), array( 'status' => 400 ) );
				}
				$parent_key = 'id:' . $parent_id;
			} elseif ( '' !== $parent_temp_id ) {
				$parent_key = 'temp:' . $parent_temp_id;
			}

			$normalized_items[] = array(
				'node_key'       => $node_key,
				'parent_key'     => $parent_key,
				'id'             => $item_id,
				'temp_id'        => $temp_id,
				'parent_id'      => $parent_id,
				'parent_temp_id' => $parent_temp_id,
				'type'           => $type,
				'object'         => isset( $raw_item['object'] ) ? sanitize_key( (string) $raw_item['object'] ) : 'custom',
				'object_id'      => isset( $raw_item['object_id'] ) ? absint( $raw_item['object_id'] ) : 0,
				'title'          => isset( $raw_item['title'] ) ? sanitize_text_field( (string) $raw_item['title'] ) : '',
				'url'            => isset( $raw_item['url'] ) ? $this->sanitize_menu_url( (string) $raw_item['url'] ) : '',
				'target'         => ( isset( $raw_item['target'] ) && '_blank' === $raw_item['target'] ) ? '_blank' : '',
				'classes'        => $this->sanitize_classes( isset( $raw_item['classes'] ) ? (string) $raw_item['classes'] : '' ),
				'attr_title'     => isset( $raw_item['attr_title'] ) ? sanitize_text_field( (string) $raw_item['attr_title'] ) : '',
				'description'    => isset( $raw_item['description'] ) ? sanitize_textarea_field( (string) $raw_item['description'] ) : '',
				'xfn'            => isset( $raw_item['xfn'] ) ? sanitize_text_field( (string) $raw_item['xfn'] ) : '',
			);
		}

		// Validate there are no cycles or dangling parent references in the tree.
		$parent_map = array();
		foreach ( $normalized_items as $item ) {
			if ( '' !== $item['parent_key'] && ! isset( $keys_seen[ $item['parent_key'] ] ) ) {
				return new WP_Error( 'tka_nav_missing_parent', __( 'Menu item references a non-existent parent.', 'tka-nav-manager' ), array( 'status' => 400 ) );
			}
			$parent_map[ $item['node_key'] ] = $item['parent_key'];
		}

		if ( $this->has_cycle( $parent_map ) ) {
			return new WP_Error(
				'tka_nav_cycle_detected',
				__( 'Circular parent-child relationship detected in menu.', 'tka-nav-manager' ),
				array( 'status' => 400 )
			);
		}

		// 1. Rename menu if requested.
		if ( isset( $body['name'] ) ) {
			$new_name = trim( sanitize_text_field( (string) $body['name'] ) );
			if ( '' !== $new_name && $new_name !== $menu->name ) {
				$updated_menu = wp_update_nav_menu_object( $menu_id, array( 'menu-name' => $new_name ) );
				if ( is_wp_error( $updated_menu ) ) {
					return new WP_Error( 'tka_nav_rename_failed', $updated_menu->get_error_message(), array( 'status' => 400 ) );
				}
			}
		}

		// 2. Delete removed items.
		foreach ( $deleted_ids as $del_id ) {
			$del_id = absint( $del_id );
			if ( $del_id > 0 ) {
				wp_delete_post( $del_id, true );
			}
		}

		// 3. Pass 1: Create/update all items and record temp_id -> real_id mapping.
		$temp_to_real_id = array();
		$saved_items     = array();

		foreach ( $normalized_items as $position => $item ) {
			$resolved_parent_id = $item['parent_id'];
			if ( 0 === $resolved_parent_id && '' !== $item['parent_temp_id'] && isset( $temp_to_real_id[ $item['parent_temp_id'] ] ) ) {
				$resolved_parent_id = $temp_to_real_id[ $item['parent_temp_id'] ];
			}

			$args = array(
				'menu-item-object-id'   => $item['object_id'],
				'menu-item-object'      => 'custom' === $item['type'] ? 'custom' : $item['object'],
				'menu-item-parent-id'   => $resolved_parent_id,
				'menu-item-position'    => $position + 1,
				'menu-item-type'        => $item['type'],
				'menu-item-title'       => $item['title'],
				'menu-item-url'         => $item['url'],
				'menu-item-description' => $item['description'],
				'menu-item-attr-title'  => $item['attr_title'],
				'menu-item-target'      => $item['target'],
				'menu-item-classes'     => $item['classes'],
				'menu-item-xfn'         => $item['xfn'],
				'menu-item-status'      => 'publish',
			);

			$real_id = wp_update_nav_menu_item( $menu_id, $item['id'], $args );
			if ( is_wp_error( $real_id ) ) {
				return new WP_Error( 'tka_nav_item_save_failed', $real_id->get_error_message(), array( 'status' => 500 ) );
			}

			if ( '' !== $item['temp_id'] ) {
				$temp_to_real_id[ $item['temp_id'] ] = (int) $real_id;
			}

			$item['real_id']            = (int) $real_id;
			$item['resolved_parent_id'] = $resolved_parent_id;
			$saved_items[]              = $item;
		}

		// 4. Pass 2: Resolve any parent_temp_id that appeared after its child in order.
		foreach ( $saved_items as $item ) {
			if ( 0 === $item['resolved_parent_id'] && '' !== $item['parent_temp_id'] && isset( $temp_to_real_id[ $item['parent_temp_id'] ] ) ) {
				update_post_meta(
					$item['real_id'],
					'_menu_item_menu_item_parent',
					(string) $temp_to_real_id[ $item['parent_temp_id'] ]
				);
			}
		}

		// 5. Update theme locations if provided.
		if ( isset( $body['locations'] ) && is_array( $body['locations'] ) ) {
			$registered_locations = array_keys( get_registered_nav_menus() );
			$requested_locations  = array_map( 'sanitize_key', $body['locations'] );
			$valid_requested      = array_intersect( $requested_locations, $registered_locations );

			$current_mods = get_theme_mod( 'nav_menu_locations', array() );
			if ( ! is_array( $current_mods ) ) {
				$current_mods = array();
			}

			foreach ( $registered_locations as $loc_slug ) {
				if ( in_array( $loc_slug, $valid_requested, true ) ) {
					$current_mods[ $loc_slug ] = $menu_id;
				} elseif ( isset( $current_mods[ $loc_slug ] ) && (int) $current_mods[ $loc_slug ] === $menu_id ) {
					$current_mods[ $loc_slug ] = 0;
				}
			}

			set_theme_mod( 'nav_menu_locations', $current_mods );
		}

		// Return fresh state so the UI has all real IDs and updated menu counts.
		$fresh_items_response = $this->get_menu_items( $request );
		$fresh_menus_response = $this->get_menus();

		return new WP_REST_Response(
			array(
				'saved' => true,
				'menu'  => $fresh_items_response->get_data(),
				'meta'  => $fresh_menus_response->get_data(),
			),
			200
		);
	}

	/**
	 * Fetch available content sources (post types, taxonomies, archives) for the Add Items panel.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response
	 */
	public function get_sources( WP_REST_Request $request ): WP_REST_Response {
		$source   = (string) $request->get_param( 'source' );
		$search   = (string) $request->get_param( 'search' );
		$page     = max( 1, (int) $request->get_param( 'page' ) );
		$per_page = min( 100, max( 1, (int) $request->get_param( 'per_page' ) ) );

		$available_sources = $this->get_available_source_tabs();
		$items             = array();
		$total             = 0;

		if ( str_starts_with( $source, 'post_type:' ) ) {
			$post_type = sanitize_key( substr( $source, strlen( 'post_type:' ) ) );
			$pt_obj    = get_post_type_object( $post_type );

			if ( $pt_obj && $pt_obj->show_in_nav_menus ) {
				$is_hierarchical = is_post_type_hierarchical( $post_type ) && '' === $search;
				$query_args      = array(
					'post_type'      => $post_type,
					'post_status'    => 'publish',
					'posts_per_page' => $is_hierarchical ? 200 : $per_page,
					'paged'          => $is_hierarchical ? 1 : $page,
					's'              => $search,
					'orderby'        => $is_hierarchical ? array( 'menu_order' => 'ASC', 'title' => 'ASC' ) : 'date',
					'order'          => $is_hierarchical ? 'ASC' : 'DESC',
					'no_found_rows'  => false,
				);

				$query = new WP_Query( $query_args );
				$total = (int) $query->found_posts;

				if ( $is_hierarchical && ! empty( $query->posts ) ) {
					$items = $this->build_hierarchical_post_list( $query->posts, $post_type );
				} else {
					foreach ( $query->posts as $post ) {
						$items[] = array(
							'type'      => 'post_type',
							'object'    => $post_type,
							'object_id' => (int) $post->ID,
							'title'     => '' !== $post->post_title ? $post->post_title : sprintf( '#%d', $post->ID ),
							'url'       => (string) get_permalink( $post->ID ),
							'depth'     => 0,
						);
					}
				}
			}
		} elseif ( str_starts_with( $source, 'taxonomy:' ) ) {
			$taxonomy = sanitize_key( substr( $source, strlen( 'taxonomy:' ) ) );
			$tax_obj  = get_taxonomy( $taxonomy );

			if ( $tax_obj && $tax_obj->show_in_nav_menus ) {
				$terms = get_terms(
					array(
						'taxonomy'   => $taxonomy,
						'hide_empty' => false,
						'search'     => $search,
						'number'     => $per_page,
						'offset'     => ( $page - 1 ) * $per_page,
					)
				);

				if ( ! is_wp_error( $terms ) ) {
					foreach ( $terms as $term ) {
						$term_link = get_term_link( $term );
						$items[]   = array(
							'type'      => 'taxonomy',
							'object'    => $taxonomy,
							'object_id' => (int) $term->term_id,
							'title'     => $term->name,
							'url'       => is_wp_error( $term_link ) ? '' : (string) $term_link,
							'depth'     => 0,
						);
					}
					$total = count( $items );
				}
			}
		} elseif ( 'archives' === $source ) {
			$post_types = get_post_types(
				array(
					'show_in_nav_menus' => true,
					'has_archive'       => true,
				),
				'objects'
			);
			foreach ( $post_types as $pt_obj ) {
				$label = $pt_obj->labels->archives ? $pt_obj->labels->archives : $pt_obj->labels->name;
				if ( '' !== $search && false === stripos( $label, $search ) ) {
					continue;
				}
				$items[] = array(
					'type'      => 'post_type_archive',
					'object'    => $pt_obj->name,
					'object_id' => 0,
					'title'     => $label,
					'url'       => (string) get_post_type_archive_link( $pt_obj->name ),
					'depth'     => 0,
				);
			}
			$total = count( $items );
		}

		return new WP_REST_Response(
			array(
				'tabs'  => $available_sources,
				'items' => $items,
				'total' => $total,
			),
			200
		);
	}

	/**
	 * Build available source tabs from registered post types & taxonomies.
	 *
	 * @return array<int, array<string, string>>
	 */
	private function get_available_source_tabs(): array {
		$tabs       = array();
		$post_types = get_post_types( array( 'show_in_nav_menus' => true ), 'objects' );

		// Put Pages and Posts first if available.
		$ordered_keys = array_unique( array_merge( array( 'page', 'post' ), array_keys( $post_types ) ) );
		foreach ( $ordered_keys as $pt_key ) {
			if ( ! isset( $post_types[ $pt_key ] ) ) {
				continue;
			}
			$pt_obj = $post_types[ $pt_key ];
			$tabs[] = array(
				'id'    => 'post_type:' . $pt_obj->name,
				'label' => $pt_obj->labels->name,
			);
		}

		$taxonomies = get_taxonomies( array( 'show_in_nav_menus' => true ), 'objects' );
		foreach ( $taxonomies as $tax_obj ) {
			$tabs[] = array(
				'id'    => 'taxonomy:' . $tax_obj->name,
				'label' => $tax_obj->labels->name,
			);
		}

		$archive_types = get_post_types(
			array(
				'show_in_nav_menus' => true,
				'has_archive'       => true,
			),
			'objects'
		);
		if ( ! empty( $archive_types ) ) {
			$tabs[] = array(
				'id'    => 'archives',
				'label' => __( 'Archives', 'tka-nav-manager' ),
			);
		}

		return $tabs;
	}

	/**
	 * Order hierarchical posts in parent-child tree order with depth.
	 *
	 * @param array<int, WP_Post> $posts     Flat posts array.
	 * @param string              $post_type Post type slug.
	 * @return array<int, array<string, mixed>>
	 */
	private function build_hierarchical_post_list( array $posts, string $post_type ): array {
		$children_by_parent = array();
		$posts_by_id        = array();

		foreach ( $posts as $post ) {
			$posts_by_id[ (int) $post->ID ]                     = $post;
			$children_by_parent[ (int) $post->post_parent ][] = $post;
		}

		$result  = array();
		$visited = array();

		$walk = function ( int $parent_id, int $depth ) use ( &$walk, &$children_by_parent, &$result, &$visited, $post_type ): void {
			if ( empty( $children_by_parent[ $parent_id ] ) ) {
				return;
			}
			foreach ( $children_by_parent[ $parent_id ] as $post ) {
				$pid = (int) $post->ID;
				if ( isset( $visited[ $pid ] ) ) {
					continue;
				}
				$visited[ $pid ] = true;
				$result[]        = array(
					'type'      => 'post_type',
					'object'    => $post_type,
					'object_id' => $pid,
					'title'     => '' !== $post->post_title ? $post->post_title : sprintf( '#%d', $pid ),
					'url'       => (string) get_permalink( $pid ),
					'depth'     => $depth,
				);
				$walk( $pid, min( $depth + 1, 8 ) );
			}
		};

		$walk( 0, 0 );

		// Include any orphaned posts whose parent wasn't in the published/fetched set.
		foreach ( $posts as $post ) {
			$pid = (int) $post->ID;
			if ( ! isset( $visited[ $pid ] ) ) {
				$result[] = array(
					'type'      => 'post_type',
					'object'    => $post_type,
					'object_id' => $pid,
					'title'     => '' !== $post->post_title ? $post->post_title : sprintf( '#%d', $pid ),
					'url'       => (string) get_permalink( $pid ),
					'depth'     => 0,
				);
			}
		}

		return $result;
	}

	/**
	 * Verify a post is a nav_menu_item belonging to the given menu term.
	 *
	 * @param int $item_id Post ID.
	 * @param int $menu_id Menu term ID.
	 * @return bool
	 */
	private function item_belongs_to_menu( int $item_id, int $menu_id ): bool {
		if ( 'nav_menu_item' !== get_post_type( $item_id ) ) {
			return false;
		}
		return is_object_in_term( $item_id, 'nav_menu', $menu_id );
	}

	/**
	 * Detect cycles in a parent map.
	 *
	 * @param array<string, string> $parent_map Map of node_key => parent_key.
	 * @return bool
	 */
	private function has_cycle( array $parent_map ): bool {
		foreach ( $parent_map as $node => $parent ) {
			$visited = array( $node => true );
			$cursor  = $parent;
			while ( '' !== $cursor ) {
				if ( isset( $visited[ $cursor ] ) ) {
					return true;
				}
				$visited[ $cursor ] = true;
				$cursor             = $parent_map[ $cursor ] ?? '';
			}
		}
		return false;
	}

	/**
	 * Sanitize menu item URL while allowing relative paths and hash links.
	 *
	 * @param string $url Raw URL input.
	 * @return string
	 */
	private function sanitize_menu_url( string $url ): string {
		$url = trim( $url );
		if ( '' === $url ) {
			return '';
		}
		if ( '#' === $url || str_starts_with( $url, '#' ) ) {
			return sanitize_text_field( $url );
		}
		// Reject dangerous protocols explicitly before esc_url_raw.
		if ( preg_match( '/^\s*(javascript|data|vbscript):/i', $url ) ) {
			return '';
		}
		return esc_url_raw( $url );
	}

	/**
	 * Sanitize space-separated CSS class names.
	 *
	 * @param string $raw_classes Raw class string.
	 * @return string
	 */
	private function sanitize_classes( string $raw_classes ): string {
		$parts = preg_split( '/\s+/', trim( $raw_classes ) );
		if ( ! is_array( $parts ) ) {
			return '';
		}
		$clean = array_filter( array_map( 'sanitize_html_class', $parts ) );
		return implode( ' ', $clean );
	}
}
