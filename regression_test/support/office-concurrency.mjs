import { createHash, randomBytes, randomUUID } from "node:crypto";

// Called with an isolated officeFixture. Only allow the test issuer's loopback
// origin and identities generated here. Never include session values in receipts.
export function participants({ origin, marker, sql }, count) {
  if (new URL(origin).hostname !== "127.0.0.1" || !/^[a-f0-9]{16}$/.test(marker) || count < 1 || count > 100)
    throw Error("Use the isolated office fixture.");
  const actors = Array.from({ length: count }, (_, i) => ({
    id: "load_" + marker + "_" + i,
    session: randomBytes(32).toString("base64url"),
    clientId: randomUUID(),
  }));
  // All sessions have independent subjects. The allowlisted fixture email is
  // shared because each identity is asserted by the same local test provider.
  const statements = actors.map(({ id, session }) => {
    const hash = createHash("sha256").update(session).digest("base64url");
    return `INSERT INTO auth_users(id,issuer,subject,email,display_name)
      VALUES ('${id}','https://fixture.example.test','${id}','collaborator@regression.example.test','Office participant');
      INSERT INTO auth_sessions(token_hash,user_id,provider_id,expires_at)
      VALUES ('${hash}','${id}','fixture',now()+interval '10 minutes');`;
  });
  sql("BEGIN;" + statements.join("\n") + "COMMIT;");
  const ids = actors.map(({ id }) => "'" + id + "'").join(",");
  const owned =
    "FROM auth_users WHERE issuer='https://fixture.example.test' AND subject=id AND id IN (" + ids + ")";
  return {
    actors,
    removeSql: "DELETE " + owned + ";",
    remaining: () => sql("SELECT count(*) " + owned),
  };
}

export function metrics(times) {
  const sorted = times.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 100].map((p) => ["p" + p, Number(sorted[Math.ceil((p * sorted.length) / 100) - 1].toFixed(2))]),
  );
}

// All responses must settle before scoped cleanup, including when a peer fails.
export async function together(work) {
  const results = await Promise.allSettled(work);
  const failure = results.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
  return results.map((r) => r.value);
}
