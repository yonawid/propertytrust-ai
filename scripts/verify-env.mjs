import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import pg from "pg";
import { GoogleGenAI, Type } from "@google/genai";

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
  return true;
}

const envLocalPath = path.resolve(process.cwd(), ".env.local");
const hasEnvLocal = loadEnvFile(envLocalPath);

console.log("=== PropertyTrust AI — Environment Verification ===\n");
console.log(`1. Node.js version: ${process.version}`);
console.log(`2. .env.local present: ${hasEnvLocal ? "YES" : "NO"}`);

// Check .gitignore protection for .env.local
try {
  execSync("git check-ignore -q .env.local", { stdio: "ignore" });
  console.log("3. .env.local ignored by Git: YES");
} catch {
  console.error("3. .env.local ignored by Git: NO — STOP AND FIX .gitignore!");
  process.exit(1);
}

const requiredVars = ["DATABASE_URL", "GEMINI_API_KEY", "WORKSPACE_COOKIE_SECRET"];
let missingVars = [];
for (const name of requiredVars) {
  const val = process.env[name] || "";
  const isPlaceholder =
    !val ||
    val.includes("YOUR_") ||
    val.includes("your_") ||
    val.includes("replace_with");
  console.log(
    `   - ${name}: ${isPlaceholder ? "MISSING / PLACEHOLDER" : `SET (length ${val.length})`}`
  );
  if (isPlaceholder) missingVars.push(name);
}

if (missingVars.length > 0) {
  console.error(
    `\nCannot verify external services until these variables are filled in .env.local: ${missingVars.join(", ")}`
  );
  process.exit(1);
}

// 4. Test Supabase PostgreSQL connection
let dbOk = false;
console.log("\n4. Testing Supabase PostgreSQL connection...");
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000,
  max: 1,
});
try {
  const res = await pool.query(
    "SELECT current_database() AS db, current_user AS usr, version() AS ver, now() AS ts"
  );
  const row = res.rows[0];
  console.log(`   OK — Connected to database "${row.db}" as "${row.usr}"`);
  console.log(`   PostgreSQL: ${row.ver.split(",")[0]}`);
  console.log(`   Server time: ${row.ts}`);
  dbOk = true;
} catch (err) {
  console.error(`   FAILED — ${err.message}`);
} finally {
  await pool.end();
}

// 5. Test Gemini API structured JSON call
let aiOk = false;
const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
console.log(`\n5. Testing Gemini API (${model}) structured JSON output...`);
try {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const response = await ai.models.generateContent({
    model,
    contents: "Return a healthcheck JSON confirming service status.",
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          status: { type: Type.STRING },
        },
        required: ["status"],
      },
    },
  });
  const parsed = JSON.parse(response.text || "{}");
  console.log(`   OK — Structured JSON response received: ${JSON.stringify(parsed)}`);
  aiOk = Boolean(parsed.status);
} catch (err) {
  console.error(`   FAILED — ${err.message}`);
}

console.log("\n=== Summary ===");
console.log(`Supabase PostgreSQL: ${dbOk ? "CONNECTED" : "FAILED"}`);
console.log(`Gemini API:          ${aiOk ? "CONNECTED" : "FAILED"}`);

if (!dbOk || !aiOk) {
  process.exit(1);
}
