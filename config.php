<?php
/**
 * Configuration File
 * J Hospital - AI Chatbot Configuration
 */

// ============================================
// GROQ API Configuration
// ============================================
// Get your free API key from: https://console.groq.com/keys
// The key comes from the environment, never from this file.
define('GROQ_API_KEY', getenv('GROQ_API_KEY') ?: '');

// ============================================
// MySQL Database Configuration
// ============================================
define('DB_HOST', 'localhost');
define('DB_USER', 'root');
define('DB_PASSWORD', '');
define('DB_NAME', 'hospital_management');

// ============================================
// Session Configuration
// ============================================
define('SESSION_MAX_MESSAGES', 20);
define('MAX_MESSAGE_LENGTH', 2000);