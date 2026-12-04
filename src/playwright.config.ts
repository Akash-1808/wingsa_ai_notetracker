import { defineConfig, devices } from "@playwright/test";

// Mock providers everywhere except the whisper spec: e2e never needs keys, a GPU or a model download.
const mockEnv = {
  STT_PROVIDER: "mock",
  LLM_PROVIDER: "mock",
  STORAGE: "file",
  DATA_DIR: ".data-e2e",
  PUBLIC_BASE_URL: "http://localhost:3000",
};

// Second stack: the real WebSocket client against the scripted stt-server (scripts/run-stt-fake.mjs).
const E2E_SECRET = "e2e-only-secret-e2e-only-secret-e2e-only-secret";
const whisperEnv = {
  STT_PROVIDER: "whisper",
  LLM_PROVIDER: "mock",
  STORAGE: "file",
  DATA_DIR: ".data-e2e",
  WHISPER_WS_URL: "ws://localhost:8766/ws",
  STT_TOKEN_SECRET: E2E_SECRET,
  PUBLIC_BASE_URL: "http://localhost:3001",
};

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm run build && npm run start -- -p 3000",
      url: "http://localhost:3000/api/health",
      timeout: 240_000,
      reuseExistingServer: !process.env.CI,
      env: mockEnv,
    },
    {
      command: "npm run start -- -p 3001",
      url: "http://localhost:3001/api/health",
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
      env: whisperEnv,
    },
    {
      command: "node scripts/run-stt-fake.mjs",
      url: "http://localhost:8766/health",
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
      env: { STT_TOKEN_SECRET: E2E_SECRET, ALLOWED_ORIGINS: "http://localhost:3001", STT_FAKE_PORT: "8766" },
    },
  ],
});
