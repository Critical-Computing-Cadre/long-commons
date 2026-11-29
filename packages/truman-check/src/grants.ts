// Makes a commons grant for each study named, as a researcher would on its Commons page, and
// prints them. Usage: node src/grants.ts <truman url> <email> <password> <slug> [<slug> ...]

const [url, email, password, ...slugs] = process.argv.slice(2);
if (!url || !email || !password || slugs.length === 0) {
  console.error("Usage: pnpm grants <truman url> <email> <password> <slug> [<slug> ...]");
  process.exit(1);
}

const login = await fetch(`${url}/admin/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
if (!login.ok || cookie === "") {
  console.error(`Couldn't sign in to ${url} as ${email}: ${login.status}`);
  process.exit(1);
}

const listed = (await (await fetch(`${url}/admin/studies`, { headers: { cookie } })).json()) as {
  studies: { id: string; slug: string }[];
};
for (const slug of slugs) {
  const study = listed.studies.find((each) => each.slug === slug);
  if (!study) {
    console.error(`${slug}: no such study for ${email}.`);
    process.exitCode = 1;
    continue;
  }
  const made = await fetch(`${url}/admin/studies/${study.id}/commons-grants`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "long-commons" }),
  });
  if (!made.ok) {
    console.error(`${slug}: ${made.status} ${await made.text()}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`${slug} ${((await made.json()) as { token: string }).token}`);
}
