import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "jobspipe-test-home-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData"), XDG_CONFIG_HOME: join(home, ".config") });
for (const name of ["JOBSPIPE_API_KEY", "JOBSPIPE_BASE_URL", "JOBSPIPE_NO_HISTORY"]) delete process.env[name];
process.env.JOBSPIPE_BASE_URL = "http://127.0.0.1:9";
