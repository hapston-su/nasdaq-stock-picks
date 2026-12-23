// Public settings for the browser. The Supabase "anon" key is designed to be public:
// the database's row-level security rules (supabase/schema.sql) decide what it may do.
// Never put the "service_role" key here.
window.SITE_CONFIG = {
  supabaseUrl: "",      // e.g. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "",  // Supabase > Project Settings > API > Project API keys > anon / public
};
