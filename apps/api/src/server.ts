import { buildApp } from './app.js';

async function main() {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '0.0.0.0';

  const { app } = await buildApp({ logger: true });

  try {
    await app.listen({ port, host });
    console.log(`SafeReturn API listening on http://${host}:${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
