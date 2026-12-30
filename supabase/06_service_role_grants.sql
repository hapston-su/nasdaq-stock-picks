-- 06: let the site's server functions (service_role) read and write the tables.
-- Needed on Supabase projects where new tables are not automatically shared with the Data API.
-- Safe to run more than once. The service_role key only lives in Netlify, never in the browser.
grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
