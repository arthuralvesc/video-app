import { createSign, type KeyObject } from 'node:crypto';

// A fixed RSA key pair for tests only: the API trusts it only when it is
// passed as CLERK_JWT_KEY, which the unit tests and the e2e server do.
export const testJwtPublicKey = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAw8VyzTADiIstwvxgxsQ4
W+iEuipcTSbu6KLVwqskF6y/YcsVh7dFXwizdK5hWi1Lwe5rL2f3GgpZDMqjv1Ca
GX5FJnq6wDeAjqy5+oX8AYE3SoXbTpW0mXxTfG+GonLY2BmHf1ITGuxB1dzZr5Zk
rh5IegpYVGy0zqLkHeGT41brBdpqEbs8VZ8Rhe14IG1gD55DiYprjmus6xZFSSDw
SbqiykNFXDSzMScaZ1qpK8q+I/mE2a7pTfQezgc6HVyr3bNkjFEDjgEmPHDD60vE
3K23BIMDaU027bkDtSh02i2TLK3UhphzrPyecjbPxiuSDXPK6f/wPiRQtb/U6MEx
rwIDAQAB
-----END PUBLIC KEY-----
`;

const testJwtPrivateKey = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDDxXLNMAOIiy3C
/GDGxDhb6IS6KlxNJu7ootXCqyQXrL9hyxWHt0VfCLN0rmFaLUvB7msvZ/caClkM
yqO/UJoZfkUmerrAN4COrLn6hfwBgTdKhdtOlbSZfFN8b4aictjYGYd/UhMa7EHV
3NmvlmSuHkh6ClhUbLTOouQd4ZPjVusF2moRuzxVnxGF7XggbWAPnkOJimuOa6zr
FkVJIPBJuqLKQ0VcNLMxJxpnWqkryr4j+YTZrulN9B7OBzodXKvds2SMUQOOASY8
cMPrS8TcrbcEgwNpTTbtuQO1KHTaLZMsrdSGmHOs/J5yNs/GK5INc8rp//A+JFC1
v9TowTGvAgMBAAECggEAELU0tNigrJIS6pMHIApAtG4AidzcpMRVBmtYlUpthExn
caKskzkWcA5k4RPoK2iLOyFXFM7UKBedqE77sPO25cRrhWWwXirpIK69bpPpwSfJ
1A/e0B2hsf8KJv1jqaXl5hzY/go/UYBmpqhjDFkS/Z3dr0tbuiokN4XFCdx7IR80
bk7OD7f6nVZouZrv1BGqoK34QFd9BXAjJ8gQciNWidPvxNqmxIoRCHElQVOIuQoL
RbZRgor2wTjidZJJ9p15GZat66/T2qlt4UGo/cie0pTtrIpCKuytzDGnnddLY84B
OHVXCR+WGmmtlrhurvEmuAD8o6RjoTsvmLvm9WZ0BQKBgQDu59z1amXk2ZRw4IOb
LNR6I/cEw1bhSE48pBimDh+br/Qv8q9evr9hIiIVqs2hvtAtOEacIt8bJDzDnfak
h86W1DFPLUDZpIqzf/G03xgBtDMpyRSOo8/hGOkcUMQfIhFizbwDEIGuaadNfcOU
M/OcyGjfFiwo2aZYK3VdFW5btQKBgQDRx3lFFvrqSwNTBud1mjFy2J+sZQsSAjM6
gEjtJRdYcBJ18uQRvLBQn8hJquqI/2KeLLgEeuRnTSLNCQy1H8yKewFaw9ZuMaEU
xug+EkjVqbL/WJ7i/ij4gwXn8wAgNZgA7ouus1bM3GQXn/MqJWhcOusFPzHwQIxO
BvgDETleUwKBgCHl7lk4LpsJMGHPyXy0ILXv8nXPjb1LeCZslj7BlESP89L12WJV
KGyM3k86vBCuNXWlHYe7/vIn8yNCf6OazXpjQ1fbsO7wxOlxRweF/C8JtZTBPlR6
890ZnsHwx9MvD054qKu6pNvti9qX9K9Lq85cNV0qFTv6nfq2t+FsUAtdAoGBAMN+
UwMRwU8qDLUJEBZGVaKjQVoU59Ymersf5dYp5LGj73A/pE7rOpxH6wzL3LlC1hJ1
th9mrwedmLrenhsEwUakDsUZD/GtCmIkYzXFMF79QDQ50AfVtzSwVYasrAdYKolj
xIRP2KodEKH7i05RggnBVleTZuRwItBsKiAhowbFAoGBALYqjmbGtJG4U2Orwhpd
q+dqun/Cxr38XIsRkPg0KcjnIhUEYynBguQ2n3M6VW/vavnjvPpEOoKr3yJnie8l
gQK4ENUYipOVDoEUNedqyWG7PRVbm1SgnOX9WBzjllJwggBbUCSU3qzdRcj9ANAt
pQgOXSyShCC0ZD7Q3MIRT+xz
-----END PRIVATE KEY-----
`;

/** The default authorized party: the local web origin (settings default). */
export const testWebOrigin = 'http://localhost:3000';

export interface TestTokenClaims {
  sub?: string;
  /** `null` leaves the claim out. */
  azp?: string | null;
  /** Seconds since the epoch. */
  exp?: number;
  nbf?: number;
  /** Signs with this key instead of the test private key. */
  key?: KeyObject | string;
}

/** A Clerk-style session token (RS256), signed offline. */
export function signTestToken(claims: TestTokenClaims = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const { key = testJwtPrivateKey, azp = testWebOrigin, ...rest } = claims;
  const payload = {
    sub: 'user_test',
    iat: now - 10,
    nbf: now - 10,
    exp: now + 60,
    ...(azp === null ? {} : { azp }),
    ...rest,
  };
  // `cat` marks a Clerk session token; @clerk/backend refuses any other kind.
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: 'test',
    cat: 'cl_B7d4PD111AAA',
  };
  const encode = (part: object) =>
    Buffer.from(JSON.stringify(part)).toString('base64url');
  const body = `${encode(header)}.${encode(payload)}`;
  const signature = createSign('RSA-SHA256')
    .update(body)
    .sign(key, 'base64url');
  return `${body}.${signature}`;
}
