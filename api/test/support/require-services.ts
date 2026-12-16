import { connect } from 'node:net';

/** Fails the `int` run at once, with the fix, when Compose services are down. */
const services = [
  { name: 'Postgres', port: 55301 },
  { name: 'AIStor', port: 55307 },
];

function reachable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: 'localhost', port, timeout: 2000 });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

export default async function requireServices(): Promise<void> {
  const down: string[] = [];
  for (const { name, port } of services) {
    if (!(await reachable(port))) down.push(`${name} (port ${port})`);
  }
  if (down.length > 0) {
    throw new Error(
      `Services are down: ${down.join(', ')}. Run docker compose up -d --wait from the repository root.`,
    );
  }
}
