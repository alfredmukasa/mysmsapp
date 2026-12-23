try {
  require('dotenv').config({ quiet: true });
} catch {
  /* dotenv is optional; env vars can also be set directly */
}

const media = require('./media');
const { app, activeWork } = require('./app');

// Default 5050 — on macOS port 5000 is used by AirPlay Receiver (ControlCenter).
// Local development listens on this machine only; the container sets HOST=0.0.0.0.
const PORT = Number(process.env.PORT) || 5050;
const HOST = process.env.HOST || 'localhost';
const server = app.listen(PORT, HOST, () => {
  console.log(`Server running on http://${HOST}:${PORT}`);
});
server.requestTimeout = 0; // large uploads can outlast Node's 5-minute default

// Clean up any temp files abandoned by a crash.
media.sweepTemp();
setInterval(media.sweepTemp, 5 * 60 * 1000).unref();

// Let running work finish when asked to stop, within the platform's grace period.
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  server.close();
  const deadline = Date.now() + (Number(process.env.SHUTDOWN_GRACE_MS) || 10000);
  const check = () => (activeWork() === 0 || Date.now() > deadline ? process.exit(0) : setTimeout(check, 200));
  check();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
