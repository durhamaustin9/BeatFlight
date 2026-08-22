# Deploying Beat Flight to Atlas

The `Deploy release` GitHub Actions workflow builds Beat Flight as a static
export and synchronizes the generated `out/` directory to
`/srv/beat-flight` on Atlas. It runs whenever a GitHub release is published and
deploys the exact release tag. A manual recovery input is also available for a
release that was already published before the workflow reached `main`.

Beat Flight remains a static Nginx site. The deployment does not start a Node.js
process and does not use port 3000.

## 1. Create a deployment account on Atlas

Run these commands on Atlas:

```bash
sudo adduser --disabled-password --gecos "" beat-flight-deploy
sudo passwd -l beat-flight-deploy
sudo usermod --shell /bin/dash beat-flight-deploy
sudo chown -R beat-flight-deploy:www-data /srv/beat-flight
sudo chmod -R u=rwX,g=rX,o=rX /srv/beat-flight
sudo install -d -o beat-flight-deploy -g beat-flight-deploy -m 0700 \
  /home/beat-flight-deploy/.ssh
command -v rrsync
```

The last command should print `/usr/bin/rrsync`. This account owns only the
deployed site directory and does not need sudo. Its `dash` shell avoids the
login-script behavior that the `rrsync` documentation warns about for Bash.

## 2. Create a dedicated SSH key

Generate the key on your Mac. Do not add a passphrase because GitHub Actions
cannot answer an interactive prompt:

```bash
ssh-keygen -t ed25519 -N "" -C "beat-flight-github-actions" \
  -f ~/.ssh/beat-flight-atlas-deploy
```

Copy the public half to Atlas using your existing account:

```bash
scp ~/.ssh/beat-flight-atlas-deploy.pub \
  austin@atlas.austindurham.com:/tmp/beat-flight-atlas-deploy.pub
```

Then install it while logged into Atlas. The forced `rrsync` command confines
this key to write-only synchronization inside `/srv/beat-flight`; `restrict`
also disables port, agent, and X11 forwarding, PTY allocation, and user SSH
startup scripts:

```bash
sed 's|^|restrict,command="/usr/bin/rrsync -wo /srv/beat-flight" |' \
  /tmp/beat-flight-atlas-deploy.pub | \
  sudo tee /home/beat-flight-deploy/.ssh/authorized_keys >/dev/null
sudo chown beat-flight-deploy:beat-flight-deploy \
  /home/beat-flight-deploy/.ssh/authorized_keys
sudo chmod 0600 /home/beat-flight-deploy/.ssh/authorized_keys
rm /tmp/beat-flight-atlas-deploy.pub
```

The private key must never be committed. After GitHub is configured and a test
deployment succeeds, remove the local private-key file or store it in your
password manager.

## 3. Record Atlas's SSH host key

On Atlas, create a `known_hosts` entry directly from its public ED25519 host
key:

```bash
awk 'NR == 1 { print "atlas.austindurham.com", $1, $2 }' \
  /etc/ssh/ssh_host_ed25519_key.pub > \
  /tmp/beat-flight-atlas-known-hosts
chmod 0600 /tmp/beat-flight-atlas-known-hosts
```

Copy it to the Mac over your existing trusted SSH connection, then remove the
temporary server copy:

```bash
scp austin@atlas.austindurham.com:/tmp/beat-flight-atlas-known-hosts \
  /tmp/beat-flight-atlas-known-hosts
ssh austin@atlas.austindurham.com \
  'rm /tmp/beat-flight-atlas-known-hosts'
```

Recording the key directly on Atlas avoids blindly trusting a key discovered
over the network.

Confirm that a dry-run transfer is accepted before configuring GitHub. It does
not write to the live site and uses the host key copied from Atlas:

```bash
DEPLOY_TEST_DIR="$(mktemp -d)"
printf '%s\n' "Beat Flight deployment probe" > "$DEPLOY_TEST_DIR/probe.txt"
rsync --archive --dry-run --itemize-changes \
  -e "ssh -i ~/.ssh/beat-flight-atlas-deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/tmp/beat-flight-atlas-known-hosts" \
  "$DEPLOY_TEST_DIR/" \
  beat-flight-deploy@atlas.austindurham.com:./
rm "$DEPLOY_TEST_DIR/probe.txt"
rmdir "$DEPLOY_TEST_DIR"
```

## 4. Configure the GitHub production environment

With GitHub CLI authenticated on the Mac, create a `production` environment
that accepts deployments from `v*` release tags. Keep `main` allowed for the
manual recovery workflow:

```bash
REPOSITORY="durhamaustin9/BeatFlight"
gh auth status
gh api --method PUT "repos/$REPOSITORY/environments/production" \
  -F wait_timer=0 \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api --method POST \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  -f name='main' -f type='branch'
gh api --method POST \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  -f name='v*' -f type='tag'
```

Add the environment variables:

```bash
gh variable set ATLAS_HOST --env production --repo "$REPOSITORY" \
  --body 'atlas.austindurham.com'
gh variable set ATLAS_USER --env production --repo "$REPOSITORY" \
  --body 'beat-flight-deploy'
```

Add the environment secrets by reading them from files so their values do not
appear in shell history:

```bash
gh secret set ATLAS_SSH_PRIVATE_KEY --env production \
  --repo "$REPOSITORY" < ~/.ssh/beat-flight-atlas-deploy
gh secret set ATLAS_SSH_KNOWN_HOSTS --env production \
  --repo "$REPOSITORY" < /tmp/beat-flight-atlas-known-hosts
rm /tmp/beat-flight-atlas-known-hosts
```

Confirm the names exist. GitHub never prints secret values here:

```bash
gh variable list --env production --repo "$REPOSITORY"
gh secret list --env production --repo "$REPOSITORY"
gh api \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  --jq '.branch_policies[] | [.type, .name] | @tsv'
```

You can optionally require an approval reviewer on the `production`
environment. In that case, publishing a release creates the deployment, and
GitHub waits for approval before connecting to Atlas.

## 5. Publish a release

Create a version tag from the commit you want to deploy, then publish a GitHub
release for that tag. The workflow checks out that exact tag, runs all quality
checks, builds the static export, deploys it, and verifies the public HTTPS URL.

If the release was already published before this workflow existed on `main`,
run `Deploy release` manually from the Actions page, select the `main` branch,
and enter the existing tag in the `release_tag` field. The recovery run verifies
that the release is published before deploying it.

## Updating the site later

Every published release follows the same path. Atlas does not need to pull the
repository or run `npm ci`; GitHub sends only the built static files. Nginx does
not need to be reloaded when the site contents change.
