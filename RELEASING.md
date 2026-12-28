# Releasing insight-flow

Releases are automated with [release-please](https://github.com/googleapis/release-please)
(changelog + version bump + tag + GitHub release) and a separate publish workflow
that pushes to npm via **OIDC Trusted Publishing** (no `NPM_TOKEN`, provenance attached).

```
conventional commits on main
        │
        ▼
release-please.yml ──► opens/updates a "Release PR" (bumps version, edits
        │              packages/taskflow/CHANGELOG.md, no human writing needed)
        │
   you merge it
        │
        ▼
release-please tags vX.Y.Z + creates the GitHub Release
        │              and starts the publish workflow on that tag
        ▼
release-publish.yml ──► build ──► npm publish (OIDC + provenance)
```

## One-time setup (human — do this once before the first automated publish)

1. **Register the GitHub Actions trusted publisher on npm.**
   npmjs.com → the `insight-flow` package → **Settings → Trusted Publishing** →
   *Add publisher*:
   - Repository: `Slavo775/insight-flow`
   - Workflow filename: `release-publish.yml`
   - Environment: `npm-publish`

2. **(Recommended) Add a manual approval gate.**
   GitHub → repo **Settings → Environments → `npm-publish`** → add yourself as a
   *required reviewer*. The publish job then waits for your click.

3. **Enable the free public-repo protections.**
   GitHub → **Settings → Code security** → enable *Secret scanning*,
   *Push protection*, and *Dependabot alerts*.

4. **Let the workflow open the Release PR.**
   GitHub → **Settings → Actions → General** → *Workflow permissions* → tick
   *Allow GitHub Actions to create and approve pull requests*.

No secret is needed: neither an `NPM_TOKEN`, because OIDC handles auth, nor a
personal access token, because release-please works with the default
`GITHUB_TOKEN`.

## Normal release (after setup)

1. Land normal conventional commits on `main` (`feat:`, `fix:`, etc.).
2. release-please keeps a **Release PR** open. When you're ready, **merge it**.
   Its checks wait for *Approve workflows to run*, because a workflow opened it.
3. That tags the release, publishes the GitHub Release and starts
   `release-publish.yml` on the tag. Approve the `npm-publish` environment if
   prompted.
4. Confirm: `npm view insight-flow version` shows the new version with a
   provenance badge on npmjs.com.

## Cutting the first major — v2.0.0

The jump to `2.0.0` is a deliberate major (breaking: agent composition model v2,
"everything is a module" — see the `[2.0.0]` entry in
[`packages/taskflow/CHANGELOG.md`](packages/taskflow/CHANGELOG.md)).

This first entry is **hand-written** on purpose: letting release-please generate
it would back-fill the ~90 commits between `v1.0.0` and now, which we don't want.
Because the `[2.0.0]` changelog section, `package.json` version, and
`.release-please-manifest.json` are already set to `2.0.0`, you cut this one
release **directly** (don't use `Release-As` here — that would make release-please
prepend a second, duplicate `[2.0.0]` section):

```bash
# After the pipeline PR is merged to main:
gh release create v2.0.0 \
  --target main \
  --title "v2.0.0" \
  --notes "See packages/taskflow/CHANGELOG.md [2.0.0]"
```

Publishing that release by hand triggers `release-publish.yml` → npm publish (OIDC
+ provenance). From the next change onward, release-please takes over fully: it sees
the `v2.0.0` tag as the baseline and opens normal Release PRs for `2.0.1` / `2.1.0`
/ etc.

> If `release-please.yml` opens a Release PR in the brief window between merging
> the pipeline and creating the `v2.0.0` release, just ignore/close it, create the
> `v2.0.0` release, and let the next one regenerate.
>
> For any **future** forced version jump (where release-please *is* writing the
> changelog), the `Release-As: X.Y.Z` commit footer is the right tool:
> `git commit --allow-empty -m "chore: release X.Y.Z" -m "Release-As: X.Y.Z"`.

> Note: `release-please-config.json` sets `last-release-sha` to the commit where
> this pipeline landed, so generated changelogs never back-fill pre-2.0.0 commits.

## Security notes (public repo)

- `release-publish.yml` triggers on `workflow_dispatch` (release-please.yml starts
  it on the new tag, or you by hand) **and** `release: published` — never on
  `pull_request`, so secrets / OIDC are never exposed to fork PRs. The job's
  **Guard publish ref** step (N276) refuses to publish unless the ref is the
  matching `v<version>` tag, or a manual dispatch on `main` — so a dispatch from a
  feature branch cannot ship.
- The publish job runs the test suite and a pack sanity check (required files
  present, no zero-byte binaries) **before** `npm publish` (N276).
- Workflows default to `permissions: contents: read`; jobs elevate only what they
  need (`id-token: write` for OIDC on the publish/deploy jobs, `contents: write`,
  `pull-requests: write` and `actions: write` for release-please). `docs.yml`
  grants `pages`/`id-token` on its **deploy** job only, not to the
  dependency-installing build job (N276).
- Third-party actions are pinned to a commit SHA in `ci.yml`, `docs.yml`,
  `release-publish.yml` and `release-please.yml`.
- No long-lived token is stored. `release-please.yml` uses the `GITHUB_TOKEN` of its
  own run, which ends with the run, so there is nothing to rotate. A
  `RELEASE_PLEASE_TOKEN` secret from before can be deleted.
- Enable Dependabot alerts + security updates and secret scanning (step 3 above);
  `.github/dependabot.yml` opens the update PRs once alerts are on. CI (`ci.yml`)
  runs typecheck + lint + tests on every PR — make it a **required** status check
  in branch protection, and restrict the `npm-publish` environment to `main` +
  `v*` tags.
- The publish ref guard (`release-publish.yml`) only checks the tag **name**
  (`v<version>`); tags are mutable, so a collaborator could force-push a `v*` tag
  onto an arbitrary commit. The real gate is the **required reviewer on the
  `npm-publish` environment** — keep at least one reviewer configured there; the
  `v*` environment policy alone does not authorise a publish.
