// cPanel/Passenger startup shim: the application itself uses native ES modules.
import('./src/server.js').catch((error) => {
  console.error('Application startup failed:', error);
  process.exit(1);
});
