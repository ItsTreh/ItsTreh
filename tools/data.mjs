// Everything the panels show, from GitHub (GraphQL) and the repos' own history (git).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const LOGIN = "ItsTreh";
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

async function gql(query, tries = 4) {
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${TOKEN}`, "content-type": "application/json", "user-agent": "profile-build" },
    body: JSON.stringify({ query }),
  });
  if (!r.ok && tries > 1) { await new Promise(res => setTimeout(res, 3000)); return gql(query, tries - 1); }
  const j = await r.json();
  if (j.errors) throw new Error(JSON.stringify(j.errors));
  return j.data;
}
async function pages(fn) {
  const out = []; let after = null;
  do { const p = await fn(after ? `, after:"${after}"` : ""); out.push(...p.nodes); after = p.pageInfo.hasNextPage ? p.pageInfo.endCursor : null; } while (after);
  return out;
}

/** The raw data, as fetched. */
export async function fetchRaw() {
  const u = (await gql(`{ user(login:"${LOGIN}") { id createdAt followers{totalCount}
    repositories(ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false, first:100){ totalCount nodes{ name stargazerCount languages(first:20){ edges{ size node{ name } } } } }
    contributionsCollection { totalCommitContributions totalPullRequestReviewContributions
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }`)).user;
  const prs = await pages(a => gql(`{ user(login:"${LOGIN}"){ pullRequests(first:100${a}){ pageInfo{hasNextPage endCursor} nodes{ createdAt mergedAt closedAt state additions deletions changedFiles } } } }`).then(d => d.user.pullRequests));
  const repos = u.repositories.nodes.filter(r => r.name !== LOGIN);
  const commits = [];
  for (const r of repos) {
    // Line counts from GitHub; the local time of day from git, which keeps each commit's own offset.
    const hist = await pages(a => gql(`{ repository(owner:"${LOGIN}", name:"${r.name}"){ defaultBranchRef{ target{ ... on Commit{ history(first:40, author:{id:"${u.id}"}${a}){ pageInfo{hasNextPage endCursor} nodes{ oid additions deletions } } } } } } }`)
      .then(d => d.repository.defaultBranchRef.target.history));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repo-"));
    execFileSync("git", ["clone", "-q", "--bare", "--filter=tree:0", `https://github.com/${LOGIN}/${r.name}.git`, dir]);
    const local = new Map(execFileSync("git", ["-C", dir, "log", "--format=%H %aI"], { encoding: "utf8" }).trim().split("\n").map(l => l.split(" ")));
    fs.rmSync(dir, { recursive: true, force: true });
    for (const c of hist) if (local.has(c.oid)) commits.push({ repo: r.name, at: local.get(c.oid), add: c.additions, del: c.deletions });
  }
  return { ...u, prs, commits };
}
