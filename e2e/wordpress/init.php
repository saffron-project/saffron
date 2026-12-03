<?php
require '/var/www/html/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
require_once ABSPATH . 'wp-admin/includes/misc.php';
$site = getenv('CONTRACT_SITE');
if (!is_blog_installed()) {
    wp_install('Saffron contract', 'author', 'contract@example.com', true, '', 'contract-login');
}
update_option('home', $site);
update_option('siteurl', $site);
$wp_rewrite->set_permalink_structure(getenv('PRETTY_LINKS') === '1' ? '/%postname%/' : '');
$wp_rewrite->flush_rules(true);
$user = get_user_by('login', 'author');
WP_Application_Passwords::delete_all_application_passwords($user->ID);
$result = WP_Application_Passwords::create_new_application_password($user->ID, array('name' => 'Saffron contract'));
if (is_wp_error($result)) { fwrite(STDERR, $result->get_error_message()); exit(1); }
echo $result[0];
