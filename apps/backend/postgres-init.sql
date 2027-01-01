-- The postgres image runs this once, on an empty data directory: the two logins and the database. Neither login is a
-- superuser. The start of the server gives its login the rights on the tables.

-- A statement that fails would be printed with its text, which holds a password.
\set VERBOSITY terse
SET log_min_error_statement = panic;

-- Read from the secret files, and quoted by psql as a literal where `:'name'` stands.
\set owner_password `cat /run/secrets/owner_password`
\set server_password `cat /run/secrets/server_password`

CREATE ROLE threshold_owner LOGIN PASSWORD :'owner_password';
CREATE ROLE threshold_server LOGIN PASSWORD :'server_password';
CREATE DATABASE threshold OWNER threshold_owner;

REVOKE ALL ON DATABASE threshold FROM PUBLIC;
GRANT CONNECT ON DATABASE threshold TO threshold_server;
