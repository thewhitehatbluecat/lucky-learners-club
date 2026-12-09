import { ensureDemoUserAndSeed } from "../src/lib/seed-data.ts";

console.log("[seed] Seeding LifeLongLearner labeled starter data...");
const { user } = await ensureDemoUserAndSeed();
console.log(`[seed] Seed complete for user "${user.name}" (${user.email}) in Workspace ${user.workspaceId}.`);
