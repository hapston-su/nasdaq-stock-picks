// Public settings for the browser. This key is designed to be public:
// the database's row-level security rules (supabase/schema.sql) decide what it may do.
// Never put a secret key (sb_secret_...) or the legacy "service_role" key here.
window.SITE_CONFIG = {
  supabaseUrl: "https://lurcksodtycilqryknzl.supabase.co",    // Project URL, e.g. "https://abcdefghijkl.supabase.co" (Connect button, or Project Settings > Data API)
  supabaseAnonKey: "sb_publishable_zXf4LGwQUuO3HwjLfpNogQ_gpc68vS1",  // Publishable key "sb_publishable_..." (Project Settings > API Keys), or the legacy "anon" key
};
