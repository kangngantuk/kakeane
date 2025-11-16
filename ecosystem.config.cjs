// ecosystem.config.cjs (CJS)
const path = require('path');
const base = __dirname;
const project = path.basename(base);

module.exports = {
  apps: [
    {
      name: `app-${project}`,
      cwd: base,
      script: "app.js",
      exec_mode: "fork",
      instances: 1,
      watch: true,
      ignore_watch: [
        "RUNTIME/AGC/DB",
        "node_modules"
      ],
      max_memory_restart: "800M"
    },

    // [MOUNT:JANITOR] --- begin
    {
      name: `janitor-${project || "agc"}`,
      cwd: base,
      script: "WORKER/janitor.cjs",
      exec_mode: "fork",
      instances: 1,
      watch: false,
      autorestart: true,
      max_restarts: 10,
      exp_backoff_restart_delay: 5000,
      env: { NODE_ENV: "production" },
      time: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      max_memory_restart: "256M"
    },
    // [MOUNT:JANITOR] --- end

    {
      name: `worker-injector-${project}`,
      cwd: base,
      script: "WORKER/worker-injector.cjs",
      exec_mode: "fork",
      instances: 1,
      watch: false,
      max_memory_restart: "400M"
    }
  ,
{
  name: `worker-trends-${project}`,
  cwd: base,
  script: "WORKER/worker-trends.cjs",
  exec_mode: "fork",
  instances: 1,
  watch: false
}
]
};
