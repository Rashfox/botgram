import { SETTINGS } from './config/settings.js';
import { installLogger } from './services/logger.js';
import { startScheduler, stopScheduler } from './botController.js';
import { startControlServer } from './server.js';

installLogger();

async function bootstrap() {
  startScheduler();

  if (SETTINGS.api.enabled) {
    try {
      await startControlServer();
    } catch (err) {
      console.error('[ControlAPI] Gagal menyalakan API monitoring:', err.message);
    }
  }
}

// Penanganan sinyal keluar dan uncaught exception agar proses tertutup rapi
process.on('SIGINT', () => {
  console.log('\n[Process] Menangkap sinyal SIGINT. Menghentikan bot dengan aman...');
  stopScheduler();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n[Process] Menangkap sinyal SIGTERM. Menghentikan bot dengan aman...');
  stopScheduler();
  process.exit(0);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process] Unhandled Rejection pada:', promise, 'alasan:', reason);
});

void bootstrap();
