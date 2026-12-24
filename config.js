// Public settings for the browser. This key is designed to be public:
// the database's row-level security rules (supabase/schema.sql) decide what it may do.
// Never put a secret key (sb_secret_...) or the legacy "service_role" key here.
window.SITE_CONFIG = {
  supabaseUrl: "",      // Project URL, e.g. "https://abcdefghijkl.supabase.co" (Connect button, or Project Settings > Data API)
  supabaseAnonKey: "",  // Publishable key "sb_publishable_..." (Project Settings > API Keys), or the legacy "anon" key
};
