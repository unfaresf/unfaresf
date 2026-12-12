import { consola } from 'consola';

// Log the Node version once at startup so each deploy's runtime is visible in the logs.
export default defineNitroPlugin(() => {
  consola.info(`UnfareSF server starting on Node ${process.version}`);
});
