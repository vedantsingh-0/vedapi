import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { PrismaClient } from "@prisma/client";

// Exercise the actual policy SQL against the isolated PostgreSQL test DB.
// Only Supabase's identity helpers and messages table are simulated.
export async function checkPolicies(
  db: PrismaClient,
  sender: object,
  receiver: object,
  topic: string,
) {
  const sql = readFileSync(
    new URL("../../supabase/vedapi-realtime.sql", import.meta.url),
    "utf8",
  );
  const rollback = new Error("rollback ephemeral fixtures");
  try {
    await db.$transaction(async (tx) => {
      const exec = (s: string) => tx.$executeRawUnsafe(s);
      await exec("CREATE ROLE authenticated NOLOGIN");
      await exec("CREATE SCHEMA auth");
      await exec("CREATE SCHEMA realtime");
      await exec(
        "CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT current_setting('vedapi.test_jwt')::jsonb $$",
      );
      await exec(
        "CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('vedapi.test_topic') $$",
      );
      await exec("CREATE TABLE realtime.messages (extension text)");
      await exec(
        "INSERT INTO realtime.messages VALUES ('broadcast'), ('presence')",
      );
      await exec("ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY");
      await exec("GRANT USAGE ON SCHEMA auth,realtime TO authenticated");
      await exec("GRANT SELECT,INSERT ON realtime.messages TO authenticated");
      await exec(
        "CREATE POLICY broad ON realtime.messages FOR ALL TO authenticated USING (true) WITH CHECK (true)",
      );
      for (const statement of sql.replace(/--[^\n]*/g,"").split(
        /;(?=\s*(?:CREATE|DROP|GRANT|REVOKE|COMMIT|$))/,
      )) {
        const s = statement.trim();
        if (s && !s.endsWith("BEGIN") && s !== "COMMIT") await exec(s);
      }
      await exec("SET LOCAL ROLE authenticated");
      async function set(claims: object, name = topic) {
        await tx.$queryRaw`SELECT set_config('vedapi.test_jwt',${JSON.stringify(claims)},true), set_config('vedapi.test_topic',${name},true)`;
      }
      const visible = () =>
        tx.$queryRaw<
          { extension: string }[]
        >`SELECT extension FROM realtime.messages`;
      await set(receiver);
      expect(await visible()).toEqual([{ extension: "broadcast" }]);
      await set(receiver, topic + "-unrelated");
      expect(await visible()).toEqual([]);
      await set({ ...receiver, vedapi_actor: "other-user" });
      expect(await visible()).toEqual([]);
      await set(sender);
      expect(await visible()).toEqual([]);
      expect(
        await exec("INSERT INTO realtime.messages VALUES ('broadcast')"),
      ).toBe(1);
      await set(receiver);
      await expect(
        exec("INSERT INTO realtime.messages VALUES ('broadcast')"),
      ).rejects.toThrow();
      throw rollback;
    });
  } catch (err) {
    if (err !== rollback) throw err;
  }
}
