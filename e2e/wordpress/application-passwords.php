<?php
// 仅测试容器：允许通过本机 HTTP 测试应用密码。
add_filter('wp_is_application_passwords_available', '__return_true');
