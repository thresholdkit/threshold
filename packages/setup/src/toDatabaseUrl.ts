// A URL with its password, percent-encoded, so that no value needs quoting in the file.
export const toDatabaseUrl = ({
  database,
  encrypted = false,
  host,
  password,
  port,
  user
}: {
  database: string;
  // Over TLS, with the certificate and the host name checked.
  encrypted?: boolean;
  host: string;
  password: string;
  port: number;
  user: string;
}) => {
  // An IPv6 address is written in brackets.
  const address = host.includes(":") ? `[${host}]` : host;
  const login = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`;

  const url = `postgres://${login}@${address}:${port}/${encodeURIComponent(database)}`;

  return encrypted ? `${url}?sslmode=require` : url;
};
